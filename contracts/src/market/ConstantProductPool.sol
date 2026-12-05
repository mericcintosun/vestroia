// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import { IConstantProductPool } from "../interfaces/IConstantProductPool.sol";

/// @title ConstantProductPool
/// @notice A two-asset x*y=k pool (risk asset against safe asset) with a per-block price
///         accumulator and a ring buffer of observations, used as the testnet ISpotMarket.
///         The contract is also the ERC-20 of its liquidity shares.
/// @dev Reserves are tracked internally, so tokens sent to the pool without a function call are
///      ignored. Fee-on-transfer and rebasing tokens are not supported.
contract ConstantProductPool is IConstantProductPool, ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Shares minted to an unreachable address on the first provision, so the share supply
    ///         can never return to zero and share-inflation attacks become uneconomic.
    uint256 public constant MINIMUM_LIQUIDITY = 1000;

    /// @notice Number of observations the ring buffer keeps.
    /// @dev Must exceed the largest TWAP window: with at most one observation per block, a full
    ///      ring always holds an observation at least `OBSERVATION_CAPACITY - 1` blocks old.
    uint32 public constant OBSERVATION_CAPACITY = 64;

    uint256 private constant BPS = 10_000;
    uint256 private constant FEE_LIMIT_BPS = 1000;
    /// @dev With priceScale <= 1e38 < 2^127 and reserves < 2^128, spotPrice() always fits in 255
    ///      bits, so no reserve state can make the price computation (and therefore every
    ///      state-changing function, which accrues the accumulator first) revert.
    uint256 private constant MAX_PRICE_SCALE_EXPONENT = 38;
    address private constant LOCKED_SHARES_HOLDER = address(0xdead);

    /// @notice The volatile asset.
    address public immutable riskAsset;
    /// @notice The stable asset prices are expressed in.
    address public immutable safeAsset;
    /// @notice 10 ** (18 + riskDecimals - safeDecimals).
    uint256 public immutable priceScale;
    /// @notice Swap fee in basis points, charged on the input and kept in the reserves.
    uint16 public immutable feeBps;

    uint128 internal _reserveRisk;
    uint128 internal _reserveSafe;
    /// @dev Number of observations ever written. The newest one sits in slot
    ///      `(_observationsWritten - 1) % OBSERVATION_CAPACITY`; it is non-zero whenever the
    ///      reserves are, because the first provision writes the initial observation.
    uint256 internal _observationsWritten;
    Observation[OBSERVATION_CAPACITY] internal _observations;

    /// @notice observationAt() was asked for an observation older than the stored history.
    error ObservationOutOfRange(uint256 age, uint256 count);

    /// @param riskAsset_ The volatile asset.
    /// @param safeAsset_ The stable asset.
    /// @param feeBps_ Swap fee in basis points; must be below 1000 (10%).
    constructor(address riskAsset_, address safeAsset_, uint16 feeBps_) ERC20("Vestroia Pool Share", "VPS") {
        if (riskAsset_ == address(0) || safeAsset_ == address(0)) revert ZeroAddress();
        if (riskAsset_ == safeAsset_) revert InvalidToken();
        if (feeBps_ >= FEE_LIMIT_BPS) revert InvalidFee();

        uint256 riskDecimals = IERC20Metadata(riskAsset_).decimals();
        uint256 safeDecimals = IERC20Metadata(safeAsset_).decimals();
        if (safeDecimals > 18 + riskDecimals) revert InvalidToken();
        uint256 exponent = 18 + riskDecimals - safeDecimals;
        if (exponent > MAX_PRICE_SCALE_EXPONENT) revert InvalidToken();

        riskAsset = riskAsset_;
        safeAsset = safeAsset_;
        feeBps = feeBps_;
        priceScale = 10 ** exponent;
    }

    // ---------------------------------------------------------------------------------------------
    // Liquidity
    // ---------------------------------------------------------------------------------------------

    /// @notice Add liquidity at the current reserve ratio and mint shares to `recipient`.
    /// @dev The first provision uses both amounts exactly, sets the price and locks
    ///      MINIMUM_LIQUIDITY shares forever. Later provisions use the largest amounts within the
    ///      desired ones that match the reserve ratio (rounded down, in the pool's favour).
    /// @param riskDesired Most risk asset to deposit.
    /// @param safeDesired Most safe asset to deposit.
    /// @param minShares Revert if fewer shares would be minted.
    /// @param recipient Receiver of the shares.
    /// @return riskUsed Risk asset pulled from the caller.
    /// @return safeUsed Safe asset pulled from the caller.
    /// @return shares Shares minted to `recipient`.
    function addLiquidity(uint256 riskDesired, uint256 safeDesired, uint256 minShares, address recipient)
        external
        nonReentrant
        returns (uint256 riskUsed, uint256 safeUsed, uint256 shares)
    {
        if (riskDesired == 0 || safeDesired == 0) revert ZeroAmount();
        if (recipient == address(0)) revert ZeroAddress();

        (uint256 reserveRisk, uint256 reserveSafe) = (_reserveRisk, _reserveSafe);
        _observe(reserveRisk, reserveSafe);

        uint256 supply = totalSupply();
        bool firstProvision = supply == 0;
        if (firstProvision) {
            (riskUsed, safeUsed) = (riskDesired, safeDesired);
            // Downcasting first bounds both factors by 2^128, so the product cannot overflow.
            uint256 root = Math.sqrt(uint256(SafeCast.toUint128(riskUsed)) * SafeCast.toUint128(safeUsed));
            if (root <= MINIMUM_LIQUIDITY) revert ZeroAmount();
            shares = root - MINIMUM_LIQUIDITY;
        } else {
            uint256 safeOptimal = Math.mulDiv(riskDesired, reserveSafe, reserveRisk);
            if (safeOptimal <= safeDesired) {
                (riskUsed, safeUsed) = (riskDesired, safeOptimal);
            } else {
                (riskUsed, safeUsed) = (Math.mulDiv(safeDesired, reserveRisk, reserveSafe), safeDesired);
            }
            shares = Math.min(Math.mulDiv(riskUsed, supply, reserveRisk), Math.mulDiv(safeUsed, supply, reserveSafe));
            if (shares == 0) revert ZeroAmount();
        }
        if (shares < minShares) revert InsufficientShares(shares, minShares);

        _setReserves(reserveRisk + riskUsed, reserveSafe + safeUsed);
        if (firstProvision) {
            // There was no price before this call, so history starts here with nothing accrued.
            _pushObservation(0, 0);
            _mint(LOCKED_SHARES_HOLDER, MINIMUM_LIQUIDITY);
        }
        _mint(recipient, shares);
        emit LiquidityAdded(msg.sender, recipient, riskUsed, safeUsed, shares);

        IERC20(riskAsset).safeTransferFrom(msg.sender, address(this), riskUsed);
        IERC20(safeAsset).safeTransferFrom(msg.sender, address(this), safeUsed);
    }

    /// @notice Burn `shares` from the caller and pay the matching fraction of both reserves.
    /// @dev Outputs round down, in favour of the remaining providers. One share always pays at
    ///      least one unit of some asset: sqrt(reserveRisk * reserveSafe) never falls below the
    ///      share supply, because swaps only grow k and both liquidity paths round for the pool.
    /// @param shares Shares to burn.
    /// @param minRisk Revert if less risk asset would be paid.
    /// @param minSafe Revert if less safe asset would be paid.
    /// @param recipient Receiver of both assets.
    /// @return riskOut Risk asset paid to `recipient`.
    /// @return safeOut Safe asset paid to `recipient`.
    function removeLiquidity(uint256 shares, uint256 minRisk, uint256 minSafe, address recipient)
        external
        nonReentrant
        returns (uint256 riskOut, uint256 safeOut)
    {
        if (shares == 0) revert ZeroAmount();
        if (recipient == address(0)) revert ZeroAddress();

        (uint256 reserveRisk, uint256 reserveSafe) = (_reserveRisk, _reserveSafe);
        _observe(reserveRisk, reserveSafe);

        uint256 supply = totalSupply();
        // Burning first reverts with the ERC-20 balance error before any division by the supply.
        _burn(msg.sender, shares);
        riskOut = Math.mulDiv(shares, reserveRisk, supply);
        safeOut = Math.mulDiv(shares, reserveSafe, supply);
        if (riskOut < minRisk) revert InsufficientOutput(riskOut, minRisk);
        if (safeOut < minSafe) revert InsufficientOutput(safeOut, minSafe);

        _setReserves(reserveRisk - riskOut, reserveSafe - safeOut);
        emit LiquidityRemoved(msg.sender, recipient, riskOut, safeOut, shares);

        IERC20(riskAsset).safeTransfer(recipient, riskOut);
        IERC20(safeAsset).safeTransfer(recipient, safeOut);
    }

    // ---------------------------------------------------------------------------------------------
    // Swaps
    // ---------------------------------------------------------------------------------------------

    /// @notice Swap an exact amount of one asset for the other. Pulls `amountIn` of `tokenIn` from
    ///         the caller and sends the output to `recipient`.
    /// @dev The whole `amountIn`, fee included, is added to the input reserve, so k never decreases.
    /// @param tokenIn The asset sold; must be the risk or the safe asset.
    /// @param amountIn Amount sold, in raw units.
    /// @param minAmountOut Revert if the output is below this amount.
    /// @param recipient Receiver of the output.
    /// @return amountOut Amount of the other asset sent to `recipient`.
    function swapExactIn(address tokenIn, uint256 amountIn, uint256 minAmountOut, address recipient)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        bool riskIn = _isRiskAsset(tokenIn);
        if (amountIn == 0) revert ZeroAmount();
        if (recipient == address(0)) revert ZeroAddress();

        (uint256 reserveRisk, uint256 reserveSafe) = (_reserveRisk, _reserveSafe);
        if (reserveRisk == 0 || reserveSafe == 0) revert InsufficientLiquidity();
        _observe(reserveRisk, reserveSafe);

        address tokenOut;
        if (riskIn) {
            amountOut = _amountOut(amountIn, reserveRisk, reserveSafe);
            (reserveRisk, reserveSafe) = (reserveRisk + amountIn, reserveSafe - amountOut);
            tokenOut = safeAsset;
        } else {
            amountOut = _amountOut(amountIn, reserveSafe, reserveRisk);
            (reserveRisk, reserveSafe) = (reserveRisk - amountOut, reserveSafe + amountIn);
            tokenOut = riskAsset;
        }
        if (amountOut == 0 || amountOut < minAmountOut) revert InsufficientOutput(amountOut, minAmountOut);

        _setReserves(reserveRisk, reserveSafe);
        emit Swap(msg.sender, recipient, tokenIn, amountIn, amountOut);

        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(tokenOut).safeTransfer(recipient, amountOut);
    }

    /// @notice Output of swapping `amountIn` of `tokenIn` in the current state, after the fee.
    /// @dev Equal to what swapExactIn() would return in the same state. Returns 0 instead of
    ///      reverting when the pool is empty, `amountIn` is 0 or the output rounds down to 0.
    ///      Reverts with InvalidToken for any token other than the two assets.
    /// @param tokenIn The asset sold.
    /// @param amountIn Amount sold, in raw units.
    /// @return amountOut Amount of the other asset the swap would pay.
    function quoteExactIn(address tokenIn, uint256 amountIn) external view returns (uint256 amountOut) {
        bool riskIn = _isRiskAsset(tokenIn);
        (uint256 reserveIn, uint256 reserveOut) = riskIn ? (_reserveRisk, _reserveSafe) : (_reserveSafe, _reserveRisk);
        if (amountIn == 0 || reserveIn == 0 || reserveOut == 0) return 0;
        return _amountOut(amountIn, reserveIn, reserveOut);
    }

    // ---------------------------------------------------------------------------------------------
    // Prices
    // ---------------------------------------------------------------------------------------------

    /// @notice Current spot price: whole safe tokens per whole risk token, scaled by 1e18.
    /// @dev Can be moved inside one transaction; never use it alone to decide a trade.
    /// @return priceWad reserveSafe * priceScale / reserveRisk, rounded down.
    function spotPrice() public view returns (uint256 priceWad) {
        (uint256 reserveRisk, uint256 reserveSafe) = (_reserveRisk, _reserveSafe);
        if (reserveRisk == 0 || reserveSafe == 0) revert InsufficientLiquidity();
        return _price(reserveRisk, reserveSafe);
    }

    /// @notice Average start-of-block spot price over at least the last `windowBlocks` blocks.
    /// @dev Anchors on the newest observation at or before `block.number - windowBlocks` (the
    ///      oldest one when the history is shorter than the window) and divides the accumulator
    ///      growth since then by the blocks elapsed. No interpolation: the average can cover more
    ///      blocks than requested when the pool was idle, never fewer unless the history is shorter.
    ///      In the block that created the pool no block has elapsed and the spot price is returned.
    /// @param windowBlocks Requested window in blocks; must be in [1, maxTwapWindow()].
    /// @return priceWad The block-weighted average price, rounded down.
    function twapPrice(uint32 windowBlocks) external view returns (uint256 priceWad) {
        if (windowBlocks == 0 || windowBlocks > OBSERVATION_CAPACITY - 1) revert InvalidWindow();
        uint256 price = spotPrice();

        uint256 written = _observationsWritten;
        Observation memory newest = _observations[(written - 1) % OBSERVATION_CAPACITY];
        uint256 target = block.number > windowBlocks ? block.number - windowBlocks : 0;
        Observation memory anchor = newest.blockNumber <= target ? newest : _findAnchor(written, target);

        uint256 elapsed = block.number - anchor.blockNumber;
        if (elapsed == 0) return price;
        unchecked {
            // Modular difference of two wrapped accumulator values; see _accrue().
            return uint256(_accrue(newest, price) - anchor.priceCumulative) / elapsed;
        }
    }

    /// @notice The accumulator accrued to the current block, without writing anything.
    /// @dev The value wraps modulo 2^192 (see _accrue()); only differences between two readings
    ///      are meaningful. Reverts with InsufficientLiquidity before the first provision.
    /// @return priceCumulative Sum of the start-of-block spot prices up to this block, mod 2^192.
    /// @return blockNumber The current block.
    function currentCumulative() external view returns (uint256 priceCumulative, uint64 blockNumber) {
        uint256 price = spotPrice();
        Observation memory newest = _observations[(_observationsWritten - 1) % OBSERVATION_CAPACITY];
        return (_accrue(newest, price), SafeCast.toUint64(block.number));
    }

    /// @notice Largest window twapPrice() accepts: the ring capacity minus one.
    /// @return The window limit in blocks.
    function maxTwapWindow() external pure returns (uint32) {
        return OBSERVATION_CAPACITY - 1;
    }

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    /// @notice The internally tracked reserves.
    /// @return reserveRisk Risk asset held for the pool.
    /// @return reserveSafe Safe asset held for the pool.
    function getReserves() external view returns (uint128 reserveRisk, uint128 reserveSafe) {
        return (_reserveRisk, _reserveSafe);
    }

    /// @notice Number of stored observations; saturates at OBSERVATION_CAPACITY.
    /// @return The number of observations observationAt() can return.
    function observationCount() public view returns (uint256) {
        return Math.min(_observationsWritten, OBSERVATION_CAPACITY);
    }

    /// @notice Stored observation by age, 0 being the newest.
    /// @param age How many observations back to look; must be below observationCount().
    /// @return The observation.
    function observationAt(uint256 age) external view returns (Observation memory) {
        uint256 count = observationCount();
        if (age >= count) revert ObservationOutOfRange(age, count);
        return _observations[(_observationsWritten - 1 - age) % OBSERVATION_CAPACITY];
    }

    // ---------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------

    /// @dev Accrues the price left by the previous block for every block since the newest
    ///      observation and records one observation for the current block. Must run before any
    ///      reserve change, so a block always contributes the price at its start and nothing done
    ///      inside the block can alter what it contributes.
    function _observe(uint256 reserveRisk, uint256 reserveSafe) private {
        if (reserveRisk == 0 || reserveSafe == 0) return;
        uint256 written = _observationsWritten;
        Observation memory newest = _observations[(written - 1) % OBSERVATION_CAPACITY];
        if (block.number <= newest.blockNumber) return;
        _pushObservation(written, _accrue(newest, _price(reserveRisk, reserveSafe)));
    }

    function _pushObservation(uint256 written, uint192 priceCumulative) private {
        _observations[written % OBSERVATION_CAPACITY] =
            Observation({ blockNumber: SafeCast.toUint64(block.number), priceCumulative: priceCumulative });
        _observationsWritten = written + 1;
    }

    /// @dev `newest` accrued to the current block at `price` per elapsed block. The accumulator
    ///      wraps modulo 2^192 on purpose, like Uniswap's: a reverting overflow would make
    ///      every state-changing function revert forever (each one accrues first), locking the
    ///      liquidity. The difference of two readings is exact whenever the true sum over the
    ///      blocks between them is below 2^192 (about 6.3e57); at a price of 1e30 that still holds
    ///      for over 1e27 blocks. The caller guarantees `block.number >= newest.blockNumber`.
    function _accrue(Observation memory newest, uint256 price) private view returns (uint192) {
        uint256 elapsed = block.number - newest.blockNumber;
        unchecked {
            // forge-lint: disable-next-line(unsafe-typecast)
            return newest.priceCumulative + uint192(price * elapsed);
        }
    }

    /// @dev Newest observation with `blockNumber <= target`, or the oldest stored one if none
    ///      qualifies. Requires the newest observation to be after `target`. Observations are
    ///      strictly increasing in block number from the oldest slot onwards, so a binary search
    ///      needs at most log2(OBSERVATION_CAPACITY) + 1 storage reads.
    function _findAnchor(uint256 written, uint256 target) private view returns (Observation memory anchor) {
        uint256 oldestSlot;
        uint256 count;
        if (written < OBSERVATION_CAPACITY) {
            count = written;
        } else {
            (oldestSlot, count) = (written % OBSERVATION_CAPACITY, OBSERVATION_CAPACITY);
        }

        anchor = _observations[oldestSlot];
        if (anchor.blockNumber > target) return anchor;

        // Logical index `low` is at or before the target, `high` (the newest) is after it.
        uint256 low;
        uint256 high = count - 1;
        while (high - low > 1) {
            uint256 mid = (low + high) >> 1;
            Observation memory probe = _observations[(oldestSlot + mid) % OBSERVATION_CAPACITY];
            if (probe.blockNumber <= target) {
                (low, anchor) = (mid, probe);
            } else {
                high = mid;
            }
        }
    }

    function _setReserves(uint256 reserveRisk, uint256 reserveSafe) private {
        uint128 risk = SafeCast.toUint128(reserveRisk);
        uint128 safe = SafeCast.toUint128(reserveSafe);
        (_reserveRisk, _reserveSafe) = (risk, safe);
        emit Sync(risk, safe);
    }

    function _isRiskAsset(address token) private view returns (bool) {
        if (token == riskAsset) return true;
        if (token == safeAsset) return false;
        revert InvalidToken();
    }

    function _price(uint256 reserveRisk, uint256 reserveSafe) private view returns (uint256) {
        return Math.mulDiv(reserveSafe, priceScale, reserveRisk);
    }

    /// @dev Uniswap V2 integer form, evaluated with a 512-bit intermediate so no input that fits
    ///      the reserves can overflow: amountIn * (1 - fee) * reserveOut / (reserveIn + amountIn * (1 - fee)).
    function _amountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) private view returns (uint256) {
        uint256 amountInAfterFee = amountIn * (BPS - feeBps);
        return Math.mulDiv(amountInAfterFee, reserveOut, reserveIn * BPS + amountInAfterFee);
    }
}
