// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Vm } from "forge-std/Vm.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { PoolFixture } from "../utils/PoolFixture.sol";
import { VaultEvents } from "./VaultEvents.sol";

/// @notice Partial fills against the real pool: a due trade larger than the pool takes inside the
///         TWAP bound is filled in part (the plan halved up to six times) instead of being deferred
///         in full, while a spot price pushed away from the TWAP still defers it.
contract VaultPoolPartialFillTest is PoolFixture {
    uint256 private constant MAX_HALVINGS = 6;

    /// @dev The smallest k <= 6 for which `amountIn >> k` meets the TWAP bound, worked out from the
    ///      pool's own quote; `found` is false when none does.
    function _smallestHalving(bool selling, uint256 amountIn)
        internal
        view
        returns (bool found, uint256 k, uint256 part, uint256 minOut)
    {
        uint256 twap = _twap();
        for (k = 0; k <= MAX_HALVINGS; ++k) {
            part = amountIn >> k;
            if (part == 0) break;
            uint256 quote = pool.quoteExactIn(selling ? address(risk) : address(safe), part);
            uint256 atTwap =
                selling ? CppiMath.toSafe(part, twap, PRICE_SCALE) : CppiMath.toRisk(part, twap, PRICE_SCALE);
            minOut = atTwap * (BPS - MAX_DEVIATION_BPS) / BPS;
            if (quote != 0 && quote >= minOut) return (true, k, part, minOut);
        }
        return (false, 0, 0, 0);
    }

    /// @dev Alice at 90% and 4x with about 130,000 USD of exposure in a 1,000,000 USD pool, built
    ///      up in fifteen 20,000 USD steps, then a 13% fall: her due sale is too large for the pool
    ///      to take whole inside the 2% bound.
    function _oversizedSale() internal returns (IVestroiaVault.Status memory s) {
        _open(alice, 20_000 * USD);
        for (uint256 i; i < 14; ++i) {
            _advance(TWAP_WINDOW); // let the TWAP catch up with the previous purchase
            _fund(alice, 20_000 * USD);
            vm.prank(alice);
            vault.deposit(20_000 * USD);
        }
        _advance(TWAP_WINDOW);
        _setPrice(_shifted(_spot(), -1300));
        s = vault.statusOf(alice);
        assertEq(uint8(s.action), uint8(IVestroiaVault.Action.SellRisk), "setup: a sale is due");
    }

    /// @notice An oversized sale is filled in part: exactly `plan >> k` for the smallest k whose
    ///         quote meets its bound. The position stays due while it is outside its band, and
    ///         keeper calls over the following blocks keep reducing its exposure.
    function test_OversizedSale_IsFilledInPartAndFinishedOverTheNextCalls() public {
        IVestroiaVault.Status memory s = _oversizedSale();
        (bool found, uint256 k, uint256 part, uint256 minOut) = _smallestHalving(true, s.amountIn);
        assertTrue(found, "some part fits");
        assertGt(k, 0, "setup: the whole sale does not fit");
        assertEq(part, s.amountIn >> k);
        assertTrue(vault.needsRebalance(alice), "a partial fill is executable");

        uint256 riskBefore = vault.positionOf(alice).riskBalance;
        vm.recordLogs();
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice), "executed");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        VaultEvents.Trade[] memory trades = VaultEvents.trades(logs);
        assertEq(trades.length, 1);
        assertEq(trades[0].amountIn, part, "filled plan >> k");
        assertGe(trades[0].amountOut, minOut, "output at least the bound for that part");
        assertEq(riskBefore - vault.positionOf(alice).riskBalance, part, "risk balance fell by the part");

        // Still outside its band, so still due. Whether a further part fills in the same block
        // depends on how far the sale just made pushed the spot under the TWAP: the vault's answer
        // matches the pool's quotes.
        IVestroiaVault.Status memory after1 = vault.statusOf(alice);
        assertEq(uint8(after1.action), uint8(IVestroiaVault.Action.SellRisk), "still outside its band");
        (bool again,,,) = _smallestHalving(true, after1.amountIn);
        assertEq(vault.needsRebalance(alice), again, "executable now exactly when a part meets the bound");
        emit log_named_uint("first fill: halvings", k);
        emit log_named_string("another part executable in the same block", again ? "yes" : "no");

        // Keeper calls over the following blocks: each executed call sells more of the risk asset.
        uint256 calls;
        for (uint256 i; i < 40; ++i) {
            _advance(TWAP_WINDOW);
            if (!vault.needsRebalance(alice)) break;
            IVestroiaVault.Status memory st = vault.statusOf(alice);
            (, uint256 kNow,,) = _smallestHalving(true, st.amountIn);
            emit log_named_uint("  next call: halvings", kNow);
            uint256 riskNow = vault.positionOf(alice).riskBalance;
            uint256 exposureNow = _exposure(alice);
            vm.prank(keeper);
            assertTrue(vault.rebalance(alice));
            assertLt(vault.positionOf(alice).riskBalance, riskNow, "risk balance reduced");
            assertLt(_exposure(alice), exposureNow, "exposure reduced");
            ++calls;
        }
        assertGt(calls, 0, "the keeper went on selling");
        IVestroiaVault.Status memory end = vault.statusOf(alice);
        emit log_named_uint("keeper calls after the first partial fill", calls);
        emit log_named_decimal_uint("value at the end (USD)", end.value, 6);
        emit log_named_decimal_uint("floor (USD)", end.floor, 6);
        emit log_named_decimal_uint("exposure at the end (USD)", end.exposure, 6);
        // Measured, not derived from a bound: the first part was the plan halved twice, the rest
        // followed in ten calls a TWAP window apart (halvings 2, 2, 2, 2, 2, 1, 1, 1, 0, 0), each
        // part pushing the pool price down by its own impact before the next. The position ended
        // inside its band, valued at about 278,845 USD against its 270,000 USD floor, with about
        // 36,438 USD of exposure. (Before partial fills the whole sale was deferred at every call
        // and two further 13% falls took the value under the floor.)
        assertEq(uint8(end.action), uint8(IVestroiaVault.Action.None), "measured: inside its band at the end");
        assertGe(end.value, end.floor, "measured: value above the floor at the end");
    }

    /// @notice When the spot price itself is pushed more than the bound away from the TWAP, no part
    ///         of the trade fills: every halving gets the same bad price, so the trade is deferred
    ///         and the manipulation protection is unchanged.
    function test_SpotPushedBeyondTheBound_NoPartIsFilled() public {
        _open(alice, 100 * USD);
        _setPrice(_shifted(P0, -800));
        IVestroiaVault.Status memory s = vault.statusOf(alice);
        assertEq(uint8(s.action), uint8(IVestroiaVault.Action.SellRisk), "setup: a sale is due");
        assertTrue(vault.needsRebalance(alice), "setup: executable at the TWAP");

        // Push the spot 5% under the TWAP in the same block: the TWAP does not move.
        uint256 twap = _twap();
        _moveSpotTo(_shifted(_spot(), -500));
        assertEq(_twap(), twap, "TWAP unchanged in the block");
        (bool found,,,) = _smallestHalving(true, s.amountIn);
        assertFalse(found, "no part meets the bound");

        assertFalse(vault.needsRebalance(alice), "not executable");
        IVestroiaVault.Position memory before = vault.positionOf(alice);
        vm.expectEmit(address(vault));
        emit IVestroiaVault.RebalanceDeferred(alice, IVestroiaVault.DeferReason.ExecutionBelowTwapBound);
        vm.prank(keeper);
        assertFalse(vault.rebalance(alice), "deferred");
        assertEq(keccak256(abi.encode(vault.positionOf(alice))), keccak256(abi.encode(before)), "nothing changed");
    }

    /// @notice A pool driven to a spot, then a TWAP, of zero: the due purchase is deferred and the
    ///         keeper paths return instead of reverting.
    function test_PoolTwapOfZero_DefersAndNothingReverts() public {
        // A position all in the safe asset: its opening purchase is deferred (spot 5% above TWAP).
        _moveSpotTo(_shifted(P0, 500));
        _open(alice, 100 * USD);
        assertEq(vault.positionOf(alice).riskBalance, 0, "setup: opening purchase deferred");

        // Price below 1e-18 USD per whole token: reserveRisk > reserveSafe * 1e30.
        (uint256 reserveRisk,) = pool.getReserves();
        risk.mint(arbitrageur, 2e38 - reserveRisk);
        vm.prank(arbitrageur);
        pool.swapExactIn(address(risk), 2e38 - reserveRisk, 0, arbitrageur);
        _advance(TWAP_WINDOW);
        assertEq(_twap(), 0, "setup: TWAP of zero");
        assertEq(uint8(vault.statusOf(alice).action), uint8(IVestroiaVault.Action.BuyRisk), "a purchase is due");

        assertFalse(vault.needsRebalance(alice));
        assertEq(vault.accountsPending(0, 1).length, 0);
        vm.expectEmit(address(vault));
        emit IVestroiaVault.RebalanceDeferred(alice, IVestroiaVault.DeferReason.ExecutionBelowTwapBound);
        assertFalse(vault.rebalance(alice));
        address[] memory batch = new address[](1);
        batch[0] = alice;
        assertEq(vault.rebalanceMany(batch), 0);
    }
}
