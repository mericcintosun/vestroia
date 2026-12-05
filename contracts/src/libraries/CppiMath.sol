// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { IVestroiaVault } from "../interfaces/IVestroiaVault.sol";

/// @title CppiMath
/// @notice The arithmetic of constant proportion portfolio insurance, kept free of state so every
///         rule can be tested in isolation.
/// @dev Amounts are raw token units. Prices follow the ISpotMarket convention:
///      safeAmount = riskAmount * priceWad / priceScale.
library CppiMath {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;

    /// @notice A position valued at one price, and the trade that brings it back to target.
    struct Plan {
        IVestroiaVault.Action action; // None when the position is inside its band
        uint256 amountIn; // input-token amount of the trade (risk asset to sell, or safe asset to spend)
        uint256 value; // safe balance + exposure, in safe-asset units
        uint256 exposure; // risk balance valued at the price, in safe-asset units
        uint256 targetExposure; // min(multiplier * cushion, value)
    }

    /// @notice Value of `riskAmount` in safe-asset units, rounded down.
    function toSafe(uint256 riskAmount, uint256 priceWad, uint256 priceScale) internal pure returns (uint256) {
        return Math.mulDiv(riskAmount, priceWad, priceScale);
    }

    /// @notice Risk-asset amount worth `safeAmount`, rounded down.
    function toRisk(uint256 safeAmount, uint256 priceWad, uint256 priceScale) internal pure returns (uint256) {
        return Math.mulDiv(safeAmount, priceScale, priceWad);
    }

    /// @notice Risk-asset amount worth `safeAmount`, rounded up.
    function toRiskUp(uint256 safeAmount, uint256 priceWad, uint256 priceScale) internal pure returns (uint256) {
        return Math.mulDiv(safeAmount, priceScale, priceWad, Math.Rounding.Ceil);
    }

    /// @notice The part of `value` above `floor`; zero once the floor is reached.
    function cushion(uint256 value, uint256 floor) internal pure returns (uint256) {
        return value > floor ? value - floor : 0;
    }

    /// @notice Exposure the position should hold: `multiplier * cushion`, never more than its value.
    function targetExposure(uint256 value, uint256 floor, uint256 multiplierWad) internal pure returns (uint256) {
        return Math.min(Math.mulDiv(cushion(value, floor), multiplierWad, WAD), value);
    }

    /// @notice Value a position at `priceWad` and decide the trade that restores its target exposure.
    /// @dev A trade is planned when the exposure is at least `bandBps` OF THE TARGET away from the
    ///      target. The band is relative to the target, not to the position's value, on purpose: it
    ///      keeps `exposure < (1 + band) * multiplier * cushion` for every position left inside
    ///      its band, however small the cushion has become, which is what bounds the price fall the
    ///      floor survives between two checks. Before trading costs that bound is
    ///      `1 / ((1 + band) * multiplier)`; the cost of each sale lowers it (the derivation and the
    ///      cost-inclusive path bound are in test/fuzz/CppiBounds.sol and docs/architecture.md).
    ///      A band measured against the value would let the exposure exceed what a nearly exhausted
    ///      cushion can bear.
    ///      When the cushion is gone the target is zero and everything is sold.
    ///      Sales round the amount up (never leave exposure above target), purchases never spend
    ///      more than the safe balance.
    function plan(
        uint256 safeBalance,
        uint256 riskBalance,
        uint256 floor,
        uint256 multiplierWad,
        uint256 bandBps,
        uint256 priceWad,
        uint256 priceScale
    ) internal pure returns (Plan memory p) {
        p.exposure = toSafe(riskBalance, priceWad, priceScale);
        p.value = safeBalance + p.exposure;
        p.targetExposure = targetExposure(p.value, floor, multiplierWad);

        if (p.exposure > p.targetExposure) {
            if (p.targetExposure == 0) {
                p.action = IVestroiaVault.Action.SellRisk;
                p.amountIn = riskBalance;
            } else {
                uint256 excess = p.exposure - p.targetExposure;
                if (excess * BPS >= bandBps * p.targetExposure) {
                    p.action = IVestroiaVault.Action.SellRisk;
                    p.amountIn = Math.min(riskBalance, toRiskUp(excess, priceWad, priceScale));
                }
            }
        } else if (p.targetExposure > p.exposure) {
            uint256 shortfall = p.targetExposure - p.exposure;
            if (shortfall * BPS >= bandBps * p.targetExposure) {
                uint256 spend = Math.min(shortfall, safeBalance);
                if (spend != 0) {
                    p.action = IVestroiaVault.Action.BuyRisk;
                    p.amountIn = spend;
                }
            }
        }
    }
}
