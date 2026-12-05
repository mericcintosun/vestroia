// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Vm } from "forge-std/Vm.sol";
import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { VestroiaVault } from "../../src/VestroiaVault.sol";
import { AttackBase } from "./AttackBase.sol";

/// @notice Strangers, donations, odd batches and dust. Nothing here may revert unexpectedly, move
///         value from a position to anyone else, or lose more than the rounding that is bounded in
///         the comment next to each assertion.
contract GriefingTest is AttackBase {
    using SafeCast for uint256;

    address internal stranger = makeAddr("stranger");

    /// @dev The position's fields, read by name.
    function _position(address account) internal view returns (bytes32) {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        return keccak256(abi.encode(p.safeBalance, p.riskBalance, p.floor, p.principal, p.multiplierWad, p.floorBps));
    }

    function _books(address account) internal view returns (bytes32) {
        return keccak256(abi.encode(_position(account), vault.totalSafe(), vault.totalRisk(), vault.accountCount()));
    }

    // ------------------------------------------------------------ strangers

    function test_Rebalance_RepeatedStrangerCallsInsideTheBandChangeNothing() public {
        _open(alice, 1000 * USD);
        // A 1% fall: value 0.996, cushion 0.096, target 0.384 against exposure 0.396 (of the deposit);
        // the excess 0.012 is below 5% of the target (0.0192), so the position stays inside its band.
        _setPrice(_shifted(_spot(), -100));
        assertFalse(vault.needsRebalance(alice));
        bytes32 before = _books(alice);
        uint256 poolSafe = safe.balanceOf(address(pool));

        for (uint256 i; i < 50; ++i) {
            vm.prank(stranger);
            assertFalse(vault.rebalance(alice));
            _advance(1);
        }
        assertEq(_books(alice), before, "spam must not change the position");
        assertEq(safe.balanceOf(address(pool)), poolSafe, "spam must not trade");

        vm.prank(alice);
        uint256 out = vault.withdraw(10_000, 0);
        assertGt(out, 0);
    }

    function test_Rebalance_StrangerCannotMakeTheOwnersLaterCallsFail() public {
        _open(alice, 1000 * USD);
        _setPrice(_shifted(_spot(), -1000));
        _fund(alice, 10 * USD);
        // A stranger executes the due sale just before the owner acts.
        vm.prank(stranger);
        assertTrue(vault.rebalance(alice));
        vm.prank(stranger);
        assertFalse(vault.rebalance(alice));

        vm.prank(alice);
        vault.deposit(10 * USD);
        vm.prank(alice);
        vault.lockGains();
        vm.prank(alice);
        (uint256 safeOut,) = vault.withdrawInKind(5000);
        assertGt(safeOut, 0);
        vm.prank(alice);
        assertGt(vault.withdraw(10_000, 0), 0);
        assertEq(vault.accountCount(), 0);
    }

    // ------------------------------------------------------------ donations

    function test_Donation_TokensSentToTheVaultChangeNoPositionAndNoTotal() public {
        _open(alice, 1000 * USD);
        _open(bob, 500 * USD);
        bytes32 a = _books(alice);
        bytes32 b = _position(bob);

        safe.mint(stranger, 777 * USD);
        risk.mint(stranger, 12_345e18);
        vm.startPrank(stranger);
        assertTrue(safe.transfer(address(vault), 777 * USD));
        assertTrue(risk.transfer(address(vault), 12_345e18));
        vm.stopPrank();

        assertEq(_books(alice), a);
        assertEq(_position(bob), b);
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe() + 777 * USD);
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk() + 12_345e18);

        // Alice leaves with exactly her own position; the donation stays behind and Bob is intact.
        uint256 bobValue = _value(bob);
        vm.prank(alice);
        vault.withdrawInKind(10_000);
        assertEq(_position(bob), b);
        assertEq(_value(bob), bobValue);
    }

    function test_Donation_ToThePoolIsIgnoredByTheTwap() public {
        uint256 twapBefore = _twap();
        safe.mint(stranger, 500_000 * USD);
        vm.prank(stranger);
        assertTrue(safe.transfer(address(pool), 500_000 * USD));
        _advance(TWAP_WINDOW);
        assertEq(_twap(), twapBefore, "reserves are tracked internally, so a donation cannot move the price");
    }

    // --------------------------------------------------------- rebalanceMany

    function test_RebalanceMany_DuplicatesClosedNeverOpenedAndEmptyListDoNotRevert() public {
        _open(alice, 1000 * USD);
        _open(bob, 1000 * USD);
        vm.prank(bob);
        vault.withdraw(10_000, 0); // closed
        address never = makeAddr("never");
        _setPrice(_shifted(_spot(), -1000));

        // Reference: a single rebalance of Alice in an identical state.
        uint256 snap = vm.snapshotState();
        vm.prank(keeper);
        vault.rebalance(alice);
        bytes32 single = _books(alice);
        uint256 singleValue = _value(alice);
        vm.revertToState(snap);

        address[] memory list = new address[](6);
        (list[0], list[1], list[2], list[3], list[4], list[5]) = (alice, alice, bob, never, alice, address(0));
        vm.prank(keeper);
        assertEq(vault.rebalanceMany(list), 1, "one account trades once");
        assertEq(_books(alice), single, "duplicates must give the same result as one call");
        assertEq(_value(alice), singleValue);

        vm.prank(keeper);
        assertEq(vault.rebalanceMany(new address[](0)), 0);
    }

    // ----------------------------------------------------------------- dust

    function test_Dust_SmallestAllowedDepositOpensAndWithdraws() public {
        _open(alice, 1 * USD);
        IVestroiaVault.Position memory p = vault.positionOf(alice);
        // 0.4 USD bought at 0.02 per token is about 20 tokens.
        assertGt(p.riskBalance, 19e18);
        vm.prank(alice);
        uint256 out = vault.withdraw(10_000, 0);
        // 0.4 USD is bought and sold again, each leg paying 30 bps: 2 * 0.4e6 * 30 / 10000 = 2400
        // units, plus an impact of about 0.4e6 / 2e12 (1e-7 of the trade) and a few units of rounding.
        assertGe(out, 1 * USD - 2400 - 10);
    }

    function test_Dust_OneBpsWithdrawalNeverReverts() public {
        _open(alice, 1 * USD);
        uint256 valueBefore = _value(alice);
        vm.prank(alice);
        uint256 out = vault.withdraw(1, 0);
        // One bp of 1 USD is 100 units; the risk part (about 0.4 USD) sells 1 bp, a sale of 40 units.
        assertLe(out, valueBefore / 10_000 + 1);
        assertEq(vault.accountCount(), 1);
    }

    /// @dev With a deposit floor of one unit the floor rounds to zero for a one-unit deposit
    ///      (1 * 9000 / 10000), a user-side effect: it lowers only the depositor's own protection.
    function test_Dust_UnitDepositsAddNoFloorWhenMinDepositIsOneUnit() public {
        IVestroiaVault.Config memory c = _config();
        c.minDeposit = 1;
        VestroiaVault tiny = new VestroiaVault(c);
        safe.mint(alice, 110);
        vm.startPrank(alice);
        safe.approve(address(tiny), type(uint256).max);
        tiny.open(100, 9000, 4e18);
        uint256 floorBefore = tiny.positionOf(alice).floor;
        for (uint256 i; i < 10; ++i) {
            tiny.deposit(1);
        }
        vm.stopPrank();
        emit log_named_uint("floor before ten one-unit deposits", floorBefore);
        emit log_named_uint("floor after ten one-unit deposits", tiny.positionOf(alice).floor);
        // 10 units deposited at 90% should add 9; each deposit adds floor(0.9) = 0.
        assertEq(tiny.positionOf(alice).floor, floorBefore);
        assertEq(tiny.positionOf(alice).principal, 110);
    }

    /// @dev Positions of 2 to 13 units with a one-unit minimum deposit, after falls of 0.5% to 15%.
    ///      Every call must return without reverting, and one that quotes zero must be reported as
    ///      deferred, not traded.
    function test_Dust_TinyPositionsNeverRevertOnRebalance() public {
        IVestroiaVault.Config memory c = _config();
        c.minDeposit = 1;
        VestroiaVault tiny = new VestroiaVault(c);
        uint256 zeroOutput;
        uint256 traded;
        for (uint256 units = 2; units < 14; ++units) {
            for (uint256 drop = 50; drop <= 1500; drop += 50) {
                (bool wasZero, bool didTrade) = _tinyCase(tiny, units, drop);
                if (wasZero) ++zeroOutput;
                if (didTrade) ++traded;
            }
        }
        emit log_named_uint("cases that quoted zero and were deferred", zeroOutput);
        emit log_named_uint("cases that traded", traded);
        // A due sale is at least one unit of excess, which is at least one unit of proceeds at the
        // 0.02 price, so with this pool the zero-output deferral is not reached (see the log); the
        // assertion is that the whole grid runs without a revert and every deferral leaves the
        // position untouched (checked in _tinyCase).
        assertLe(zeroOutput + traded, 360);
    }

    function _tinyCase(VestroiaVault tiny, uint256 units, uint256 drop) internal returns (bool wasZero, bool didTrade) {
        uint256 snap = vm.snapshotState();
        safe.mint(alice, units);
        vm.startPrank(alice);
        safe.approve(address(tiny), type(uint256).max);
        tiny.open(units, 9000, 4e18);
        vm.stopPrank();
        _setPrice(_shifted(_spot(), -drop.toInt256()));

        vm.recordLogs();
        uint256 safeBefore = tiny.positionOf(alice).safeBalance;
        vm.prank(keeper);
        didTrade = tiny.rebalance(alice); // must never revert
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IVestroiaVault.RebalanceDeferred.selector) {
                wasZero = abi.decode(logs[i].data, (uint8)) == uint8(IVestroiaVault.DeferReason.ZeroOutput);
            }
        }
        if (wasZero) {
            assertFalse(didTrade);
            assertEq(tiny.positionOf(alice).safeBalance, safeBefore, "a deferred trade must not move the position");
        }
        vm.revertToState(snap);
    }

    function test_Dust_WithdrawOfATinyRiskShareIsHandedOverInKind() public {
        IVestroiaVault.Config memory c = _config();
        c.minDeposit = 1;
        VestroiaVault tiny = new VestroiaVault(c);
        safe.mint(alice, 1000);
        vm.startPrank(alice);
        safe.approve(address(tiny), type(uint256).max);
        tiny.open(1000, 9000, 4e18); // buys about 400 units of risk, about 2e19 wei
        uint256 riskBalance = tiny.positionOf(alice).riskBalance;
        assertGt(riskBalance, 0);
        tiny.withdraw(1, 0); // 1 bp of the risk is about 2e15 wei, worth 4e-5 units: quotes zero
        vm.stopPrank();
        // The tiny risk share cannot be sold for anything, so it arrives as the risk asset.
        assertEq(risk.balanceOf(alice), riskBalance / 10_000);
    }

    // -------------------------------------------------------------- rounding

    /// @dev Withdrawing 1 bp a hundred times pays no more than withdrawing the same total once,
    ///      because every share is floored in the position's favour.
    function test_Rounding_ManySmallWithdrawalsPayNoMoreThanOne() public {
        _open(alice, 1000 * USD);
        _open(bob, 1000 * USD);
        uint256 snap = vm.snapshotState();

        // In kind, so no market is involved: compare the assets leaving the position.
        uint256 safeLoop;
        uint256 riskLoop;
        for (uint256 i; i < 100; ++i) {
            vm.prank(alice);
            (uint256 s, uint256 r) = vault.withdrawInKind(1);
            safeLoop += s;
            riskLoop += r;
        }
        vm.revertToState(snap);
        vm.prank(alice);
        (uint256 safeOnce, uint256 riskOnce) = vault.withdrawInKind(100);
        // The loop takes 1 bp of the shrinking remainder, so it pays strictly less than 100 bp.
        assertLe(safeLoop, safeOnce);
        assertLe(riskLoop, riskOnce);
    }

    function test_Rounding_PartialWithdrawalNeverLowersTheRemainingFloorBelowItsShare() public {
        _open(alice, 1003 * USD + 7);
        for (uint256 share = 1; share < 10_000; share += 997) {
            uint256 snap = vm.snapshotState();
            uint256 floorBefore = vault.positionOf(alice).floor;
            vm.prank(alice);
            vault.withdrawInKind(share.toUint16());
            uint256 floorAfter = vault.positionOf(alice).floor;
            // Exact remaining floor is floorBefore * (10000 - share) / 10000; the vault rounds the
            // removed part down, so the remainder is at most one unit above it.
            uint256 exactFloor = floorBefore * (10_000 - share) / 10_000;
            assertGe(floorAfter, exactFloor);
            assertLe(floorAfter, exactFloor + 1);
            vm.revertToState(snap);
        }
    }

    function test_LockGains_ThenImmediateWithdrawalPaysTheTwapValueLessCosts() public {
        _open(alice, 1000 * USD);
        _setPrice(_shifted(_spot(), 1000));
        uint256 value = _value(alice);
        vm.prank(alice);
        vault.lockGains();
        uint256 valueAfterLock = _value(alice);
        vm.prank(alice);
        uint256 out = vault.withdraw(10_000, 0);
        emit log_named_decimal_uint("value before lockGains", value, 6);
        emit log_named_decimal_uint("value after lockGains", valueAfterLock, 6);
        emit log_named_decimal_uint("paid out", out, 6);
        // Costs: fee and impact on the de-risking sale and on the final sale; both are far below 1%
        // of a 1000 USD position in a 1M pool.
        assertGe(out, value * 99 / 100);
        assertLe(out, value);
    }

    function test_OpenCloseReopenInOneBlock_IsAPureCostToTheCaller() public {
        _fund(alice, 1000 * USD);
        uint256 start = safe.balanceOf(alice);
        for (uint256 i; i < 5; ++i) {
            vm.startPrank(alice);
            vault.open(safe.balanceOf(alice), FLOOR_90, MULT_4X);
            vault.withdraw(10_000, 0);
            vm.stopPrank();
            assertEq(vault.accountCount(), 0);
            assertEq(vault.totalSafe(), 0);
            assertEq(vault.totalRisk(), 0);
        }
        uint256 end = safe.balanceOf(alice);
        emit log_named_decimal_uint("cost of five open/close cycles, USD", start - end, 6);
        assertLt(end, start, "a loop must not extract value");
        // Each cycle buys and sells 400 USD at 30 bps each way plus impact (about 0.1%), under 3 USD.
        assertLt(start - end, 15 * USD);
    }
}
