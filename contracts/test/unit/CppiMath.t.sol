// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";

/// @notice Known answers for the CPPI arithmetic, with an 18-decimal risk asset and a 6-decimal
///         safe asset (priceScale 1e30).
contract CppiMathTest is Test {
    uint256 private constant USD = 1e6;
    uint256 private constant RISK = 1e18;
    uint256 private constant SCALE = 1e30;
    uint256 private constant P = 0.02e18;
    uint256 private constant M4 = 4e18;
    uint256 private constant BAND = 500;

    function test_ToSafe_ConvertsAtPrice() public pure {
        assertEq(CppiMath.toSafe(2000 * RISK, P, SCALE), 40 * USD);
        assertEq(CppiMath.toSafe(1, P, SCALE), 0, "rounds down");
    }

    function test_ToRisk_RoundsDownAndToRiskUp_RoundsUp() public pure {
        assertEq(CppiMath.toRisk(40 * USD, P, SCALE), 2000 * RISK);
        assertEq(CppiMath.toRisk(12 * USD, 0.018e18, SCALE), 666_666_666_666_666_666_666);
        assertEq(CppiMath.toRiskUp(12 * USD, 0.018e18, SCALE), 666_666_666_666_666_666_667);
        assertEq(CppiMath.toRiskUp(40 * USD, P, SCALE), 2000 * RISK, "exact division is not bumped");
    }

    function test_Cushion_IsZeroAtAndBelowFloor() public pure {
        assertEq(CppiMath.cushion(100, 90), 10);
        assertEq(CppiMath.cushion(90, 90), 0);
        assertEq(CppiMath.cushion(80, 90), 0);
    }

    function test_TargetExposure_IsMultiplierTimesCushion() public pure {
        assertEq(CppiMath.targetExposure(100 * USD, 90 * USD, M4), 40 * USD);
        assertEq(CppiMath.targetExposure(100 * USD, 90 * USD, 1e18), 10 * USD);
        assertEq(CppiMath.targetExposure(100 * USD, 90 * USD, 2.5e18), 25 * USD);
    }

    function test_TargetExposure_IsCappedAtValue() public pure {
        assertEq(CppiMath.targetExposure(140 * USD, 90 * USD, M4), 140 * USD);
    }

    function test_TargetExposure_IsZeroBelowFloor() public pure {
        assertEq(CppiMath.targetExposure(88 * USD, 90 * USD, M4), 0);
    }

    function test_Plan_BuysFromAllSafe() public pure {
        CppiMath.Plan memory p = CppiMath.plan(100 * USD, 0, 90 * USD, M4, BAND, P, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.BuyRisk));
        assertEq(p.amountIn, 40 * USD);
        assertEq(p.value, 100 * USD);
        assertEq(p.exposure, 0);
        assertEq(p.targetExposure, 40 * USD);
    }

    function test_Plan_SellsExcessRoundedUp() public pure {
        CppiMath.Plan memory p = CppiMath.plan(60 * USD, 2000 * RISK, 90 * USD, M4, BAND, 0.018e18, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.SellRisk));
        assertEq(p.amountIn, 666_666_666_666_666_666_667);
        assertEq(p.value, 96 * USD);
        assertEq(p.exposure, 36 * USD);
        assertEq(p.targetExposure, 24 * USD);
    }

    function test_Plan_HoldsInsideBand() public pure {
        CppiMath.Plan memory p = CppiMath.plan(60 * USD, 2000 * RISK, 90 * USD, M4, BAND, 0.0201e18, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.None));
        assertEq(p.amountIn, 0);
    }

    function test_Plan_TradesExactlyAtTheBand() public pure {
        // Value 100, target 40, exposure 38: the shortfall is exactly 5% of the target.
        CppiMath.Plan memory p = CppiMath.plan(62 * USD, 1900 * RISK, 90 * USD, M4, BAND, P, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.BuyRisk));
        assertEq(p.amountIn, 2 * USD);

        // Same value with two units more exposure: just inside the band.
        p = CppiMath.plan(62 * USD - 2, 1900 * RISK + 1e14, 90 * USD, M4, BAND, P, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.None));
    }

    function test_Plan_BandIsRelativeToTargetNotValue() public pure {
        // Nearly exhausted cushion: value 90.5, target 2. An exposure of 2.2 is only 0.2% of the
        // value away from target, but 10% of the target, so it must be cut.
        CppiMath.Plan memory p = CppiMath.plan(88_300_000, 110 * RISK, 90 * USD, M4, BAND, P, SCALE);
        assertEq(p.value, 90_500_000);
        assertEq(p.targetExposure, 2 * USD);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.SellRisk));
        assertEq(p.amountIn, 10 * RISK);
    }

    function test_Plan_SellsEverythingWhenCushionIsGone() public pure {
        // Tiny exposure, far inside any band, but the position is below its floor.
        CppiMath.Plan memory p = CppiMath.plan(89 * USD, 5 * RISK, 90 * USD, M4, BAND, P, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.SellRisk));
        assertEq(p.amountIn, 5 * RISK);
        assertEq(p.targetExposure, 0);
    }

    function test_Plan_HoldsWhenBelowFloorWithNoExposure() public pure {
        CppiMath.Plan memory p = CppiMath.plan(88 * USD, 0, 90 * USD, M4, BAND, P, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.None));
    }

    function test_Plan_SpendsAtMostTheSafeBalance() public pure {
        // Value 140 after the price doubled; the cap makes the target the whole value.
        CppiMath.Plan memory p = CppiMath.plan(60 * USD, 2000 * RISK, 90 * USD, M4, BAND, 0.04e18, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.BuyRisk));
        assertEq(p.amountIn, 60 * USD);
    }

    function test_Plan_HoldsWhenFullyInvestedAndCapped() public pure {
        CppiMath.Plan memory p = CppiMath.plan(0, 3500 * RISK, 90 * USD, M4, BAND, 0.04e18, SCALE);
        assertEq(uint8(p.action), uint8(IVestroiaVault.Action.None));
    }
}
