// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import { SignedMath } from "@openzeppelin/contracts/utils/math/SignedMath.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { AttackBase } from "./AttackBase.sol";

/// @notice Moving the valuation price. Nothing done inside a block changes what that block adds to
///         the TWAP, so the attacker leaves the spot price displaced by D percent across k block
///         boundaries, with no arbitrageur to restore it, then calls `rebalance` on a position that
///         was inside its band at the fair price. The worst case for the vault is assumed: the
///         attacker keeps the pool's observation history dense (one observation per block, so the
///         window is exactly the configured 10 blocks instead of being stretched by idle blocks).
///
/// @dev Timeline for one run, with `t0` the block of the displacing swap:
///      - t0: the attacker swaps; the spot is displaced from the end of this block;
///      - t0 + j (1 <= j <= k): a keeper calls `rebalance(victim)`; the TWAP now holds j displaced
///        blocks out of 10, so it moved by about j/10 of the displacement;
///      - t0 + k: the attacker moves the spot back to the fair price (the scan over j finds the
///        most damaging moment for the call);
///      - 11 blocks later the TWAP is back at the fair price and the keeper settles the position.
///      The victim's loss is valued at the fair price, the spot price before the attack.
contract TwapManipulationTest is AttackBase {
    using SafeCast for uint256;

    uint8 internal constant NOT_DUE = 0;
    uint8 internal constant EXECUTED = 1;
    uint8 internal constant DEFERRED = 2;

    struct Run {
        uint8 outcome; // NOT_DUE, EXECUTED or DEFERRED at the call
        uint256 shiftBps; // |fair - TWAP| / fair at the call, in basis points
        uint256 notional; // size of the due trade at the fair price (0 when not due)
        int256 bound; // most the executed trade may lose against the fair price, by the vault's own rule
        int256 loss; // victim value before less after, at the fair price, once the spot is back
        int256 settledLoss; // the same after the TWAP returned and the keeper settled the position
        int256 pnl; // attacker profit at the fair price, once the spot is back
        uint256 fees; // pool fees the attacker paid
    }

    struct Scan {
        Run best; // the run with the largest victim loss
        uint256 bestJ; // its call time
        uint256[3] counts; // calls that were not due, executed, deferred, indexed by outcome
        int256 bestPnl; // best attacker profit over the call times
    }

    uint256 internal fair;
    uint256 internal victimStart;

    uint256[4] internal displacements = [200, 500, 1000, 2000];
    uint256[4] internal durations = [1, 3, 5, 10];

    // ------------------------------------------------------------------ setup

    /// @dev A 90% floor, 4x position in a pool of its own depth, inside its band at the fair price.
    function _prepare(uint256 deposit, bool dense) internal {
        _openDeep(victim, deposit);
        if (dense) _advanceDense(TWAP_WINDOW);
        else _advance(3 * TWAP_WINDOW);
        fair = _spot();
        assertApproxEqRel(_twap(), fair, 1e12, "TWAP must have caught up with the fair price");
        assertFalse(vault.needsRebalance(victim), "the position must start inside its band");
        assertEq(uint256(vault.statusOf(victim).action), uint256(IVestroiaVault.Action.None));
        victimStart = _total(victim, fair);
        _markAttacker();
    }

    // -------------------------------------------------------------------- run

    function _run(uint256 dBps, bool down, uint256 k, uint256 j) internal returns (Run memory r) {
        uint256 snap = vm.snapshotState();

        (address pushToken, uint256 pushIn) = _atkMoveTo(_shifted(fair, down ? -dBps.toInt256() : dBps.toInt256()));
        _advance(j);
        uint256 twap = _twap();
        r.shiftBps = (fair > twap ? fair - twap : twap - fair) * BPS / fair;
        _keeperCall(r);
        _advance(k - j);
        (address backToken, uint256 backIn) = _atkMoveTo(fair);

        r.pnl = _atkPnl(fair);
        r.fees = _fee(pushToken, pushIn, fair) + _fee(backToken, backIn, fair);
        r.loss = victimStart.toInt256() - _total(victim, fair).toInt256();
        if (r.outcome == EXECUTED) {
            assertLe(r.loss, r.bound, "an executed trade lost more than the vault's own bound allows");
        }

        // Let the TWAP come back to the fair price and the keeper settle whatever is due.
        _advance(TWAP_WINDOW + 1);
        for (uint256 i; i < 3; ++i) {
            vm.prank(keeper);
            if (!vault.rebalance(victim)) break;
            _advance(TWAP_WINDOW + 1);
        }
        r.settledLoss = victimStart.toInt256() - _total(victim, fair).toInt256();
        vm.revertToState(snap);
    }

    /// @dev What the vault would do for `account` now: the due trade, its notional at the fair price
    ///      and the most it may lose against the fair price by the vault's own rule. The execution
    ///      floor is `(1 - maxDeviationBps)` of the input valued at the TWAP, so against the fair
    ///      price the loss is at most the input's fair value less that floor, plus 3 units for the
    ///      conversions (one floor each when the position is valued before and after, and one for
    ///      the floor in the minimum). `spotOut` is what the pool would pay at its spot rate with no
    ///      fee and no impact, an upper bound of what any fill can return.
    function _tradeBound(address account)
        internal
        view
        returns (IVestroiaVault.Action action, uint256 notional, int256 bound, uint256 minOut, uint256 spotOut)
    {
        IVestroiaVault.Status memory st = vault.statusOf(account);
        action = st.action;
        if (action == IVestroiaVault.Action.None) return (action, 0, 0, 0, 0);

        uint256 spot = _spot();
        if (action == IVestroiaVault.Action.SellRisk) {
            notional = CppiMath.toSafe(st.amountIn, fair, PRICE_SCALE);
            minOut = CppiMath.toSafe(st.amountIn, st.priceWad, PRICE_SCALE) * (BPS - MAX_DEVIATION_BPS) / BPS;
            spotOut = CppiMath.toSafe(st.amountIn, spot, PRICE_SCALE);
            bound = notional.toInt256() - minOut.toInt256() + 3;
        } else {
            notional = st.amountIn;
            minOut = CppiMath.toRisk(st.amountIn, st.priceWad, PRICE_SCALE) * (BPS - MAX_DEVIATION_BPS) / BPS;
            spotOut = CppiMath.toRisk(st.amountIn, spot, PRICE_SCALE);
            bound = st.amountIn.toInt256() - CppiMath.toSafe(minOut, fair, PRICE_SCALE).toInt256() + 3;
        }
    }

    /// @dev The keeper's call at the current block. Records what the vault did.
    function _keeperCall(Run memory r) internal {
        (IVestroiaVault.Action action, uint256 notional, int256 bound, uint256 minOut, uint256 spotOut) =
            _tradeBound(victim);
        r.notional = notional;
        r.bound = bound;
        if (action == IVestroiaVault.Action.None) {
            r.outcome = NOT_DUE;
            vm.prank(keeper);
            assertFalse(vault.rebalance(victim), "a position inside its band must not trade");
            return;
        }

        bool fills = vault.needsRebalance(victim);
        vm.prank(keeper);
        bool executed = vault.rebalance(victim);
        assertEq(executed, fills, "needsRebalance must predict the rebalance");
        r.outcome = executed ? EXECUTED : DEFERRED;
        // The pool pays at most the spot rate, so a trade whose spot rate is already below the
        // execution floor can never fill.
        if (executed) assertGe(spotOut, minOut, "a trade filled although the spot rate was outside the bound");
    }

    // ------------------------------------------------------------------ table

    /// @dev One victim size: every displacement and duration, both directions, the call time that
    ///      hurts the victim most, and what it cost the attacker.
    function _table(string memory name, uint256 deposit) internal {
        _prepare(deposit, true);
        emit log_string(string.concat(
                "== ",
                name,
                " | deposit ",
                _decU(deposit, 6),
                " USD | pool fee ",
                vm.toString(uint256(pool.feeBps())),
                " bps | columns: direction D% k | call at j | outcome | TWAP shift bps | trade USD | victim loss USD",
                " (bps of deposit) | settled loss USD | attacker pnl USD | attacker fees USD | calls executed/deferred/not due"
            ));

        int256 worstLoss;
        int256 bestPnl = type(int256).min;
        string memory bestPnlLabel;
        for (uint256 dir; dir < 2; ++dir) {
            for (uint256 d; d < displacements.length; ++d) {
                for (uint256 kk; kk < durations.length; ++kk) {
                    Scan memory scan = _scan(displacements[d], dir == 0, durations[kk]);
                    string memory label = string.concat(
                        dir == 0 ? "down " : "up   ", _decU(displacements[d], 2), "% k=", vm.toString(durations[kk])
                    );
                    _logRun(label, scan, deposit);
                    if (scan.best.loss > worstLoss) worstLoss = scan.best.loss;
                    if (scan.bestPnl > bestPnl) (bestPnl, bestPnlLabel) = (scan.bestPnl, label);
                }
            }
        }
        emit log_named_decimal_int("  largest victim loss in the table, USD", worstLoss, 6);
        emit log_named_decimal_int(
            string.concat("  best attacker pnl in the table, USD (", bestPnlLabel, ")"), bestPnl, 6
        );
    }

    /// @dev Tries every call time j in 1..k. Keeps the run with the largest victim loss (the
    ///      earliest such j on a tie), how many calls executed, were deferred or were not due, and
    ///      the best attacker profit over the call times.
    function _scan(uint256 dBps, bool down, uint256 k) internal returns (Scan memory scan) {
        scan.bestPnl = type(int256).min;
        for (uint256 j = 1; j <= k; ++j) {
            Run memory r = _run(dBps, down, k, j);
            ++scan.counts[r.outcome];
            if (j == 1 || r.loss > scan.best.loss) (scan.best, scan.bestJ) = (r, j);
            if (r.pnl > scan.bestPnl) scan.bestPnl = r.pnl;
        }
    }

    function _logRun(string memory label, Scan memory scan, uint256 deposit) internal {
        Run memory r = scan.best;
        string memory outcome = r.outcome == EXECUTED ? "executed" : r.outcome == DEFERRED ? "deferred" : "not due ";
        string memory head = string.concat(
            "  ",
            label,
            " | j=",
            vm.toString(scan.bestJ),
            " | ",
            outcome,
            " | shift ",
            vm.toString(r.shiftBps),
            " | trade ",
            _usd(r.notional.toInt256())
        );
        string memory money = string.concat(
            " | loss ",
            _usd(r.loss),
            " (",
            _dec(r.loss * 1e6 / deposit.toInt256(), 2),
            " bps) | settled ",
            _usd(r.settledLoss),
            " | pnl ",
            _usd(r.pnl),
            " | fees ",
            _usd(r.fees.toInt256())
        );
        string memory tally = string.concat(
            " | ",
            vm.toString(scan.counts[EXECUTED]),
            "/",
            vm.toString(scan.counts[DEFERRED]),
            "/",
            vm.toString(scan.counts[NOT_DUE])
        );
        emit log_string(string.concat(head, money, tally));
    }

    function test_Matrix_SmallPosition() public {
        _table("TWAP displacement matrix, small position", 2000 * USD);
    }

    function test_Matrix_MediumPosition() public {
        _table("TWAP displacement matrix, medium position", 25_000 * USD);
    }

    function test_Matrix_LargePosition() public {
        _table("TWAP displacement matrix, large position", 100_000 * USD);
    }

    // ------------------------------------------------------------ more cases

    /// @dev Ten positions rebalanced in one `rebalanceMany` call after the attacker held the spot
    ///      displaced for the whole window: the attack costs the same however many positions it
    ///      reaches, so its profit scales with the traded notional.
    function test_Matrix_TenPositionsInOneBatch() public {
        address[] memory accounts = new address[](10);
        accounts[0] = victim;
        for (uint256 i = 1; i < accounts.length; ++i) {
            accounts[i] = makeAddr(string.concat("batchVictim", vm.toString(i)));
        }
        uint256 startPrice = _spot();
        for (uint256 i; i < accounts.length; ++i) {
            _openDeep(accounts[i], 25_000 * USD);
            // Each opening purchase moves the price a little; put it back so every position opens
            // at the same price and none starts the attack with a trade already due.
            _moveSpotTo(startPrice);
        }
        _advanceDense(TWAP_WINDOW + 1);
        fair = _spot();
        assertEq(vault.accountsPending(0, accounts.length).length, 0);
        for (uint256 i; i < accounts.length; ++i) {
            assertEq(uint256(vault.statusOf(accounts[i]).action), uint256(IVestroiaVault.Action.None));
        }
        _markAttacker();
        uint256 startValue = _sum(accounts);
        emit log_string("== ten positions of 25000 USD, one rebalanceMany after k=10 blocks of displacement, pool fee 30 bps");

        uint256[4] memory drops = [uint256(500), 1000, 2000, 3000];
        for (uint256 d; d < drops.length; ++d) {
            for (uint256 dir; dir < 2; ++dir) {
                _batchCase(accounts, startValue, drops[d], dir == 0);
            }
        }
    }

    function _batchCase(address[] memory accounts, uint256 startValue, uint256 dropBps, bool down) internal {
        uint256 snap = vm.snapshotState();
        uint256 fees;
        {
            (address pushToken, uint256 pushIn) =
                _atkMoveTo(_shifted(fair, down ? -dropBps.toInt256() : dropBps.toInt256()));
            fees = _fee(pushToken, pushIn, fair);
        }
        _advance(10);
        int256 bound;
        for (uint256 i; i < accounts.length; ++i) {
            (,, int256 b,,) = _tradeBound(accounts[i]);
            bound += b;
        }
        vm.prank(keeper);
        uint256 executed = vault.rebalanceMany(accounts);
        {
            (address backToken, uint256 backIn) = _atkMoveTo(fair);
            fees += _fee(backToken, backIn, fair);
        }

        int256 loss = startValue.toInt256() - _sum(accounts).toInt256();
        _logBatch(down, dropBps, executed, loss, startValue, fees);
        assertLe(loss, bound, "the batch lost more than the sum of the per-trade bounds");
        vm.revertToState(snap);
    }

    function _logBatch(bool down, uint256 dropBps, uint256 executed, int256 loss, uint256 startValue, uint256 fees)
        internal
    {
        emit log_string(string.concat(
                down ? "  down " : "  up   ",
                _decU(dropBps, 2),
                "% | executed ",
                vm.toString(executed),
                " of 10 | victims' loss ",
                _usd(loss),
                " (",
                _dec(loss * 1e6 / startValue.toInt256(), 2),
                " bps of 250000) | attacker pnl ",
                _usd(_atkPnl(fair)),
                " | fees ",
                _usd(fees.toInt256())
            ));
    }

    /// @dev The attacker stops after the displacement and the keeper calls `rebalance` every block
    ///      for 15 blocks; the price is never restored. The victim is valued at the fair price, the
    ///      attacker's inventory at the fair price too (the pool stays displaced).
    function test_NoRestore_KeeperCallsEveryBlock() public {
        _prepare(100_000 * USD, true);
        emit log_string("== no restore: displaced spot kept for 15 blocks, keeper calls rebalance every block, 100000 USD position");

        uint256[3] memory drops = [uint256(500), 1000, 2000];
        for (uint256 d; d < drops.length; ++d) {
            for (uint256 dir; dir < 2; ++dir) {
                _noRestoreCase(drops[d], dir == 0);
            }
        }
    }

    function _noRestoreCase(uint256 dropBps, bool down) internal {
        uint256 snap = vm.snapshotState();
        uint256 poolBefore = _poolValue(fair);
        _atkMoveTo(_shifted(fair, down ? -dropBps.toInt256() : dropBps.toInt256()));
        int256 bound;
        uint256 executed;
        for (uint256 b; b < 15; ++b) {
            _advance(1);
            (,, int256 tradeBound,,) = _tradeBound(victim);
            uint256 riskBefore = vault.positionOf(victim).riskBalance;
            vm.prank(keeper);
            vault.rebalance(victim);
            if (vault.positionOf(victim).riskBalance != riskBefore) {
                ++executed;
                bound += tradeBound;
            }
        }
        int256 loss = victimStart.toInt256() - _total(victim, fair).toInt256();
        emit log_string(string.concat(
                down ? "  down " : "  up   ",
                _decU(dropBps, 2),
                "% | trades executed ",
                vm.toString(executed),
                " | victim loss at the fair price ",
                _usd(loss),
                " | attacker marked at fair ",
                _usd(_atkPnl(fair)),
                " | pool value change at fair ",
                _usd(_poolValue(fair).toInt256() - poolBefore.toInt256())
            ));
        // Trades are additive at the fair price, so the loss is at most the sum of the bounds.
        assertLe(loss, bound, "the victim lost more than the sum of the per-trade bounds");
        vm.revertToState(snap);
    }

    /// @dev Without an observation in every block the window stretches over the idle blocks, so the
    ///      same displacement moves the TWAP less. Dense history is therefore the attacker's case.
    function test_IdleHistory_DilutesTheDisplacement() public {
        uint256 root = vm.snapshotState();

        _prepare(25_000 * USD, false);
        Run memory idle = _run(1000, true, 5, 5);
        vm.revertToState(root);

        _prepare(25_000 * USD, true);
        Run memory dense = _run(1000, true, 5, 5);

        emit log_named_uint("TWAP shift in bps with an idle history", idle.shiftBps);
        emit log_named_uint("TWAP shift in bps with a dense history", dense.shiftBps);
        // Five displaced blocks of a 10% displacement: 5 / 10 of it with a dense history, and
        // 5 / (30 + 5) of it when the newest observation before the window is 35 blocks old.
        assertApproxEqAbs(dense.shiftBps, 500, 5);
        assertApproxEqAbs(idle.shiftBps, 143, 5);
    }

    function _sum(address[] memory accounts) internal view returns (uint256 total) {
        for (uint256 i; i < accounts.length; ++i) {
            total += _total(accounts[i], fair);
        }
    }
}
