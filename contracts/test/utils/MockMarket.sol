// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { ISpotMarket } from "../../src/interfaces/ISpotMarket.sol";
import { MockERC20 } from "./MockERC20.sol";

/// @notice Test double for ISpotMarket. The test sets the TWAP and the spot price independently
///         and the market fills any size at the spot price less a fee, minting the output token.
///         That isolates the vault's logic from pool mechanics.
contract MockMarket is ISpotMarket {
    using SafeERC20 for IERC20;

    uint256 private constant BPS = 10_000;

    address public immutable override riskAsset;
    address public immutable override safeAsset;
    uint256 public immutable override priceScale;

    uint256 public spot;
    uint256 public twap;
    uint256 public feeBps;
    uint32 public override maxTwapWindow = 63;

    error InvalidToken();
    error InsufficientOutput(uint256 amountOut, uint256 minAmountOut);

    constructor(address riskAsset_, address safeAsset_, uint256 priceWad) {
        riskAsset = riskAsset_;
        safeAsset = safeAsset_;
        priceScale = 10 ** (18 + IERC20Metadata(riskAsset_).decimals() - IERC20Metadata(safeAsset_).decimals());
        spot = priceWad;
        twap = priceWad;
    }

    /// @notice Move both prices together: a move the TWAP has fully caught up with.
    function setPrice(uint256 priceWad) external {
        spot = priceWad;
        twap = priceWad;
    }

    function setSpot(uint256 priceWad) external {
        spot = priceWad;
    }

    function setTwap(uint256 priceWad) external {
        twap = priceWad;
    }

    function setFeeBps(uint256 feeBps_) external {
        feeBps = feeBps_;
    }

    function setMaxTwapWindow(uint32 window) external {
        maxTwapWindow = window;
    }

    function spotPrice() external view override returns (uint256) {
        return spot;
    }

    function twapPrice(uint32) external view override returns (uint256) {
        return twap;
    }

    function quoteExactIn(address tokenIn, uint256 amountIn) public view override returns (uint256) {
        uint256 gross;
        if (tokenIn == riskAsset) gross = Math.mulDiv(amountIn, spot, priceScale);
        else if (tokenIn == safeAsset) gross = Math.mulDiv(amountIn, priceScale, spot);
        else revert InvalidToken();
        return gross * (BPS - feeBps) / BPS;
    }

    function swapExactIn(address tokenIn, uint256 amountIn, uint256 minAmountOut, address recipient)
        external
        override
        returns (uint256 amountOut)
    {
        amountOut = quoteExactIn(tokenIn, amountIn);
        if (amountOut == 0 || amountOut < minAmountOut) revert InsufficientOutput(amountOut, minAmountOut);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        MockERC20(tokenIn == riskAsset ? safeAsset : riskAsset).mint(recipient, amountOut);
    }
}
