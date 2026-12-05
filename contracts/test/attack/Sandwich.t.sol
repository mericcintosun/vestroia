// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import { SignedMath } from "@openzeppelin/contracts/utils/math/SignedMath.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { AttackBase } from "./AttackBase.sol";

/// @notice Sandwiches against the vault's own trades. The attacker pushes the pool's spot price as
///         far as the vault will still execute (the largest push the TWAP bound lets through),
///         lets the vault trade, then moves the spot price back to the fair price. Fair is the
///         spot price before the attack, which equals the TWAP in every scenario here.
///
/// @dev Three flows are attacked: a sale after a fall, a purchase after a rise (both through
///      `rebalance`, called by a keeper) and `open` (the largest single trade: 40% of the deposit at
///      4x with a 90% floor). Positions are opened in a temporarily deep pool, so the trade size
///      can be set independently of the position's own opening trade.
abstract contract SandwichBase is AttackBase {
    using SafeCast for uint256;

    enum Flow {
        Sell,
        Buy,
        Open
    }

    struct Cell {
        uint256 notional; // trade size valued at the fair price, safe-asset units
        bool filled; // the honest (unattacked) execution fills the whole trade
        uint256 honestFilledPpm; // share of the planned input the honest execution trades, ppm
        uint256 honestCost; // notional less the value an honest execution delivers
        uint256 pushIn; // attacker input of the largest push the bound lets through
        int256 victimLoss; // honest victim value less attacked victim value, at the fair price
        int256 attackerPnl; // attacker profit at the largest push (negative is a loss)
        int256 backrunPnl; // attacker profit with no push at all: only restoring the price afterwards
        uint256 attackerFees; // pool fees the attacker paid, valued at the fair price
        int256 bestPnl; // best attacker profit over the push fractions tried
        uint256 bestPushPct; // push fraction (percent of the largest push) that achieved it
        int256 conservation; // attacker + victim + pool value change; zero up to rounding
    }

    struct Outcome {
        uint256 victimValue;
        int256 pnl;
        uint256 fees;
        int256 conservation;
    }

    /// @dev Trade sizes as a share of the safe-asset reserve, in parts per million.
    function _shares() internal pure returns (uint256[14] memory) {
        return [uint256(100), 300, 1000, 2000, 3000, 4000, 5000, 6000, 8000, 10_000, 12_000, 15_000, 20_000, 50_000];
    }

    // ------------------------------------------------------------------ cells

    /// @notice One table cell: set a position up, then compare the honest and the attacked trade.
    ///         Leaves the chain state as it found it.
    function _cell(Flow flow, uint256 shareE6) internal returns (Cell memory c) {
        uint256 root = vm.snapshotState();
        (uint256 deposit, uint256 fair) = _prepare(flow, shareE6);
        c.notional = _notional(flow, deposit);

        uint256 base = vm.snapshotState();
        uint256 valueBefore = _total(victim, fair);
        uint256 planned = _planned(flow, deposit);
        IVestroiaVault.Position memory before = vault.positionOf(victim);
        _victimAction(flow, deposit);
        uint256 traded = _traded(flow, deposit, before);
        c.honestFilledPpm = traded * 1e6 / planned;
        c.filled = traded == planned;
        uint256 honestValue = _total(victim, fair);
        c.honestCost = valueBefore - honestValue;
        vm.revertToState(base);

        if (c.filled) _measureAttack(flow, deposit, fair, honestValue, c);
        vm.revertToState(root);
    }

    /// @dev Builds the position and the price the attack starts from. Returns the deposit and the
    ///      fair price (spot, equal to the TWAP).
    function _prepare(Flow flow, uint256 shareE6) internal returns (uint256 deposit, uint256 fair) {
        (, uint256 reserveSafe) = pool.getReserves();
        uint256 targetNotional = reserveSafe * shareE6 / 1e6;
        // Sale or purchase after a 10% move on a 90% floor, 4x position: value 0.96 (or 1.04) of the
        // deposit, cushion 0.06 (or 0.14), target exposure 0.24 (or 0.56) against 0.36 (or 0.44),
        // so the trade is 0.12 of the deposit. Open buys 0.4 of the deposit.
        deposit = flow == Flow.Open ? targetNotional * 5 / 2 : targetNotional * 25 / 3;

        if (flow == Flow.Open) {
            _fund(victim, deposit);
        } else {
            _openDeep(victim, deposit);
            _setPrice(_shifted(_spot(), flow == Flow.Sell ? int256(-1000) : int256(1000)));
        }
        fair = _spot();
        assertEq(_twap(), fair, "TWAP must have caught up with the fair price");
        _markAttacker();
    }

    function _measureAttack(Flow flow, uint256 deposit, uint256 fair, uint256 honestValue, Cell memory c) internal {
        c.pushIn = _maxPush(flow, deposit);
        Outcome memory full = _attack(flow, deposit, c.pushIn, fair);
        c.victimLoss = honestValue.toInt256() - full.victimValue.toInt256();
        c.attackerPnl = full.pnl;
        c.attackerFees = full.fees;
        c.conservation = full.conservation;
        c.bestPnl = full.pnl;
        c.bestPushPct = 100;
        c.backrunPnl = _attack(flow, deposit, 0, fair).pnl;
        for (uint256 pct = 25; pct < 100; pct += 25) {
            Outcome memory part = _attack(flow, deposit, c.pushIn * pct / 100, fair);
            if (part.pnl > c.bestPnl) (c.bestPnl, c.bestPushPct) = (part.pnl, pct);
        }
    }

    /// @dev The sandwich proper. Reverts the chain to where it started and returns what it measured.
    function _attack(Flow flow, uint256 deposit, uint256 pushIn, uint256 fair) internal returns (Outcome memory o) {
        uint256 snap = vm.snapshotState();
        uint256 victimBefore = _total(victim, fair);
        uint256 poolBefore = _poolValue(fair);
        address pushToken = flow == Flow.Sell ? address(risk) : address(safe);

        uint256 planned = _planned(flow, deposit);
        if (pushIn != 0) _atkSwap(pushToken, pushIn);
        IVestroiaVault.Position memory before = vault.positionOf(victim);
        _victimAction(flow, deposit);
        assertEq(_traded(flow, deposit, before), planned, "the pushed trade must fill whole inside the bound");
        (address backToken, uint256 backIn) = _atkMoveTo(fair);

        o.victimValue = _total(victim, fair);
        o.pnl = _atkPnl(fair);
        o.fees = _fee(pushToken, pushIn, fair) + _fee(backToken, backIn, fair);
        o.conservation = o.pnl + (o.victimValue.toInt256() - victimBefore.toInt256())
            + (_poolValue(fair).toInt256() - poolBefore.toInt256());
        vm.revertToState(snap);
    }

    function _victimAction(Flow flow, uint256 deposit) internal {
        if (flow == Flow.Open) {
            vm.prank(victim);
            vault.open(deposit, FLOOR_90, MULT_4X);
        } else {
            vm.prank(keeper);
            vault.rebalance(victim);
        }
    }

    /// @dev The input amount of the victim's planned trade (risk asset for a sale, else safe asset).
    function _planned(Flow flow, uint256 deposit) internal view returns (uint256) {
        return flow == Flow.Open ? _notional(flow, deposit) : vault.statusOf(victim).amountIn;
    }

    /// @dev The input amount the victim's action traded, from the position `before` it.
    function _traded(Flow flow, uint256 deposit, IVestroiaVault.Position memory before)
        internal
        view
        returns (uint256)
    {
        IVestroiaVault.Position memory p = vault.positionOf(victim);
        if (flow == Flow.Sell) return before.riskBalance - p.riskBalance;
        return (flow == Flow.Open ? deposit : before.safeBalance) - p.safeBalance;
    }

    /// @dev The victim's trade size at the fair price, in safe-asset units.
    function _notional(Flow flow, uint256 deposit) internal view returns (uint256) {
        if (flow == Flow.Open) {
            return CppiMath.plan(deposit, 0, deposit * FLOOR_90 / BPS, MULT_4X, BAND_BPS, _twap(), PRICE_SCALE).amountIn;
        }
        IVestroiaVault.Status memory st = vault.statusOf(victim);
        return flow == Flow.Sell ? CppiMath.toSafe(st.amountIn, st.priceWad, PRICE_SCALE) : st.amountIn;
    }

    /// @dev True if the vault would still execute the victim's WHOLE trade in the current pool
    ///      state. Past that push the vault fills only a part of the trade (halved until a part
    ///      meets the bound, see VestroiaVault._fill), which is a smaller trade at the same bound
    ///      and not the attack this table measures. The vault's rule is repeated: an input of
    ///      `amountIn` must return at least its TWAP-valued output less `maxDeviationBps`.
    function _fills(Flow flow, uint256 deposit) internal view returns (bool) {
        bool selling = flow == Flow.Sell;
        uint256 amountIn = flow == Flow.Open ? _notional(flow, deposit) : vault.statusOf(victim).amountIn;
        uint256 quote = pool.quoteExactIn(selling ? address(risk) : address(safe), amountIn);
        uint256 atTwap =
            selling ? CppiMath.toSafe(amountIn, _twap(), PRICE_SCALE) : CppiMath.toRisk(amountIn, _twap(), PRICE_SCALE);
        return quote != 0 && quote >= atTwap * (BPS - MAX_DEVIATION_BPS) / BPS;
    }

    /// @dev Largest attacker input (risk asset to push a sale down, safe asset to push a purchase
    ///      up) after which the vault still executes the whole trade. Found by bisection on the
    ///      vault's rule, so the result is exact to one unit of the input.
    function _maxPush(Flow flow, uint256 deposit) internal returns (uint256 low) {
        address token = flow == Flow.Sell ? address(risk) : address(safe);
        (uint256 reserveRisk, uint256 reserveSafe) = pool.getReserves();
        uint256 high = (flow == Flow.Sell ? reserveRisk : reserveSafe) * 100;

        uint256 snap = vm.snapshotState();
        _atkSwap(token, high);
        assertFalse(_fills(flow, deposit), "a push of 100 reserves must stop the trade");
        vm.revertToState(snap);

        while (high - low > 1) {
            uint256 mid = (low + high) >> 1;
            _atkSwap(token, mid);
            bool ok = _fills(flow, deposit);
            vm.revertToState(snap);
            if (ok) low = mid;
            else high = mid;
        }
    }

    /// @dev The attacker's push input in safe-asset units: a risk-asset push is valued at the spot.
    function _pushUsd(Flow flow, uint256 pushIn) internal view returns (uint256) {
        return flow == Flow.Sell ? CppiMath.toSafe(pushIn, _spot(), PRICE_SCALE) : pushIn;
    }

    // ------------------------------------------------------------------ sweep

    /// @dev Runs every size for one flow, logs the table and asserts the design's bound and the
    ///      value accounting in each cell. Returns the share of the reserve, in parts per million,
    ///      at which the attacker's profit turns positive, once for the total profit and once for
    ///      the part the push adds on top of a pure back-run (0 when it never does). The crossing is
    ///      a linear interpolation between the two neighbouring sizes.
    function _sweep(string memory name, Flow flow)
        internal
        returns (uint256 breakEvenTotalPpm, uint256 breakEvenEdgePpm)
    {
        uint256[14] memory shares = _shares();
        emit log_string(string.concat(
                "== ",
                name,
                " | pool fee ",
                vm.toString(uint256(pool.feeBps())),
                " bps | columns: trade/reserve %, notional USD, honest cost bps, victim loss bps of trade, push USD,",
                " attacker PnL USD, back-run-only PnL USD, push edge USD, attacker fees USD, best PnL USD (push %)"
            ));

        int256 previousPnl;
        int256 previousEdge;
        uint256 previousShare;
        for (uint256 i; i < shares.length; ++i) {
            Cell memory c = _cell(flow, shares[i]);
            if (!c.filled) {
                emit log_string(string.concat(
                        "  share ",
                        _decU(shares[i], 4),
                        "% notional ",
                        _decU(c.notional, 6),
                        c.honestFilledPpm == 0
                            ? " | honest execution deferred by the bound"
                            : string.concat(
                                " | honest execution filled in part by the bound (",
                                _decU(c.honestFilledPpm, 4),
                                "% of the trade); not attacked here"
                            )
                    ));
                continue;
            }
            _logCell(flow, shares[i], c);

            // The bound the design states: against honest execution the victim gives up at most
            // maxDeviationBps of the notional. The execution floor is floor(0.98 * TWAP value); the
            // honest execution is no better than the TWAP value (it pays the fee), so the shortfall
            // is at most notional - floor(0.98 * notional). Three units cover the conversions
            // between the risk asset and the safe asset (one floor each for the honest result, the
            // attacked result and the floor of the minimum output).
            int256 cap = (c.notional * MAX_DEVIATION_BPS / BPS + 3).toInt256();
            assertLe(c.victimLoss, cap, "victim loss exceeds maxDeviationBps of the trade");
            // Value is only moved between the attacker, the victim and the pool. Each of the three
            // values is floored once before and once after at most, so the sum is within 5 units.
            assertLe(SignedMath.abs(c.conservation), 5, "value accounting must close up to rounding");

            int256 edge = c.attackerPnl - c.backrunPnl;
            if (i != 0 && previousShare != 0) {
                if (breakEvenTotalPpm == 0 && previousPnl <= 0 && c.attackerPnl > 0) {
                    breakEvenTotalPpm = _crossing(previousShare, shares[i], previousPnl, c.attackerPnl);
                }
                if (breakEvenEdgePpm == 0 && previousEdge <= 0 && edge > 0) {
                    breakEvenEdgePpm = _crossing(previousShare, shares[i], previousEdge, edge);
                }
            }
            previousPnl = c.attackerPnl;
            previousEdge = edge;
            previousShare = shares[i];
        }
        _logBreakEven("total attacker profit", breakEvenTotalPpm);
        _logBreakEven("profit added by the push (over a pure back-run)", breakEvenEdgePpm);

        // Theory: the push costs the fee on both legs, about 2 * fee * push, and the victim hands
        // over a share of its trade that does not depend on the pool depth, so the push pays for
        // itself near trade = fee * reserve. The measured crossings are 0.95 to 1.07 times that
        // (see the tables); the band below is the theory widened by 20% each way, so a change
        // in the pool or the vault that moves the break-even by more than that fails the test.
        uint256 feeTimesReserve = uint256(pool.feeBps()) * 100; // fee * reserve in ppm of the reserve
        assertGe(breakEvenEdgePpm, feeTimesReserve * 80 / 100, "break-even below 0.8 x fee * reserve");
        assertLe(breakEvenEdgePpm, feeTimesReserve * 120 / 100, "break-even above 1.2 x fee * reserve");
    }

    function _logCell(Flow flow, uint256 sharePpm, Cell memory c) internal {
        emit log_string(string.concat(
                "  share ",
                _decU(sharePpm, 4),
                "% notional ",
                _decU(c.notional, 6),
                " | honest ",
                _dec(c.honestCost.toInt256() * 1e6 / c.notional.toInt256(), 2),
                " | loss ",
                _dec(c.victimLoss * 1e6 / c.notional.toInt256(), 2),
                " | push ",
                _decU(_pushUsd(flow, c.pushIn), 6),
                " | pnl ",
                _dec(c.attackerPnl, 6),
                " | backrun ",
                _dec(c.backrunPnl, 6),
                " | edge ",
                _dec(c.attackerPnl - c.backrunPnl, 6),
                " | fees ",
                _decU(c.attackerFees, 6),
                " | best ",
                _dec(c.bestPnl, 6),
                " (",
                vm.toString(c.bestPushPct),
                "%)"
            ));
    }

    /// @dev Where the line through (`x0`, `y0 <= 0`) and (`x1`, `y1 > 0`) crosses zero.
    function _crossing(uint256 x0, uint256 x1, int256 y0, int256 y1) internal pure returns (uint256) {
        uint256 deficit = SignedMath.abs(y0);
        return x0 + (x1 - x0) * deficit / (deficit + SignedMath.abs(y1));
    }

    function _logBreakEven(string memory what, uint256 ppm) internal {
        if (ppm == 0) {
            emit log_string(string.concat("  break-even (", what, "): none at the sizes tried"));
            return;
        }
        // ppm of the reserve over (fee in bps * 100 ppm per bp of the reserve) gives trade / (fee * reserve).
        emit log_string(string.concat(
                "  break-even (",
                what,
                "): trade = ",
                _decU(ppm, 4),
                "% of the reserve = ",
                _decU(ppm * 1e4 / (uint256(pool.feeBps()) * 100), 4),
                " x fee * reserve"
            ));
    }

    function test_Sandwich_SaleAfterAFall_VictimLossIsBoundedAndAttackerResultIsMeasured() public {
        _sweep("sandwich: sale after a 10% fall", Flow.Sell);
    }

    function test_Sandwich_PurchaseAfterARise_VictimLossIsBoundedAndAttackerResultIsMeasured() public {
        _sweep("sandwich: purchase after a 10% rise", Flow.Buy);
    }

    function test_Sandwich_Open_VictimLossIsBoundedAndAttackerResultIsMeasured() public {
        _sweep("sandwich: open (40% of the deposit at 4x)", Flow.Open);
    }
}

