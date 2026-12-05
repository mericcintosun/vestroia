// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Vm } from "forge-std/Vm.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { PoolFixture } from "../utils/PoolFixture.sol";
import { VaultEvents } from "./VaultEvents.sol";

/// @notice The vault against the real constant-product pool and real test tokens.
/// @dev Reference position: 100 USD, 90% floor, 4x, opened at the fixture price. Defaults from the
///      fixture: 10-block TWAP window, 500 bps band (relative to the target), 200 bps execution bound,
///      30 bps pool fee, 1,000,000 USD of pool depth.
contract VaultPoolTest is PoolFixture {
    // ------------------------------------------------------------- helpers

    /// @dev Alice opens, then the price falls 8% and a full window passes: her sale is due and the
    ///      valuation price equals the spot price.
    function _aliceDueToSell() internal {
        _open(alice, 100 * USD);
        _setPrice(_shifted(P0, -800));
        assertTrue(vault.needsRebalance(alice), "setup: sale not due");
        assertEq(_twap(), _spot(), "setup: twap != spot");
    }

    function _assertSameStatus(IVestroiaVault.Status memory a, IVestroiaVault.Status memory b) internal pure {
        assertEq(a.priceWad, b.priceWad, "status.priceWad");
        assertEq(a.value, b.value, "status.value");
        assertEq(a.floor, b.floor, "status.floor");
        assertEq(a.cushion, b.cushion, "status.cushion");
        assertEq(a.exposure, b.exposure, "status.exposure");
        assertEq(a.targetExposure, b.targetExposure, "status.targetExposure");
        assertEq(uint8(a.action), uint8(b.action), "status.action");
        assertEq(a.amountIn, b.amountIn, "status.amountIn");
        assertEq(a.floorBreached, b.floorBreached, "status.floorBreached");
    }

    /// @dev Rebalance `account` as the keeper and return the single trade it made.
    function _rebalanceAndRead(address account) internal returns (VaultEvents.Trade memory trade, bool executed) {
        vm.recordLogs();
        vm.prank(keeper);
        executed = vault.rebalance(account);
        VaultEvents.Trade[] memory trades = VaultEvents.trades(vm.getRecordedLogs());
        if (executed) {
            assertEq(trades.length, 1, "one trade per rebalance");
            trade = trades[0];
        } else {
            assertEq(trades.length, 0, "no trade when not executed");
        }
    }

    /// @dev How far below the TWAP value of the input the executed sale filled, in basis points.
    function _sellShortfallBps(VaultEvents.Trade memory trade) internal pure returns (uint256) {
        uint256 atTwap = CppiMath.toSafe(trade.amountIn, trade.priceWad, PRICE_SCALE);
        return (atTwap - trade.amountOut) * BPS / atTwap;
    }

    // ------------------------------------------------ same-block spot moves

    /// @notice Lesson: the decision is made at the TWAP, so a spot move inside the block (here a
    ///         rally of 30%) changes nothing the vault reads: the status, the trade size, and the
    ///         price the decision is made at are identical with and without the move.
    function test_SameBlockSpotRally_DoesNotChangeStatusOrDecision() public {
        _aliceDueToSell();
        IVestroiaVault.Status memory before_ = vault.statusOf(alice);
        uint256 snap = vm.snapshotState();

        (VaultEvents.Trade memory plain,) = _rebalanceAndRead(alice);

        vm.revertToState(snap);
        _moveSpotTo(_shifted(_spot(), 3000));
        _assertSameStatus(vault.statusOf(alice), before_);
        assertTrue(vault.needsRebalance(alice), "a better spot price keeps the sale executable");
        (VaultEvents.Trade memory moved, bool executed) = _rebalanceAndRead(alice);

        assertTrue(executed);
        assertEq(uint8(moved.action), uint8(plain.action));
        assertEq(moved.amountIn, plain.amountIn, "same amount sold");
        assertEq(moved.priceWad, plain.priceWad, "same decision price");
        // Selling into a pool whose price was pushed UP can only fill better.
        assertGt(moved.amountOut, plain.amountOut);
    }

    /// @notice Lesson: a displacement INSIDE the execution bound is not rejected, so a same-block
    ///         manipulator can make the vault fill up to `maxDeviationBps` worse than the TWAP. The
    ///         decision (what and how much to sell) never changes, only the fill price does, and the
    ///         fill is never worse than the bound.
    function test_SameBlockSpotDipInsideTheBound_ChangesOnlyTheFillWithinTheBound() public {
        _aliceDueToSell();
        IVestroiaVault.Status memory before_ = vault.statusOf(alice);
        uint256 snap = vm.snapshotState();

        (VaultEvents.Trade memory plain,) = _rebalanceAndRead(alice);

        vm.revertToState(snap);
        // A 1% dip: shortfall = fee (0.30%) + dip (1%) + impact (<0.01%) < the 2% bound, so the
        // sale still executes.
        _moveSpotTo(_shifted(_spot(), -100));
        _assertSameStatus(vault.statusOf(alice), before_);
        assertTrue(vault.needsRebalance(alice));
        (VaultEvents.Trade memory moved, bool executed) = _rebalanceAndRead(alice);

        assertTrue(executed);
        assertEq(moved.amountIn, plain.amountIn, "same amount sold");
        assertEq(moved.priceWad, plain.priceWad, "same decision price");
        assertLt(moved.amountOut, plain.amountOut, "the manipulated fill is worse");
        assertLe(_sellShortfallBps(moved), MAX_DEVIATION_BPS, "never worse than the bound");
        // Cost of the manipulation to the position, for the record.
        emit log_named_decimal_uint(
            "position loss from a 1% same-block dip (USD)", plain.amountOut - moved.amountOut, 6
        );
    }

    /// @notice Lesson: a move and its reversal inside one block leave the valuation untouched and the
    ///         trade identical in size; the reversal even leaves the pool a little deeper (it paid
    ///         the pool fee twice), so the fill is not worse than without the round trip.
    function test_SameBlockMoveAndReversal_LeavesTheOutcomeUnchanged() public {
        _aliceDueToSell();
        IVestroiaVault.Status memory before_ = vault.statusOf(alice);
        uint256 spotBefore = _spot();
        uint256 snap = vm.snapshotState();

        (VaultEvents.Trade memory plain,) = _rebalanceAndRead(alice);

        vm.revertToState(snap);
        _moveSpotTo(_shifted(spotBefore, -1500));
        _moveSpotTo(spotBefore);
        assertGe(_spot(), spotBefore, "reversal returns to the original price or just above it");
        _assertSameStatus(vault.statusOf(alice), before_);
        assertTrue(vault.needsRebalance(alice));
        (VaultEvents.Trade memory roundTrip, bool executed) = _rebalanceAndRead(alice);

        assertTrue(executed);
        assertEq(roundTrip.amountIn, plain.amountIn);
        assertEq(roundTrip.priceWad, plain.priceWad);
        // Same price (or a hair higher: the reversal stops at the smallest input that reaches the
        // target) and reserves that only grew (k never decreases): a sale cannot fill worse, because
        // the output rises with both the price and the depth.
        assertGe(roundTrip.amountOut, plain.amountOut);
    }

    /// @notice Lesson: moving the spot price and rebalancing in the same block cannot make the vault
    ///         sell at a TWAP of the attacker's choosing. A displacement beyond the bound only makes
    ///         `needsRebalance` false (the status itself is unchanged) and `rebalance` defer.
    function test_SameBlockSpotCrashBeyondTheBound_OnlyDefersNeverChangesTheStatus() public {
        _aliceDueToSell();
        IVestroiaVault.Status memory before_ = vault.statusOf(alice);
        IVestroiaVault.Position memory position = vault.positionOf(alice);

        _moveSpotTo(_shifted(_spot(), -3000));

        _assertSameStatus(vault.statusOf(alice), before_);
        assertEq(uint8(vault.statusOf(alice).action), uint8(IVestroiaVault.Action.SellRisk), "decision unchanged");
        assertFalse(vault.needsRebalance(alice), "but the keeper is told not to pay for a deferral");

        vm.recordLogs();
        vm.prank(keeper);
        assertFalse(vault.rebalance(alice));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(VaultEvents.trades(logs).length, 0);
        assertEq(uint8(VaultEvents.deferReason(logs)), uint8(IVestroiaVault.DeferReason.ExecutionBelowTwapBound));

        IVestroiaVault.Position memory after_ = vault.positionOf(alice);
        assertEq(after_.safeBalance, position.safeBalance);
        assertEq(after_.riskBalance, position.riskBalance);
        assertEq(after_.lastRebalanceBlock, position.lastRebalanceBlock);
    }

    // -------------------------------------------------------------- deferral

    /// @notice Lesson: when the TWAP has followed a fall but the spot is displaced beyond the bound,
    ///         the vault waits instead of selling into a bad price; the moment the spot is back
    ///         inside the bound the same trade executes.
    function test_Deferral_WaitsWhileSpotIsDisplacedThenExecutesOnceItIsBack() public {
        _aliceDueToSell();
        uint256 twapNow = _twap();
        IVestroiaVault.Position memory position = vault.positionOf(alice);

        // Bound: a sale is accepted only if quote >= 98% of its TWAP value. A 5% dip plus the
        // 0.30% fee fills at about 94.7%, well below 98%.
        _moveSpotTo(_shifted(twapNow, -500));
        assertEq(_twap(), twapNow, "the TWAP cannot follow a same-block move");
        assertFalse(vault.needsRebalance(alice));

        vm.expectEmit(true, false, false, true, address(vault));
        emit IVestroiaVault.RebalanceDeferred(alice, IVestroiaVault.DeferReason.ExecutionBelowTwapBound);
        vm.prank(keeper);
        assertFalse(vault.rebalance(alice));
        assertEq(vault.positionOf(alice).riskBalance, position.riskBalance, "nothing was sold");

        // The arbitrageur restores the price: the fill is inside the bound again (fee 0.30% < 2%).
        _moveSpotTo(twapNow);
        assertTrue(vault.needsRebalance(alice));
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));
        assertLt(vault.positionOf(alice).riskBalance, position.riskBalance, "now it sold");
        assertFalse(vault.needsRebalance(alice));
    }

    // ------------------------------------------------- deposit and withdraw

    /// @notice Lesson: a deposit raises the floor by `amount * floorBps` and rebalances in the same
    ///         transaction, so new money is put to work (and protected) immediately.
    function test_Deposit_RebalancesInTheSameTransaction() public {
        _open(alice, 100 * USD);
        _fund(alice, 100 * USD);

        vm.recordLogs();
        vm.prank(alice);
        vault.deposit(100 * USD);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(VaultEvents.count(logs, IVestroiaVault.Deposited.selector), 1);
        VaultEvents.Trade[] memory trades = VaultEvents.trades(logs);
        assertEq(trades.length, 1, "the deposit bought risk in the same transaction");
        assertEq(uint8(trades[0].action), uint8(IVestroiaVault.Action.BuyRisk));

        IVestroiaVault.Position memory position = vault.positionOf(alice);
        assertEq(position.floor, 180 * USD, "floor rose by 90% of the deposit");
        assertEq(position.principal, 200 * USD);
        assertEq(position.lastRebalanceBlock, block.number);
        IVestroiaVault.Status memory status = vault.statusOf(alice);
        assertEq(uint8(status.action), uint8(IVestroiaVault.Action.None), "back inside the band");
        // Exposure is at most one band above the target (the 0.3% fee on the purchase can leave it a
        // little over).
        assertLt(status.exposure * BPS, (BPS + BAND_BPS) * status.targetExposure);
    }

    /// @notice Lesson: an exit is never blocked by the execution bound (only by the owner's own
    ///         `minSafeOut`): with the spot displaced 30% the keeper's sale defers, but the owner
    ///         can still leave, at whatever the market pays.
    function test_Withdraw_IsNotBlockedByTheBoundAndEnforcesMinSafeOut() public {
        _aliceDueToSell();
        _moveSpotTo(_shifted(_spot(), -3000));
        assertFalse(vault.needsRebalance(alice), "the keeper path is blocked");

        IVestroiaVault.Position memory p = vault.positionOf(alice);
        uint256 quote = pool.quoteExactIn(address(risk), p.riskBalance);
        uint256 expected = p.safeBalance + quote;
        uint256 riskAtTwap = CppiMath.toSafe(p.riskBalance, _twap(), PRICE_SCALE);
        assertLt(quote * BPS, riskAtTwap * (BPS - MAX_DEVIATION_BPS), "the exit fills outside the keeper's bound");

        vm.expectRevert(abi.encodeWithSelector(IVestroiaVault.SlippageExceeded.selector, expected, expected + 1));
        vm.prank(alice);
        vault.withdraw(10_000, expected + 1);
        assertEq(vault.accountCount(), 1, "a failed exit leaves the position in place");

        vm.prank(alice);
        uint256 out = vault.withdraw(10_000, expected);
        assertEq(out, expected);
        assertEq(safe.balanceOf(alice), expected);
        assertEq(vault.accountCount(), 0);
        assertEq(vault.totalSafe(), 0);
        assertEq(vault.totalRisk(), 0);
    }

    /// @notice A partial withdrawal takes its share of the floor, the principal and both balances.
    function test_Withdraw_PartialSellsItsShareAndLowersTheFloor() public {
        _open(alice, 100 * USD);
        IVestroiaVault.Position memory before_ = vault.positionOf(alice);

        vm.prank(alice);
        uint256 out = vault.withdraw(5000, 0);

        IVestroiaVault.Position memory after_ = vault.positionOf(alice);
        assertEq(after_.floor, before_.floor - before_.floor * 5000 / BPS);
        assertEq(after_.principal, before_.principal - before_.principal * 5000 / BPS);
        assertEq(after_.safeBalance, before_.safeBalance - before_.safeBalance * 5000 / BPS);
        assertEq(after_.riskBalance, before_.riskBalance - before_.riskBalance * 5000 / BPS);
        assertEq(after_.multiplierWad, before_.multiplierWad);
        assertEq(after_.floorBps, before_.floorBps);
        assertEq(safe.balanceOf(alice), out);
        assertGt(out, 49 * USD, "half the position, minus the fee on the risk half");
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk());
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe());
    }

    /// @notice Lesson: `withdrawInKind` never touches the market, so it still works when the pool is
    ///         broken. Here the pool's code is replaced by a contract that always reverts.
    function test_WithdrawInKind_WorksWhenThePoolIsUnusable() public {
        _open(alice, 100 * USD);
        IVestroiaVault.Position memory p = vault.positionOf(alice);

        vm.etch(address(pool), hex"60006000fd"); // PUSH1 0 PUSH1 0 REVERT
        vm.expectRevert();
        vault.statusOf(alice);
        vm.expectRevert();
        vm.prank(keeper);
        vault.rebalance(alice);
        vm.expectRevert();
        vm.prank(alice);
        vault.withdraw(10_000, 0);

        vm.prank(alice);
        (uint256 safeOut, uint256 riskOut) = vault.withdrawInKind(5000);
        assertEq(safeOut, p.safeBalance * 5000 / BPS);
        assertEq(riskOut, p.riskBalance * 5000 / BPS);

        vm.prank(alice);
        (uint256 safeRest, uint256 riskRest) = vault.withdrawInKind(10_000);
        assertEq(safeOut + safeRest, p.safeBalance);
        assertEq(riskOut + riskRest, p.riskBalance);
        assertEq(safe.balanceOf(alice), p.safeBalance);
        assertEq(risk.balanceOf(alice), p.riskBalance);
        assertEq(vault.accountCount(), 0);
    }

    // ------------------------------------------------------- rebalanceMany

    /// @dev Builds the mixed batch used by the batch and paging tests: five accounts whose sale is
    ///      due, a whale whose purchase is so big for the pool that not even its smallest part
    ///      (1/64) fills inside the bound, and three accounts opened after the fall that are already
    ///      inside their band.
    function _mixedBook() internal returns (address[5] memory due, address whale, address[3] memory fresh) {
        for (uint256 i; i < 5; ++i) {
            due[i] = makeAddr(string.concat("due", vm.toString(i)));
            // Multipliers 2x..6x, amounts 100..300 USD.
            _open(due[i], (100 + 50 * i) * USD, FLOOR_90, uint64((2 + i) * 1e18));
        }
        // 1,600,000 USD of purchase against 1,000,000 USD of pool. Its smallest part, 1/64 or
        // 25,000 USD, still costs about 2.7% (0.3% fee, 2.4% impact), over the 2% bound, so the
        // whole purchase is deferred. (A 40,000 USD purchase would now be filled in part.)
        whale = makeAddr("whale");
        _open(whale, 4_000_000 * USD);
        assertEq(vault.positionOf(whale).riskBalance, 0, "the whale's opening purchase was deferred");

        _setPrice(_shifted(P0, -800));
        for (uint256 i; i < 3; ++i) {
            fresh[i] = makeAddr(string.concat("fresh", vm.toString(i)));
            _open(fresh[i], 100 * USD);
        }
    }

    /// @notice Lesson: a batch executes the due positions and silently skips everything else (not
    ///         due, deferred, unknown, repeated), so no single position can block the keeper.
    function test_RebalanceMany_ExecutesTheDueSkipsTheRestAndNeverReverts() public {
        (address[5] memory due, address whale, address[3] memory fresh) = _mixedBook();

        address[] memory pending = vault.accountsPending(0, 100);
        assertEq(pending.length, 5, "only the five due sales are pending");
        for (uint256 i; i < 5; ++i) {
            assertEq(pending[i], due[i]);
        }
        assertTrue(vault.needsRebalance(due[3]));
        assertFalse(vault.needsRebalance(whale), "deferred, so the keeper is not told to pay for it");
        assertFalse(vault.needsRebalance(fresh[1]));
        // Note: the whale's purchase is wanted (target exposure above zero) but not executable.
        assertEq(uint8(vault.statusOf(whale).action), uint8(IVestroiaVault.Action.BuyRisk));

        address ghost = makeAddr("ghost"); // never opened
        address[] memory batch = new address[](11);
        batch[0] = due[0];
        batch[1] = due[1];
        batch[2] = whale;
        batch[3] = fresh[0];
        batch[4] = ghost;
        batch[5] = due[2];
        batch[6] = due[3];
        batch[7] = fresh[1];
        batch[8] = due[1]; // repeated: already inside its band by now
        batch[9] = due[4];
        batch[10] = fresh[2];

        IVestroiaVault.Position memory whaleBefore = vault.positionOf(whale);
        IVestroiaVault.Position[] memory freshBefore = new IVestroiaVault.Position[](3);
        for (uint256 i; i < 3; ++i) {
            freshBefore[i] = vault.positionOf(fresh[i]);
        }

        vm.recordLogs();
        vm.prank(keeper);
        uint256 executed = vault.rebalanceMany(batch);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(executed, 5);
        assertEq(VaultEvents.trades(logs).length, 5);
        assertEq(VaultEvents.count(logs, IVestroiaVault.RebalanceDeferred.selector), 1, "the whale, once");
        assertEq(uint8(VaultEvents.deferReason(logs)), uint8(IVestroiaVault.DeferReason.ExecutionBelowTwapBound));
        for (uint256 i; i < 5; ++i) {
            assertEq(vault.positionOf(due[i]).lastRebalanceBlock, block.number);
            assertFalse(vault.needsRebalance(due[i]));
        }
        assertEq(vault.positionOf(whale).safeBalance, whaleBefore.safeBalance);
        assertEq(vault.positionOf(whale).riskBalance, whaleBefore.riskBalance);
        for (uint256 i; i < 3; ++i) {
            assertEq(vault.positionOf(fresh[i]).safeBalance, freshBefore[i].safeBalance);
            assertEq(vault.positionOf(fresh[i]).riskBalance, freshBefore[i].riskBalance);
        }
        assertEq(vault.accountsPending(0, 100).length, 0);
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk());
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe());
    }

    /// @notice Lesson: a batch where nothing is due is a cheap no-op, not an error.
    function test_RebalanceMany_WithNothingDueReturnsZero() public {
        _open(alice, 100 * USD);
        address[] memory batch = new address[](2);
        batch[0] = alice;
        batch[1] = bob; // no position
        vm.prank(keeper);
        assertEq(vault.rebalanceMany(batch), 0);
        assertEq(vault.rebalanceMany(new address[](0)), 0);
    }

    /// @notice Lesson: `accountsPending` can be paged by index range; the union of the pages equals
    ///         the full answer, and a page outside the set is empty.
    function test_AccountsPending_PagesCoverTheWholeSetWithoutGapsOrRepeats() public {
        (address[5] memory due,, address[3] memory fresh) = _mixedBook();
        // Order in the set is insertion order: due0..due4, whale, fresh0..fresh2 (9 accounts).
        assertEq(vault.accountCount(), 9);
        assertEq(vault.accountAt(0), due[0]);
        assertEq(vault.accountAt(8), fresh[2]);

        address[] memory page0 = vault.accountsPending(0, 3);
        address[] memory page1 = vault.accountsPending(3, 3);
        address[] memory page2 = vault.accountsPending(6, 3);
        assertEq(page0.length, 3);
        assertEq(page1.length, 2);
        assertEq(page2.length, 0);
        assertEq(page0[0], due[0]);
        assertEq(page0[2], due[2]);
        assertEq(page1[0], due[3]);
        assertEq(page1[1], due[4]);

        // A page larger than the set is clamped; a start past the end and a zero count are empty.
        assertEq(vault.accountsPending(0, 1000).length, 5);
        assertEq(vault.accountsPending(2, 1000).length, 3);
        assertEq(vault.accountsPending(9, 5).length, 0);
        assertEq(vault.accountsPending(1000, 5).length, 0);
        assertEq(vault.accountsPending(0, 0).length, 0);
        // Overflow-sized count must not revert the view.
        assertEq(vault.accountsPending(1, type(uint256).max - 1).length, 4);
    }

    // ------------------------------------------------------- independence

    /// @notice Lesson: positions are never pooled. One account's rebalance moves the pool price by a
    ///         sliver (the pool is the only thing they share) and never touches another account's
    ///         balances; the other account's own decision, at the same TWAP, is unchanged.
    function test_TwoAccounts_OneRebalanceNeverTouchesTheOther() public {
        _open(alice, 100 * USD);
        _open(bob, 100 * USD);
        _setPrice(_shifted(P0, -800));

        IVestroiaVault.Position memory bobBefore = vault.positionOf(bob);
        IVestroiaVault.Status memory bobStatusBefore = vault.statusOf(bob);
        IVestroiaVault.Position memory aliceBefore = vault.positionOf(alice);
        uint256 spotBefore = _spot();
        uint256 twapBefore = _twap();

        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        // Alice traded.
        assertLt(vault.positionOf(alice).riskBalance, aliceBefore.riskBalance);
        // Bob's position is bit-for-bit unchanged, field by field.
        IVestroiaVault.Position memory bobAfter = vault.positionOf(bob);
        assertEq(bobAfter.safeBalance, bobBefore.safeBalance);
        assertEq(bobAfter.riskBalance, bobBefore.riskBalance);
        assertEq(bobAfter.floor, bobBefore.floor);
        assertEq(bobAfter.principal, bobBefore.principal);
        assertEq(bobAfter.multiplierWad, bobBefore.multiplierWad);
        assertEq(bobAfter.floorBps, bobBefore.floorBps);
        assertEq(bobAfter.lastRebalanceBlock, bobBefore.lastRebalanceBlock);

        // The shared pool moved a little: the sale pushes the spot price down, by about twice the
        // sold amount over the risk reserve, far below 1 bp.
        uint256 spotAfter = _spot();
        emit log_named_decimal_uint(
            "pool price move caused by one rebalance (bps)", (spotBefore - spotAfter) * BPS * 1e18 / spotBefore, 18
        );
        assertLt(spotAfter, spotBefore);
        assertLt((spotBefore - spotAfter) * BPS, spotBefore, "less than 1 bp");
        assertEq(_twap(), twapBefore, "the TWAP cannot move inside the block");
        _assertSameStatus(vault.statusOf(bob), bobStatusBefore);
        assertTrue(vault.needsRebalance(bob), "bob is still due, by the same amount");

        // Bob's own rebalance then runs on his own balances and the same TWAP.
        vm.prank(keeper);
        assertTrue(vault.rebalance(bob));
        assertEq(uint8(vault.statusOf(bob).action), uint8(IVestroiaVault.Action.None));
        assertLt(vault.positionOf(bob).riskBalance, bobBefore.riskBalance);
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk());
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe());
    }

    // ------------------------------------------------------ TWAP idle period

    /// @notice Lesson: the pool only writes an observation when someone trades. After a long idle
    ///         period the TWAP anchors on the last observation, which is far back, so one move in an
    ///         idle pool barely changes the valuation for `twapWindow - 1` blocks and then jumps to
    ///         the new price in a single block. Exact for this setup: with the last observation at
    ///         block N and the move at N + I, the TWAP at move-block + j (0 <= j < window) is
    ///         (I * oldPrice + j * newPrice) / (I + j), and at j = window it is the new price.
    function test_IdleTwap_AfterALongIdlePeriodTheValuationLagsAFullWindow() public {
        uint256 idle = 200;
        _open(alice, 100 * USD); // last observation: this block
        _advance(idle);
        uint256 oldPrice = _spot();
        assertEq(_twap(), oldPrice);

        _moveSpotTo(_shifted(oldPrice, -2000));
        uint256 newPrice = _spot();

        for (uint256 j; j < TWAP_WINDOW; ++j) {
            if (j != 0) _advance(1);
            uint256 expected = (idle * oldPrice + j * newPrice) / (idle + j);
            assertEq(_twap(), expected, "TWAP before the anchor moves");
            assertFalse(vault.needsRebalance(alice), "the vault has not seen the fall yet");
            assertEq(uint8(vault.statusOf(alice).action), uint8(IVestroiaVault.Action.None));
        }
        // After 9 blocks the TWAP has moved less than the 1% a 20% fall times j/(idle + j) allows.
        assertGt(_twap() * 100, oldPrice * 98, "valuation still within 2% of the old price after 9 blocks");

        _advance(1); // j == window: the anchor is now the observation written by the move
        assertEq(_twap(), newPrice, "the whole fall appears in one block");
        assertTrue(vault.needsRebalance(alice));
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));
    }
}
