// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ISpotMarket
/// @notice The venue abstraction the vault trades against: a two-asset spot market (risk asset
///         against safe asset) that can quote, swap, and report a block-weighted average price.
/// @dev Price convention used everywhere in the protocol:
///
///        priceWad   = price of ONE WHOLE risk token, in WHOLE safe tokens, scaled by 1e18
///        priceScale = 10 ** (18 + riskDecimals - safeDecimals)
///
///        safeAmount = riskAmount * priceWad / priceScale      (both in raw token units)
///        riskAmount = safeAmount * priceScale / priceWad
///
///      Any venue (this repo's ConstantProductPool, or an adapter around Uniswap, Kuru or an oracle)
///      can back the vault as long as it honours this interface.
interface ISpotMarket {
    /// @notice The volatile asset (for example MON).
    function riskAsset() external view returns (address);

    /// @notice The stable asset positions are denominated in (for example a dollar token).
    function safeAsset() external view returns (address);

    /// @notice 10 ** (18 + riskDecimals - safeDecimals); see the price convention above.
    function priceScale() external view returns (uint256);

    /// @notice Current spot price. Can be moved inside a single transaction, so it must never be
    ///         used on its own to decide a trade.
    function spotPrice() external view returns (uint256 priceWad);

    /// @notice Average of the start-of-block spot price over AT LEAST the last `windowBlocks` blocks.
    /// @dev The price a block contributes is the price left by the previous block, so nothing done
    ///      inside the current block can change the value returned in that same block.
    ///      If the market has less history than `windowBlocks`, the average covers the history it
    ///      has; with no elapsed block at all it returns the spot price.
    /// @param windowBlocks Requested window in blocks; must be > 0 and <= maxTwapWindow().
    function twapPrice(uint32 windowBlocks) external view returns (uint256 priceWad);

    /// @notice Largest window twapPrice() accepts.
    function maxTwapWindow() external view returns (uint32);

    /// @notice Output of swapping `amountIn` of `tokenIn` right now, after fees. Returns 0 instead
    ///         of reverting when the trade is too small to produce any output.
    function quoteExactIn(address tokenIn, uint256 amountIn) external view returns (uint256 amountOut);

    /// @notice Swap an exact input. Pulls `amountIn` of `tokenIn` from msg.sender (allowance
    ///         required) and sends the output token to `recipient`.
    /// @dev Reverts if the output would be below `minAmountOut` or zero.
    function swapExactIn(address tokenIn, uint256 amountIn, uint256 minAmountOut, address recipient)
        external
        returns (uint256 amountOut);
}
