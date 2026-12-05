// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ISpotMarket } from "./ISpotMarket.sol";

/// @title IConstantProductPool
/// @notice A two-asset x*y=k pool with a per-block price accumulator. It is the ISpotMarket the
///         vault trades against on testnet. The pool's ERC-20 share token is the pool contract itself.
interface IConstantProductPool is ISpotMarket {
    /// @notice One accumulator snapshot. `priceCumulative` is the sum, over every block up to and
    ///         including `blockNumber`, of the spot price at the START of that block.
    struct Observation {
        uint64 blockNumber;
        uint192 priceCumulative;
    }

    event LiquidityAdded(
        address indexed provider, address indexed recipient, uint256 riskAmount, uint256 safeAmount, uint256 shares
    );
    event LiquidityRemoved(
        address indexed provider, address indexed recipient, uint256 riskAmount, uint256 safeAmount, uint256 shares
    );
    event Swap(
        address indexed sender, address indexed recipient, address indexed tokenIn, uint256 amountIn, uint256 amountOut
    );
    /// @notice Emitted after every change to the reserves.
    event Sync(uint128 reserveRisk, uint128 reserveSafe);

    error ZeroAmount();
    error ZeroAddress();
    error InvalidToken();
    error InvalidFee();
    error InvalidWindow();
    error InsufficientLiquidity();
    error InsufficientOutput(uint256 amountOut, uint256 minAmountOut);
    error InsufficientShares(uint256 shares, uint256 minShares);
    /// @notice observationAt() was asked for an observation older than the stored history.
    error ObservationOutOfRange(uint256 age, uint256 count);

    /// @notice Swap fee in basis points, charged on the input amount and kept in the reserves.
    function feeBps() external view returns (uint16);

    function getReserves() external view returns (uint128 reserveRisk, uint128 reserveSafe);

    /// @notice Add liquidity at the current reserve ratio. Uses at most the desired amounts; the
    ///         first provider sets the price and uses both amounts exactly.
    function addLiquidity(uint256 riskDesired, uint256 safeDesired, uint256 minShares, address recipient)
        external
        returns (uint256 riskUsed, uint256 safeUsed, uint256 shares);

    /// @notice Burn `shares` from msg.sender and pay out the matching share of both reserves.
    function removeLiquidity(uint256 shares, uint256 minRisk, uint256 minSafe, address recipient)
        external
        returns (uint256 riskOut, uint256 safeOut);

    /// @notice The accumulator as it stands in the current block (accrued without writing).
    function currentCumulative() external view returns (uint256 priceCumulative, uint64 blockNumber);

    /// @notice Number of observations stored so far (saturates at the ring-buffer capacity).
    function observationCount() external view returns (uint256);

    /// @notice Stored observation by age: 0 is the newest.
    function observationAt(uint256 age) external view returns (Observation memory);
}