contract SandwichFee30Test is SandwichBase { }

contract SandwichFee5Test is SandwichBase {
    function _poolFeeBps() internal pure override returns (uint16) {
        return 5;
    }
}

/// @notice `withdraw(shareBps, 0)` trades at the pool's spot price with only the caller's
///         `minSafeOut` as protection, so a careless caller can be sandwiched without limit; a
///         `minSafeOut` taken from the vault's own TWAP valuation removes that.
contract SandwichWithdrawTest is AttackBase {
    using SafeCast for uint256;

    uint256 internal constant DEPOSIT = 25_000 * USD;

    uint256 internal fair;

    function setUp() public override {
        super.setUp();
        _openDeep(victim, DEPOSIT);
        _advance(TWAP_WINDOW);
        fair = _spot();
        assertEq(_twap(), fair, "TWAP must have caught up with the fair price");
        _markAttacker();
    }

    /// @dev The attacker pushes the spot down by `dropBps`, the victim withdraws everything with
    ///      `minSafeOut`, the attacker moves the spot back to fair. Reverts the chain afterwards.
    function _withdrawAttack(uint256 dropBps, uint256 minSafeOut)
        internal
        returns (uint256 safeOut, int256 attackerPnl, uint256 fees)
    {
        uint256 snap = vm.snapshotState();
        (address pushToken, uint256 pushIn) = _atkMoveTo(_shifted(fair, -dropBps.toInt256()));
        vm.prank(victim);
        safeOut = vault.withdraw(10_000, minSafeOut);
        (address backToken, uint256 backIn) = _atkMoveTo(fair);
        attackerPnl = _atkPnl(fair);
        fees = _fee(pushToken, pushIn, fair) + _fee(backToken, backIn, fair);
        vm.revertToState(snap);
    }

    function _honestWithdraw() internal returns (uint256 safeOut) {
        uint256 snap = vm.snapshotState();
        vm.prank(victim);
        safeOut = vault.withdraw(10_000, 0);
        vm.revertToState(snap);
    }

    function test_Withdraw_ZeroMinSafeOut_IsSandwichedWithoutLimit() public {
        uint256 value = vault.statusOf(victim).value;
        uint256 honest = _honestWithdraw();
        emit log_named_decimal_uint("position value at the TWAP, USD", value, 6);
        emit log_named_decimal_uint("honest payout of withdraw(10000, 0), USD", honest, 6);

        uint256[4] memory drops = [uint256(1000), 3000, 5000, 8000];
        uint256 previousLoss;
        for (uint256 i; i < drops.length; ++i) {
            (uint256 out, int256 pnl, uint256 fees) = _withdrawAttack(drops[i], 0);
            uint256 loss = honest - out;
            emit log_string(string.concat(
                    "  push to -",
                    _decU(drops[i], 2),
                    "% | victim payout ",
                    _decU(out, 6),
                    " | victim loss ",
                    _decU(loss, 6),
                    " = ",
                    _decU(loss * 1e6 / value, 2),
                    " bps of the position | attacker pnl ",
                    _dec(pnl, 6),
                    " | attacker fees ",
                    _decU(fees, 6)
                ));
            // Nothing bounds the loss: it grows with the push.
            assertGt(loss, previousLoss, "loss must grow with the push");
            previousLoss = loss;
        }

        // At a push to half the price the victim sells about 40% of its deposit's worth of the risk
        // asset for at most half its fair value: the loss is at least 0.4 * 0.5 * deposit less the
        // honest price impact on that part, which is far below 5% of the deposit.
        (uint256 outHalf,,) = _withdrawAttack(5000, 0);
        assertGt(
            honest - outHalf, DEPOSIT * 15 / 100, "a -50% push must cost the careless caller over 15% of the deposit"
        );
    }

    function test_Withdraw_SensibleMinSafeOut_MakesTheSameAttackRevert() public {
        IVestroiaVault.Status memory status = vault.statusOf(victim);
        // The vault's own tolerance applied to the position's TWAP valuation.
        uint256 minSafeOut = status.value * (BPS - MAX_DEVIATION_BPS) / BPS;
        assertGe(_honestWithdraw(), minSafeOut, "the honest payout must clear the protection");

        uint256 snap = vm.snapshotState();
        _atkMoveTo(_shifted(fair, -5000));
        vm.expectPartialRevert(IVestroiaVault.SlippageExceeded.selector);
        vm.prank(victim);
        vault.withdraw(10_000, minSafeOut);
        vm.revertToState(snap);
        assertEq(vault.accountCount(), 1, "the reverted withdrawal must leave the position open");
    }

    function test_Withdraw_SensibleMinSafeOut_BoundsTheLossToTheTolerance() public {
        IVestroiaVault.Status memory status = vault.statusOf(victim);
        uint256 minSafeOut = status.value * (BPS - MAX_DEVIATION_BPS) / BPS;
        uint256 honest = _honestWithdraw();

        // The largest price drop the protected withdrawal still survives, by bisection on the drop.
        uint256 low;
        uint256 high = 9000;
        while (high - low > 1) {
            uint256 mid = (low + high) / 2;
            uint256 snap = vm.snapshotState();
            _atkMoveTo(_shifted(fair, -mid.toInt256()));
            vm.prank(victim);
            try vault.withdraw(10_000, minSafeOut) returns (uint256) {
                low = mid;
            } catch {
                high = mid;
            }
            vm.revertToState(snap);
        }
        (uint256 out, int256 pnl, uint256 fees) = _withdrawAttack(low, minSafeOut);
        emit log_named_decimal_uint("largest survivable push, percent below fair", low, 2);
        emit log_named_decimal_uint("victim loss against honest, USD", honest - out, 6);
        emit log_named_decimal_int("attacker pnl, USD", pnl, 6);
        emit log_named_decimal_uint("attacker fees, USD", fees, 6);

        // The payout cleared the floor, and the honest payout is at most the TWAP value, so the
        // loss is at most value - 0.98 * value = maxDeviationBps of the value (plus one unit for the
        // floor in the minimum).
        assertGe(out, minSafeOut);
        assertLe(honest - out, status.value * MAX_DEVIATION_BPS / BPS + 1);
    }
}
