// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { ISpotMarket } from "../../src/interfaces/ISpotMarket.sol";
import { VestroiaVault } from "../../src/VestroiaVault.sol";
import { MockMarket } from "../utils/MockMarket.sol";
import { VaultFixture } from "../utils/VaultFixture.sol";

/// @notice Behaviour of the vault against a market whose prices the test controls.
///         Reference position used throughout: 100 USD, 90% floor, 4x, price 0.02, no fee.
///         It opens as 60 USD + 2,000 RISK (40 USD of exposure).
contract VestroiaVaultTest is VaultFixture {
    // ---------------------------------------------------------- constructor

    function test_Constructor_SetsConfigAndApprovesMarket() public view {
        assertEq(address(vault.market()), address(market));
        assertEq(vault.riskAsset(), address(risk));
        assertEq(vault.safeAsset(), address(safe));
        assertEq(vault.priceScale(), PRICE_SCALE);
        assertEq(vault.twapWindow(), 10);
        assertEq(vault.rebalanceBandBps(), 500);
        assertEq(vault.maxDeviationBps(), 200);
        assertEq(vault.minFloorBps(), 5000);
        assertEq(vault.maxFloorBps(), 9900);
        assertEq(vault.minMultiplierWad(), 1e18);
        assertEq(vault.maxMultiplierWad(), 6e18);
        assertEq(vault.minDeposit(), USD);
        assertEq(risk.allowance(address(vault), address(market)), type(uint256).max);
        assertEq(safe.allowance(address(vault), address(market)), type(uint256).max);
    }

    function test_Constructor_RevertsOnInvalidConfig() public {
        IVestroiaVault.Config memory c = _defaultConfig();
        c.market = ISpotMarket(address(0));
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.twapWindow = 0;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.twapWindow = market.maxTwapWindow() + 1;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.rebalanceBandBps = 0;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.rebalanceBandBps = 2001;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.maxDeviationBps = 0;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.maxDeviationBps = 2001;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.minFloorBps = 0;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.minFloorBps = c.maxFloorBps + 1;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.maxFloorBps = 9901;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.minMultiplierWad = 1e18 - 1;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.minMultiplierWad = c.maxMultiplierWad + 1;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.maxMultiplierWad = 10e18 + 1;
        _expectInvalidConfig(c);

        c = _defaultConfig();
        c.minDeposit = 0;
        _expectInvalidConfig(c);
    }

    function test_Constructor_RevertsWhenMarketAssetsAreTheSame() public {
        MockMarket broken = new MockMarket(address(risk), address(risk), P0);
        IVestroiaVault.Config memory c = _defaultConfig();
        c.market = ISpotMarket(address(broken));
        _expectInvalidConfig(c);
    }

    function _expectInvalidConfig(IVestroiaVault.Config memory c) private {
        vm.expectRevert(IVestroiaVault.InvalidConfig.selector);
        new VestroiaVault(c);
    }

    // ----------------------------------------------------------------- open

    function test_Open_CreatesPositionAndBuysTargetExposure() public {
        uint256 balanceBefore = safe.balanceOf(alice);

        vm.expectEmit(address(vault));
        emit IVestroiaVault.Opened(alice, 100 * USD, FLOOR_90, MULT_4X, 90 * USD);
        vm.expectEmit(address(vault));
        emit IVestroiaVault.Rebalanced(
            alice, IVestroiaVault.Action.BuyRisk, 40 * USD, 2000 * RISK, P0, 100 * USD, 40 * USD, 90 * USD
        );
        _open(alice, 100 * USD);

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.safeBalance, 60 * USD, "safe");
        assertEq(p.riskBalance, 2000 * RISK, "risk");
        assertEq(p.floor, 90 * USD, "floor");
        assertEq(p.principal, 100 * USD, "principal");
        assertEq(p.multiplierWad, MULT_4X);
        assertEq(p.floorBps, FLOOR_90);
        assertEq(p.lastRebalanceBlock, block.number);

        assertEq(safe.balanceOf(alice), balanceBefore - 100 * USD, "pulled from owner");
        assertEq(vault.accountCount(), 1);
        assertEq(vault.accountAt(0), alice);
    }

    function test_Open_RevertsWhenPositionExists() public {
        _open(alice, 100 * USD);
        vm.expectRevert(IVestroiaVault.PositionExists.selector);
        _open(alice, 100 * USD);
    }

    function test_Open_RevertsBelowMinDeposit() public {
        vm.prank(alice);
        vm.expectRevert(IVestroiaVault.AmountTooSmall.selector);
        vault.open(USD - 1, FLOOR_90, MULT_4X);
    }

    function test_Open_RevertsOnFloorOutOfRange() public {
        vm.startPrank(alice);
        vm.expectRevert(IVestroiaVault.InvalidFloor.selector);
        vault.open(100 * USD, 4999, MULT_4X);
        vm.expectRevert(IVestroiaVault.InvalidFloor.selector);
        vault.open(100 * USD, 9901, MULT_4X);
        vm.stopPrank();
    }

    function test_Open_RevertsOnMultiplierOutOfRange() public {
        vm.startPrank(alice);
        vm.expectRevert(IVestroiaVault.InvalidMultiplier.selector);
        vault.open(100 * USD, FLOOR_90, 1e18 - 1);
        vm.expectRevert(IVestroiaVault.InvalidMultiplier.selector);
        vault.open(100 * USD, FLOOR_90, 6e18 + 1);
        vm.stopPrank();
    }

    function test_Open_StaysInSafeAssetWhenMarketIsOutsideTheBound() public {
        // Spot 5% above the TWAP: buying now would overpay, so the first trade waits.
        market.setSpot(P0 * 105 / 100);

        vm.expectEmit(address(vault));
        emit IVestroiaVault.RebalanceDeferred(alice, IVestroiaVault.DeferReason.ExecutionBelowTwapBound);
        _open(alice, 100 * USD);

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.safeBalance, 100 * USD);
        assertEq(p.riskBalance, 0);
        assertEq(p.lastRebalanceBlock, 0);
    }

    // -------------------------------------------------------------- deposit

    function test_Deposit_RaisesFloorAndRebalances() public {
        _open(alice, 100 * USD);

        vm.expectEmit(address(vault));
        emit IVestroiaVault.Deposited(alice, 100 * USD, 180 * USD);
        vm.prank(alice);
        vault.deposit(100 * USD);

        // 200 USD of value, 180 floor, 20 cushion, 80 target: buys another 40 USD of risk.
        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.floor, 180 * USD);
        assertEq(p.principal, 200 * USD);
        assertEq(p.safeBalance, 120 * USD);
        assertEq(p.riskBalance, 4000 * RISK);
    }

    function test_Deposit_RevertsWithoutPosition() public {
        vm.prank(alice);
        vm.expectRevert(IVestroiaVault.NoPosition.selector);
        vault.deposit(100 * USD);
    }

    function test_Deposit_RevertsBelowMinDeposit() public {
        _open(alice, 100 * USD);
        vm.prank(alice);
        vm.expectRevert(IVestroiaVault.AmountTooSmall.selector);
        vault.deposit(USD - 1);
    }

    // ------------------------------------------------------------ rebalance

    function test_Rebalance_SellsWhenPriceFalls() public {
        _open(alice, 100 * USD);
        market.setPrice(0.018e18); // -10%

        // Exposure 36, value 96, cushion 6, target 24: sell 12 USD of risk (666.67 RISK, rounded up).
        uint256 riskSold = 666_666_666_666_666_666_667;
        vm.expectEmit(address(vault));
        emit IVestroiaVault.Rebalanced(
            alice, IVestroiaVault.Action.SellRisk, riskSold, 12 * USD, 0.018e18, 96 * USD - 1, 24 * USD - 1, 90 * USD
        );
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.safeBalance, 72 * USD);
        assertEq(p.riskBalance, 2000 * RISK - riskSold);
        assertGe(_value(alice), p.floor);
    }

    function test_Rebalance_BuysWhenPriceRises() public {
        _open(alice, 100 * USD);
        market.setPrice(0.022e18); // +10%

        // Exposure 44, value 104, cushion 14, target 56: spend 12 USD.
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.safeBalance, 48 * USD);
        assertEq(p.riskBalance, 2000 * RISK + 545_454_545_454_545_454_545);
    }

    function test_Rebalance_DoesNothingInsideBand() public {
        _open(alice, 100 * USD);
        market.setPrice(0.0201e18); // +0.5%: drift is 0.6 USD against a 40.8 USD target, the band is 5%

        vm.recordLogs();
        vm.prank(keeper);
        assertFalse(vault.rebalance(alice));
        assertEq(vm.getRecordedLogs().length, 0, "no event when nothing is due");
        assertFalse(vault.needsRebalance(alice));
    }

    function test_Rebalance_SellsEverythingAtTheFloor() public {
        _open(alice, 100 * USD);
        market.setPrice(0.015e18); // -25% in one step: exactly 1 / multiplier

        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.riskBalance, 0);
        assertEq(p.safeBalance, 90 * USD, "lands exactly on the floor");
    }

    function test_Rebalance_ReportsFloorBreachAfterGap() public {
        _open(alice, 100 * USD);
        market.setPrice(0.014e18); // -30% in one step: more than 1 / multiplier

        vm.expectEmit(address(vault));
        emit IVestroiaVault.FloorBreached(alice, 88 * USD, 90 * USD);
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.riskBalance, 0);
        assertEq(p.safeBalance, 88 * USD);
        assertTrue(vault.statusOf(alice).floorBreached);

        // Out of the market: nothing further to do, and no repeated breach events.
        vm.recordLogs();
        assertFalse(vault.rebalance(alice));
        assertEq(vm.getRecordedLogs().length, 0);
    }

    function test_Rebalance_CapsExposureAtPositionValue() public {
        _open(alice, 100 * USD);
        market.setPrice(0.04e18); // price doubles

        // Value 140, cushion 50, 4x would be 200: capped at 140, so everything goes into risk.
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.safeBalance, 0);
        assertEq(p.riskBalance, 3500 * RISK);
        assertEq(_exposure(alice), _value(alice));
    }

    function test_Rebalance_IgnoresSpotWhenDeciding() public {
        _open(alice, 100 * USD);
        market.setSpot(0.01e18); // spot halves inside the block; the TWAP has not moved

        vm.recordLogs();
        vm.prank(keeper);
        assertFalse(vault.rebalance(alice));
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(vault.positionOf(alice).riskBalance, 2000 * RISK, "no forced sale");
    }

    function test_Rebalance_DefersWhenExecutionIsBelowTwapBound() public {
        _open(alice, 100 * USD);
        market.setPrice(0.018e18);
        market.setSpot(0.0175e18); // 2.8% under the TWAP; the bound is 2%

        assertEq(uint8(vault.statusOf(alice).action), uint8(IVestroiaVault.Action.SellRisk), "due");
        assertFalse(vault.needsRebalance(alice), "but not executable");

        vm.expectEmit(address(vault));
        emit IVestroiaVault.RebalanceDeferred(alice, IVestroiaVault.DeferReason.ExecutionBelowTwapBound);
        vm.prank(keeper);
        assertFalse(vault.rebalance(alice));
        assertEq(vault.positionOf(alice).riskBalance, 2000 * RISK);
    }

    function test_Rebalance_ExecutesJustInsideTheBound() public {
        _open(alice, 100 * USD);
        market.setPrice(0.018e18);
        market.setSpot(0.01765e18); // 1.94% under the TWAP

        assertTrue(vault.needsRebalance(alice));
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));
        assertEq(vault.positionOf(alice).safeBalance, 60 * USD + 11_766_666);
    }

    function test_Rebalance_DefersWhenOutputWouldBeZero() public {
        _open(alice, 100 * USD);
        market.setPrice(0.014e18); // cushion gone: everything must be sold
        market.setFeeBps(10_000); // a market that returns nothing

        vm.expectEmit(address(vault));
        emit IVestroiaVault.RebalanceDeferred(alice, IVestroiaVault.DeferReason.ZeroOutput);
        assertFalse(vault.rebalance(alice));
        assertFalse(vault.needsRebalance(alice));
    }

    function test_Rebalance_ReturnsFalseForUnknownAccount() public {
        assertFalse(vault.rebalance(bob));
        assertFalse(vault.needsRebalance(bob));
    }

    function test_Rebalance_IsPermissionlessButCannotMoveFundsOut() public {
        _open(alice, 100 * USD);
        market.setPrice(0.018e18);
        uint256 valueBefore = _value(alice);

        vm.prank(bob);
        vault.rebalance(alice);

        assertApproxEqAbs(_value(alice), valueBefore, 1, "value only changes form");
        assertEq(safe.balanceOf(bob), 1_000_000 * USD);
        assertEq(risk.balanceOf(bob), 0);
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe());
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk());
    }

    function test_Rebalance_PaysTheMarketFee() public {
        _open(alice, 100 * USD);
        market.setFeeBps(30);
        market.setPrice(0.018e18);

        vm.prank(keeper);
        vault.rebalance(alice);

        // 12 USD of risk sold, 0.3% fee: 11.964 USD received.
        assertEq(vault.positionOf(alice).safeBalance, 60 * USD + 11_964_000);
    }

    function test_RebalanceMany_SkipsAccountsThatAreNotDue() public {
        _open(alice, 100 * USD);
        vm.prank(bob);
        vault.open(100 * USD, FLOOR_90, 1e18); // 1x: 10 USD of exposure, drifts far less
        market.setPrice(0.018e18);

        address[] memory accounts = new address[](4);
        accounts[0] = alice;
        accounts[1] = bob; // drift 0: at 1x the exposure simply follows the cushion
        accounts[2] = keeper; // no position
        accounts[3] = alice; // duplicate: already at target after the first pass

        vm.prank(keeper);
        assertEq(vault.rebalanceMany(accounts), 1);
        assertEq(vault.positionOf(alice).safeBalance, 72 * USD);
        assertEq(vault.positionOf(bob).riskBalance, 500 * RISK);
    }

    // ------------------------------------------------------------- withdraw

    function test_Withdraw_PartialIsProRata() public {
        _open(alice, 100 * USD);
        uint256 balanceBefore = safe.balanceOf(alice);

        vm.expectEmit(address(vault));
        emit IVestroiaVault.Withdrawn(alice, 2500, 25 * USD, 500 * RISK, 67_500_000);
        vm.prank(alice);
        uint256 out = vault.withdraw(2500, 25 * USD);

        assertEq(out, 25 * USD);
        assertEq(safe.balanceOf(alice), balanceBefore + 25 * USD);
        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.safeBalance, 45 * USD);
        assertEq(p.riskBalance, 1500 * RISK);
        assertEq(p.floor, 67_500_000);
        assertEq(p.principal, 75 * USD);
        assertFalse(vault.needsRebalance(alice), "proportions are unchanged");
    }

    function test_Withdraw_FullClosesPosition() public {
        _open(alice, 100 * USD);

        vm.prank(alice);
        uint256 out = vault.withdraw(10_000, 0);

        assertEq(out, 100 * USD);
        assertEq(vault.positionOf(alice).multiplierWad, 0);
        assertEq(vault.accountCount(), 0);
        assertEq(vault.totalSafe(), 0);
        assertEq(vault.totalRisk(), 0);

        // The account can start again with a different profile.
        vm.prank(alice);
        vault.open(50 * USD, 8000, 2e18);
        assertEq(vault.positionOf(alice).floor, 40 * USD);
    }

    function test_Withdraw_RevertsBelowMinSafeOut() public {
        _open(alice, 100 * USD);
        market.setSpot(0.01e18); // selling 2,000 RISK now fetches 20 USD, not 40

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IVestroiaVault.SlippageExceeded.selector, 80 * USD, 100 * USD));
        vault.withdraw(10_000, 100 * USD);
    }

    function test_Withdraw_IsNotBlockedByTheTwapBound() public {
        _open(alice, 100 * USD);
        market.setSpot(0.01e18); // 50% under the TWAP: a rebalance would be deferred

        vm.prank(alice);
        assertEq(vault.withdraw(10_000, 80 * USD), 80 * USD);
    }

    function test_Withdraw_HandsOverUnsellableDust() public {
        _open(alice, 100 * USD);
        market.setSpot(1); // any sale rounds to zero output

        vm.prank(alice);
        uint256 out = vault.withdraw(10_000, 0);

        assertEq(out, 60 * USD);
        assertEq(risk.balanceOf(alice), 2000 * RISK, "risk asset returned as is");
        assertEq(risk.balanceOf(address(vault)), 0);
    }

    function test_Withdraw_RevertsOnInvalidShare() public {
        _open(alice, 100 * USD);
        vm.startPrank(alice);
        vm.expectRevert(IVestroiaVault.InvalidShare.selector);
        vault.withdraw(0, 0);
        vm.expectRevert(IVestroiaVault.InvalidShare.selector);
        vault.withdraw(10_001, 0);
        vm.stopPrank();
    }

    function test_Withdraw_RevertsWithoutPosition() public {
        vm.prank(alice);
        vm.expectRevert(IVestroiaVault.NoPosition.selector);
        vault.withdraw(10_000, 0);
    }

    function test_WithdrawInKind_TransfersBothAssetsWithoutTrading() public {
        _open(alice, 100 * USD);
        market.setFeeBps(10_000); // the market is unusable

        vm.expectEmit(address(vault));
        emit IVestroiaVault.WithdrawnInKind(alice, 5000, 30 * USD, 1000 * RISK, 45 * USD);
        vm.prank(alice);
        (uint256 safeOut, uint256 riskOut) = vault.withdrawInKind(5000);

        assertEq(safeOut, 30 * USD);
        assertEq(riskOut, 1000 * RISK);
        assertEq(risk.balanceOf(alice), 1000 * RISK);
        assertEq(vault.positionOf(alice).floor, 45 * USD);

        vm.prank(alice);
        vault.withdrawInKind(10_000);
        assertEq(vault.accountCount(), 0);
        assertEq(risk.balanceOf(alice), 2000 * RISK);
    }

    // ------------------------------------------------------------ lockGains

    function test_LockGains_RaisesFloorAndDeRisks() public {
        _open(alice, 100 * USD);
        market.setPrice(0.03e18); // +50%
        vault.rebalance(alice); // value 120, fully invested: 4,000 RISK
        assertEq(vault.positionOf(alice).riskBalance, 4000 * RISK);

        vm.expectEmit(address(vault));
        emit IVestroiaVault.GainsLocked(alice, 90 * USD, 108 * USD);
        vm.prank(alice);
        uint256 floor = vault.lockGains();

        // New floor 108, cushion 12, target 48: sells 72 USD of risk.
        assertEq(floor, 108 * USD);
        IVestroiaVault.Position memory p = vault.positionOf(alice);
        assertEq(p.floor, 108 * USD);
        assertEq(p.safeBalance, 72 * USD);
        assertEq(p.riskBalance, 1600 * RISK);
    }

    function test_LockGains_NeverLowersFloor() public {
        _open(alice, 100 * USD);
        market.setPrice(0.018e18);

        vm.prank(alice);
        assertEq(vault.lockGains(), 90 * USD);
        assertEq(vault.positionOf(alice).floor, 90 * USD);
    }

    function test_LockGains_RevertsWithoutPosition() public {
        vm.prank(alice);
        vm.expectRevert(IVestroiaVault.NoPosition.selector);
        vault.lockGains();
    }

    // ---------------------------------------------------------------- views

    function test_StatusOf_ReportsValuationAndPlannedTrade() public {
        _open(alice, 100 * USD);
        market.setPrice(0.018e18);

        IVestroiaVault.Status memory s = vault.statusOf(alice);
        assertEq(s.priceWad, 0.018e18);
        assertEq(s.value, 96 * USD);
        assertEq(s.floor, 90 * USD);
        assertEq(s.cushion, 6 * USD);
        assertEq(s.exposure, 36 * USD);
        assertEq(s.targetExposure, 24 * USD);
        assertEq(uint8(s.action), uint8(IVestroiaVault.Action.SellRisk));
        assertEq(s.amountIn, 666_666_666_666_666_666_667);
        assertFalse(s.floorBreached);
    }

    function test_StatusOf_RevertsWithoutPosition() public {
        vm.expectRevert(IVestroiaVault.NoPosition.selector);
        vault.statusOf(alice);
    }

    function test_AccountsPending_PagesThroughAccounts() public {
        assertEq(vault.accountsPending(0, 10).length, 0, "empty vault");

        _open(alice, 100 * USD);
        _open(bob, 100 * USD);
        assertEq(vault.accountsPending(0, 10).length, 0, "nothing due");

        market.setPrice(0.018e18);
        address[] memory pending = vault.accountsPending(0, 10);
        assertEq(pending.length, 2);
        assertEq(pending[0], alice);
        assertEq(pending[1], bob);

        pending = vault.accountsPending(1, 1);
        assertEq(pending.length, 1);
        assertEq(pending[0], bob);

        assertEq(vault.accountsPending(2, 5).length, 0, "past the end");
        assertEq(vault.accountsPending(0, 0).length, 0, "zero count");

        vault.rebalanceMany(vault.accountsPending(0, 10));
        assertEq(vault.accountsPending(0, 10).length, 0, "all rebalanced");
    }

    function test_Totals_MatchPositionsAndBalances() public {
        _open(alice, 100 * USD);
        _open(bob, 250 * USD);
        market.setPrice(0.017e18);
        vault.rebalance(alice);
        vm.prank(bob);
        vault.withdraw(3000, 0);
        market.setPrice(0.021e18);
        vault.rebalance(bob);

        IVestroiaVault.Position memory a = vault.positionOf(alice);
        IVestroiaVault.Position memory b = vault.positionOf(bob);
        assertEq(vault.totalSafe(), uint256(a.safeBalance) + b.safeBalance);
        assertEq(vault.totalRisk(), uint256(a.riskBalance) + b.riskBalance);
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe());
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk());
    }
}
