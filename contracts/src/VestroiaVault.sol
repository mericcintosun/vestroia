// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import { EnumerableSet } from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

import { ISpotMarket } from "./interfaces/ISpotMarket.sol";
import { IVestroiaVault } from "./interfaces/IVestroiaVault.sol";
import { CppiMath } from "./libraries/CppiMath.sol";

/// @title VestroiaVault
/// @notice Principal protection without a custodian. Each account holds one position of a safe
///         asset and a risk asset; the vault keeps the risk exposure at
///         `multiplier * (value - floor)` by trading against its market whenever the position
///         drifts outside its band. See docs/architecture.md.
/// @dev Design constraints that hold everywhere in this contract:
///      - No owner, no pause, no upgrade. The configuration is immutable.
///      - Positions are never pooled: balances are per account, and the only way funds leave a
///        position is a withdrawal by its owner.
///      - Decisions use the market's TWAP, never its spot price; execution is bounded against it.
///      - Fee-on-transfer and rebasing tokens are not supported.
contract VestroiaVault is IVestroiaVault, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using SafeCast for uint256;
    using EnumerableSet for EnumerableSet.AddressSet;

    uint256 private constant BPS = 10_000;
    uint256 private constant MAX_BAND_BPS = 2000;
    uint256 private constant MAX_DEVIATION_BPS = 2000;
    uint256 private constant MAX_FLOOR_BPS = 9900;
    uint256 private constant MIN_MULTIPLIER_WAD = 1e18;
    uint256 private constant MAX_MULTIPLIER_WAD = 10e18;
    uint256 private constant HISTORY_CAPACITY = 512;
    /// Smallest part of a planned trade worth trying: the plan halved this many times.
    uint256 private constant MAX_HALVINGS = 6;

    /// @inheritdoc IVestroiaVault
    ISpotMarket public immutable override market;
    /// @inheritdoc IVestroiaVault
    address public immutable override riskAsset;
    /// @inheritdoc IVestroiaVault
    address public immutable override safeAsset;
    /// @inheritdoc IVestroiaVault
    uint256 public immutable override priceScale;
    /// @inheritdoc IVestroiaVault
    uint32 public immutable override twapWindow;
    /// @inheritdoc IVestroiaVault
    uint16 public immutable override rebalanceBandBps;
    /// @inheritdoc IVestroiaVault
    uint16 public immutable override maxDeviationBps;
    /// @inheritdoc IVestroiaVault
    uint16 public immutable override minFloorBps;
    /// @inheritdoc IVestroiaVault
    uint16 public immutable override maxFloorBps;
    /// @inheritdoc IVestroiaVault
    uint64 public immutable override minMultiplierWad;
    /// @inheritdoc IVestroiaVault
    uint64 public immutable override maxMultiplierWad;
    /// @inheritdoc IVestroiaVault
    uint128 public immutable override minDeposit;

    /// @inheritdoc IVestroiaVault
    uint256 public override totalSafe;
    /// @inheritdoc IVestroiaVault
    uint256 public override totalRisk;

    /// @dev A position exists exactly when its multiplier is non-zero.
    mapping(address account => Position) private _positions;
    EnumerableSet.AddressSet private _accounts;
    /// @dev Ring buffer per account; slot `checkpointCount % HISTORY_CAPACITY` is written next.
    mapping(address account => Checkpoint[HISTORY_CAPACITY]) private _history;

    constructor(Config memory config) {
        ISpotMarket market_ = config.market;
        if (address(market_) == address(0)) revert InvalidConfig();

        address riskAsset_ = market_.riskAsset();
        address safeAsset_ = market_.safeAsset();
        uint256 priceScale_ = market_.priceScale();
        if (riskAsset_ == address(0) || safeAsset_ == address(0) || riskAsset_ == safeAsset_ || priceScale_ == 0) {
            revert InvalidConfig();
        }
        if (config.twapWindow == 0 || config.twapWindow > market_.maxTwapWindow()) revert InvalidConfig();
        if (config.rebalanceBandBps == 0 || config.rebalanceBandBps > MAX_BAND_BPS) revert InvalidConfig();
        if (config.maxDeviationBps == 0 || config.maxDeviationBps > MAX_DEVIATION_BPS) revert InvalidConfig();
        if (config.minFloorBps == 0 || config.minFloorBps > config.maxFloorBps || config.maxFloorBps > MAX_FLOOR_BPS) {
            revert InvalidConfig();
        }
        if (
            config.minMultiplierWad < MIN_MULTIPLIER_WAD || config.minMultiplierWad > config.maxMultiplierWad
                || config.maxMultiplierWad > MAX_MULTIPLIER_WAD
        ) revert InvalidConfig();
        if (config.minDeposit == 0) revert InvalidConfig();

        market = market_;
        riskAsset = riskAsset_;
        safeAsset = safeAsset_;
        priceScale = priceScale_;
        twapWindow = config.twapWindow;
        rebalanceBandBps = config.rebalanceBandBps;
        maxDeviationBps = config.maxDeviationBps;
        minFloorBps = config.minFloorBps;
        maxFloorBps = config.maxFloorBps;
        minMultiplierWad = config.minMultiplierWad;
        maxMultiplierWad = config.maxMultiplierWad;
        minDeposit = config.minDeposit;

        // The market is immutable and is the only contract the vault ever trades with, so a standing
        // allowance saves an approval on every rebalance without widening who can pull funds.
        IERC20(riskAsset_).forceApprove(address(market_), type(uint256).max);
        IERC20(safeAsset_).forceApprove(address(market_), type(uint256).max);
    }

    // ------------------------------------------------------ position owner

    /// @inheritdoc IVestroiaVault
    function open(uint256 amount, uint16 floorBps, uint64 multiplierWad) external nonReentrant {
        if (_positions[msg.sender].multiplierWad != 0) revert PositionExists();
        if (amount < minDeposit) revert AmountTooSmall();
        if (floorBps < minFloorBps || floorBps > maxFloorBps) revert InvalidFloor();
        if (multiplierWad < minMultiplierWad || multiplierWad > maxMultiplierWad) revert InvalidMultiplier();

        uint256 floor = amount * floorBps / BPS;
        _positions[msg.sender] = Position({
            safeBalance: amount.toUint128(),
            riskBalance: 0,
            floor: floor.toUint128(),
            principal: amount.toUint128(),
            multiplierWad: multiplierWad,
            floorBps: floorBps,
            lastRebalanceBlock: 0,
            checkpointCount: 0
        });
        _accounts.add(msg.sender);
        totalSafe += amount;
        emit Opened(msg.sender, amount, floorBps, multiplierWad, floor);

        IERC20(safeAsset).safeTransferFrom(msg.sender, address(this), amount);
        uint256 priceWad = market.twapPrice(twapWindow);
        _rebalance(msg.sender, priceWad);
        _checkpoint(msg.sender, priceWad);
    }

    /// @inheritdoc IVestroiaVault
    function deposit(uint256 amount) external nonReentrant {
        Position storage position = _existing(msg.sender);
        if (amount < minDeposit) revert AmountTooSmall();

        uint256 floor = uint256(position.floor) + amount * position.floorBps / BPS;
        position.safeBalance = (uint256(position.safeBalance) + amount).toUint128();
        position.floor = floor.toUint128();
        position.principal = (uint256(position.principal) + amount).toUint128();
        totalSafe += amount;
        emit Deposited(msg.sender, amount, floor);

        IERC20(safeAsset).safeTransferFrom(msg.sender, address(this), amount);
        uint256 priceWad = market.twapPrice(twapWindow);
        _rebalance(msg.sender, priceWad);
        _checkpoint(msg.sender, priceWad);
    }

    /// @inheritdoc IVestroiaVault
    /// @dev Sells at the market with only the caller's own `minSafeOut` as protection: an exit must
    ///      not be blocked by the TWAP bound that guards rebalances. A share too small to sell for
    ///      anything is handed over as the risk asset so no dust is stranded.
    function withdraw(uint16 shareBps, uint256 minSafeOut) external nonReentrant returns (uint256 safeOut) {
        (uint256 safePart, uint256 riskPart, uint256 floor) = _reduce(msg.sender, shareBps);

        uint256 riskSold;
        if (riskPart != 0) {
            if (market.quoteExactIn(riskAsset, riskPart) == 0) {
                IERC20(riskAsset).safeTransfer(msg.sender, riskPart);
            } else {
                safePart += market.swapExactIn(riskAsset, riskPart, 0, address(this));
                riskSold = riskPart;
            }
        }

        safeOut = safePart;
        if (safeOut < minSafeOut) revert SlippageExceeded(safeOut, minSafeOut);
        if (safeOut != 0) IERC20(safeAsset).safeTransfer(msg.sender, safeOut);
        emit Withdrawn(msg.sender, shareBps, safeOut, riskSold, floor);
    }

    /// @inheritdoc IVestroiaVault
    function withdrawInKind(uint16 shareBps) external nonReentrant returns (uint256 safeOut, uint256 riskOut) {
        uint256 floor;
        (safeOut, riskOut, floor) = _reduce(msg.sender, shareBps);

        if (safeOut != 0) IERC20(safeAsset).safeTransfer(msg.sender, safeOut);
        if (riskOut != 0) IERC20(riskAsset).safeTransfer(msg.sender, riskOut);
        emit WithdrawnInKind(msg.sender, shareBps, safeOut, riskOut, floor);
    }

    /// @inheritdoc IVestroiaVault
    /// @dev The trade is planned against the candidate floor (`floorBps` of the value before the
    ///      trade), then the floor is settled on what the trade left: never above the value after
    ///      its cost, never above the highest floor at which the remaining exposure is within
    ///      `multiplier * cushion`, never below the previous floor. A multiplier is at least 1x
    ///      (checked in the constructor), so `exposure / multiplier <= exposure <= value` and the
    ///      subtraction below cannot underflow.
    function lockGains() external nonReentrant returns (uint256 floor) {
        Position storage position = _existing(msg.sender);
        uint256 priceWad = market.twapPrice(twapWindow);

        uint256 previous = position.floor;
        uint256 candidate = (uint256(position.safeBalance)
                + CppiMath.toSafe(position.riskBalance, priceWad, priceScale)) * position.floorBps / BPS;
        if (candidate > previous) {
            // A higher floor means a smaller cushion, so the position usually has to de-risk now.
            position.floor = candidate.toUint128();
            _rebalance(msg.sender, priceWad);

            uint256 exposure = CppiMath.toSafe(position.riskBalance, priceWad, priceScale);
            uint256 value = uint256(position.safeBalance) + exposure;
            uint256 supported = value - Math.mulDiv(exposure, CppiMath.WAD, position.multiplierWad, Math.Rounding.Ceil);
            floor = Math.max(previous, Math.min(supported, value * position.floorBps / BPS));
            position.floor = floor.toUint128();
            if (floor > previous) emit GainsLocked(msg.sender, previous, floor);
        } else {
            floor = previous;
            _rebalance(msg.sender, priceWad);
        }
        _checkpoint(msg.sender, priceWad);
    }

    // ------------------------------------------------------- permissionless

    /// @inheritdoc IVestroiaVault
    function rebalance(address account) external nonReentrant returns (bool executed) {
        uint256 priceWad = market.twapPrice(twapWindow);
        executed = _rebalance(account, priceWad);
        if (executed) _checkpoint(account, priceWad);
    }

    /// @inheritdoc IVestroiaVault
    /// @dev The TWAP cannot change inside a transaction, so it is read once for the whole batch.
    function rebalanceMany(address[] calldata accounts) external nonReentrant returns (uint256 executed) {
        uint256 priceWad = market.twapPrice(twapWindow);
        for (uint256 i; i < accounts.length; ++i) {
            if (_rebalance(accounts[i], priceWad)) {
                _checkpoint(accounts[i], priceWad);
                ++executed;
            }
        }
    }

    // ---------------------------------------------------------------- views

    /// @inheritdoc IVestroiaVault
    function positionOf(address account) external view returns (Position memory) {
        return _positions[account];
    }

    /// @inheritdoc IVestroiaVault
    function statusOf(address account) external view returns (Status memory) {
        Position memory position = _positions[account];
        if (position.multiplierWad == 0) revert NoPosition();

        uint256 priceWad = market.twapPrice(twapWindow);
        CppiMath.Plan memory plan = _plan(position, priceWad);
        return Status({
            priceWad: priceWad,
            value: plan.value,
            floor: position.floor,
            cushion: CppiMath.cushion(plan.value, position.floor),
            exposure: plan.exposure,
            targetExposure: plan.targetExposure,
            action: plan.action,
            amountIn: plan.amountIn,
            floorBreached: plan.value < position.floor
        });
    }

    /// @inheritdoc IVestroiaVault
    function needsRebalance(address account) external view returns (bool) {
        Position memory position = _positions[account];
        if (position.multiplierWad == 0) return false;

        uint256 priceWad = market.twapPrice(twapWindow);
        return _executable(_plan(position, priceWad), priceWad);
    }

    /// @inheritdoc IVestroiaVault
    function accountCount() external view returns (uint256) {
        return _accounts.length();
    }

    /// @inheritdoc IVestroiaVault
    function accountAt(uint256 index) external view returns (address) {
        return _accounts.at(index);
    }

    /// @inheritdoc IVestroiaVault
    function accountsPending(uint256 start, uint256 count) external view returns (address[] memory pending) {
        uint256 total = _accounts.length();
        if (start >= total || count == 0) return new address[](0);

        // `start < total` here, so `total - start` cannot underflow and `start + count` is only
        // formed when it is at most `total`.
        uint256 end = count > total - start ? total : start + count;
        uint256 priceWad = market.twapPrice(twapWindow);
        pending = new address[](end - start);
        uint256 found;
        for (uint256 i = start; i < end; ++i) {
            address account = _accounts.at(i);
            if (_executable(_plan(_positions[account], priceWad), priceWad)) pending[found++] = account;
        }
        // Shrink the array to the accounts found; the unused tail is simply left behind in memory.
        assembly ("memory-safe") {
            mstore(pending, found)
        }
    }

    /// @inheritdoc IVestroiaVault
    function historyCapacity() external pure returns (uint256) {
        return HISTORY_CAPACITY;
    }

    /// @inheritdoc IVestroiaVault
    function historyOf(address account, uint256 maxCount) external view returns (Checkpoint[] memory points) {
        uint256 written = _positions[account].checkpointCount;
        uint256 count = Math.min(Math.min(written, HISTORY_CAPACITY), maxCount);
        points = new Checkpoint[](count);

        Checkpoint[HISTORY_CAPACITY] storage ring = _history[account];
        uint256 oldest = written - count;
        for (uint256 i; i < count; ++i) {
            points[i] = ring[(oldest + i) % HISTORY_CAPACITY];
        }
    }

    // ------------------------------------------------------------ internals

    /// @dev Returns false instead of reverting whenever there is nothing to do, so a batch is never
    ///      undone by one account. Trades the part of the plan that _fill() finds the market will
    ///      take inside the TWAP bound; a position left outside its band by a partial fill stays
    ///      due. The input balance is debited before the swap and the output is credited from the
    ///      amount the market reports.
    function _rebalance(address account, uint256 priceWad) private returns (bool) {
        Position storage position = _positions[account];
        if (position.multiplierWad == 0) return false;

        CppiMath.Plan memory plan = _plan(position, priceWad);
        if (plan.action == Action.None) return false;

        (uint256 amountIn, uint256 minOut, DeferReason reason) = _fill(plan, priceWad);
        if (amountIn == 0) {
            emit RebalanceDeferred(account, reason);
            return false;
        }

        // Emitted by every trade executed while the value is under the floor: the whole sale when
        // the market takes it at once, each part of it when it is filled over several calls.
        if (plan.value < position.floor) emit FloorBreached(account, plan.value, position.floor);

        uint256 amountOut;
        if (plan.action == Action.SellRisk) {
            position.riskBalance -= amountIn.toUint128();
            totalRisk -= amountIn;
            amountOut = market.swapExactIn(riskAsset, amountIn, minOut, address(this));
            position.safeBalance += amountOut.toUint128();
            totalSafe += amountOut;
        } else {
            position.safeBalance -= amountIn.toUint128();
            totalSafe -= amountIn;
            amountOut = market.swapExactIn(safeAsset, amountIn, minOut, address(this));
            position.riskBalance += amountOut.toUint128();
            totalRisk += amountOut;
        }
        position.lastRebalanceBlock = uint64(block.number);

        uint256 exposure = CppiMath.toSafe(position.riskBalance, priceWad, priceScale);
        emit Rebalanced(
            account,
            plan.action,
            amountIn,
            amountOut,
            priceWad,
            uint256(position.safeBalance) + exposure,
            exposure,
            position.floor
        );
        return true;
    }

    /// @dev Appends one point to the account's history ring. Display data only: nothing reads it
    ///      back, so the price and the value saturate instead of reverting, and the block fields
    ///      are truncated to their widths (2106 for the timestamp) for the same reason.
    function _checkpoint(address account, uint256 priceWad) private {
        Position storage position = _positions[account];
        uint256 exposure = CppiMath.toSafe(position.riskBalance, priceWad, priceScale);
        uint256 value = uint256(position.safeBalance) + exposure;
        uint32 count = position.checkpointCount;

        // forge-lint: disable-start(unsafe-typecast)
        _history[account][count % HISTORY_CAPACITY] = Checkpoint({
            timestamp: uint32(block.timestamp),
            blockNumber: uint40(block.number),
            priceWad: uint80(Math.min(priceWad, type(uint80).max)),
            value: uint88(Math.min(value, type(uint88).max)),
            exposureBps: value == 0 ? 0 : uint16(exposure * BPS / value)
        });
        // forge-lint: disable-end(unsafe-typecast)
        unchecked {
            // 2^32 is a multiple of the capacity, so the ring index stays continuous across a wrap.
            position.checkpointCount = count + 1;
        }
    }

    /// @dev Removes `shareBps` of a position from the books and returns what that share holds.
    function _reduce(address account, uint16 shareBps)
        private
        returns (uint256 safePart, uint256 riskPart, uint256 floor)
    {
        if (shareBps == 0 || shareBps > BPS) revert InvalidShare();
        Position storage position = _existing(account);

        if (shareBps == BPS) {
            safePart = position.safeBalance;
            riskPart = position.riskBalance;
            delete _positions[account];
            _accounts.remove(account);
        } else {
            safePart = uint256(position.safeBalance) * shareBps / BPS;
            riskPart = uint256(position.riskBalance) * shareBps / BPS;
            // Rounding the reductions down leaves the remaining floor a hair high, never low.
            floor = uint256(position.floor) - uint256(position.floor) * shareBps / BPS;
            position.safeBalance -= safePart.toUint128();
            position.riskBalance -= riskPart.toUint128();
            position.floor = floor.toUint128();
            position.principal -= (uint256(position.principal) * shareBps / BPS).toUint128();
        }
        totalSafe -= safePart;
        totalRisk -= riskPart;
    }

    function _existing(address account) private view returns (Position storage position) {
        position = _positions[account];
        if (position.multiplierWad == 0) revert NoPosition();
    }

    function _plan(Position memory position, uint256 priceWad) private view returns (CppiMath.Plan memory) {
        return CppiMath.plan(
            position.safeBalance,
            position.riskBalance,
            position.floor,
            position.multiplierWad,
            rebalanceBandBps,
            priceWad,
            priceScale
        );
    }

    /// @dev The part of `plan` the market fills inside the TWAP bound now: the whole planned amount
    ///      if its quote meets the bound, else the plan halved until a part does, at most
    ///      MAX_HALVINGS times. The whole amount costs one quote. `amountIn` is zero when no part
    ///      fits, with the reason: ZeroOutput when the whole amount yields nothing, otherwise
    ///      ExecutionBelowTwapBound. A TWAP of zero gives no price to hold a trade to, so nothing is
    ///      filled. `plan.action` must not be None.
    function _fill(CppiMath.Plan memory plan, uint256 priceWad)
        private
        view
        returns (uint256 amountIn, uint256 minOut, DeferReason reason)
    {
        reason = DeferReason.ExecutionBelowTwapBound;
        if (priceWad == 0) return (0, 0, reason);

        bool selling = plan.action == Action.SellRisk;
        address tokenIn = selling ? riskAsset : safeAsset;
        amountIn = plan.amountIn;
        for (uint256 halvings; halvings <= MAX_HALVINGS && amountIn != 0; ++halvings) {
            uint256 quote = market.quoteExactIn(tokenIn, amountIn);
            if (quote == 0) {
                // A smaller amount yields nothing either.
                if (halvings == 0) reason = DeferReason.ZeroOutput;
                break;
            }
            minOut = _minOut(selling, amountIn, priceWad);
            if (quote >= minOut) return (amountIn, minOut, reason);
            amountIn >>= 1;
        }
        return (0, 0, reason);
    }

    /// @dev The least output a rebalance accepts for `amountIn`: the input valued at the TWAP, less
    ///      the allowed deviation. This is what stops a pushed spot price from being used against a
    ///      position. `priceWad` must not be zero.
    function _minOut(bool selling, uint256 amountIn, uint256 priceWad) private view returns (uint256) {
        uint256 atTwap =
            selling ? CppiMath.toSafe(amountIn, priceWad, priceScale) : CppiMath.toRisk(amountIn, priceWad, priceScale);
        return atTwap * (BPS - maxDeviationBps) / BPS;
    }

    /// @dev True when a rebalance is due and the market would fill at least part of it inside the
    ///      TWAP bound now (see _fill()).
    function _executable(CppiMath.Plan memory plan, uint256 priceWad) private view returns (bool) {
        if (plan.action == Action.None) return false;
        (uint256 amountIn,,) = _fill(plan, priceWad);
        return amountIn != 0;
    }
}
