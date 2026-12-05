// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { Vm } from "forge-std/Vm.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { PoolFixture } from "../utils/PoolFixture.sol";
import { VaultEvents } from "./VaultEvents.sol";

/// @notice Replays a real crash against the real vault and the real pool.
/// @dev Data: Bybit MONUSDT 1-minute closes for 2026-11-23 00:00 UTC to 2026-11-24 23:59 UTC (2,880
///      points, file analysis/scenarios/unlock-day.json, fetched 2026-12-05), sampled at every 60th
///      point, which gives the 48 hourly closes below (the 00:00, 01:00 ... 23:00 minute of each
///      day). Values are copied from the file unchanged.
///
///      Procedure: the pool starts at the opening price; five 100 USD positions (90% floor) with
///      multipliers 2x to 6x open; for each following hour the pool price is set to the next close
///      (`_setPrice`: an arbitrageur swap, then a full TWAP window, so the valuation price equals the
///      close), and a keeper rebalances whatever `accountsPending` reports.
///
///      Survival bound derived from the code (all values in safe-asset units, price falls by the
///      fraction f between two rebalances, then the position is sold down to its new target):
///        C0 = cushion, E0 = exposure, m = multiplier, c = cost of the sale (fee + price impact).
///        After the fall:  C1 = C0 - f*E0,  E1 = E0*(1 - f),  target T1 = m*C1.
///        The sale is S = E1 - T1 = (E0 - m*C0) + f*E0*(m - 1) and it costs c*S.
///        The position ends above its floor iff C1 - c*S >= 0, that is
///          f <= (C0 - c*(E0 - m*C0)) / (E0 * (1 + c*(m - 1))).
///        A position left inside its band has E0 < (1 + b)*T0 <= (1 + b)*m*C0 (b = band, 5%; the
///        target is capped by the value, which only lowers E0). With k = 1 + b and E0 = k*m*C0:
///          f* = (1 - c*m*(k - 1)) / (k*m*(1 + c*(m - 1))).
///        The result is decreasing in E0, so f* is the bound for every position inside its band.
///        One sale can leave the position a little outside its band again (the fee lowers the
///        cushion, so the target falls below the exposure just set), and the keeper then sells
///        again. The passes converge to S_total = (E1 - m*C1) / (1 - m*c), so the whole cost is
///        c_eff * (E1 - m*C1) with c_eff = c / (1 - m*c); f* uses c_eff in place of c.
contract CrashReplayTest is PoolFixture {
    uint256 internal constant POSITIONS = 5;
    uint256 internal constant DEPOSIT = 100 * USD;
    /// @dev Cost of a sale (fee 30 bps + price impact). Impact bound: a sale never exceeds the whole
    ///      position, about 120 USD at its highest, which is 12,800 MON at the lowest price (0.0094),
    ///      against at least 5.9e7 MON in the pool's risk reserve (reserves hold the 5e13 invariant,
    ///      so the reserve is smallest at the highest price, 0.01372); impact is about the sold
    ///      amount over the reserve, 2.2 bp, so 5 bp is a safe margin. Checked on every sale below.
    uint256 internal constant SALE_COST_WAD = 35e14; // 35 bps

    struct Run {
        int256 minHeadroomBeforeTrade; // value - floor right after a price step, before the keeper
        int256 minHeadroomAfterTrade; // value - floor after the keeper
        uint256 keeperTrades; // executed rebalances after the opening purchase
        uint256 floorBreachedEvents;
        uint256 maxSaleCostWad; // worst cost of a sale against the TWAP value, 1e18 = 100%
        bool alwaysInsideBand; // after every keeper pass the position's action was None
        uint256 finalValue;
        uint256 finalFloor;
        int256 headroomBeforeWorstHour; // value - floor right after the 17% hour, before any trade
        int256 headroomAfterWorstHour; // value - floor after the keeper has converged
        uint256 stepsNeedingASecondPass; // steps where one rebalanceMany left the position outside its band
    }

    address[POSITIONS] internal accounts;
    /// @dev Most passes of `accountsPending` + `rebalanceMany` one price step needed to converge.
    uint256 internal maxPasses;

    // ------------------------------------------------------------------ data

    /// @dev See the contract comment for the source and the sampling.
    function _prices() internal pure returns (uint256[48] memory) {
        return [
            uint256(0.01252e18),
            0.01238e18,
            0.01231e18,
            0.01212e18,
            0.01217e18,
            0.01213e18,
            0.01229e18,
            0.01221e18,
            0.01231e18,
            0.01188e18,
            0.01167e18,
            0.012e18,
            0.01165e18,
            0.01161e18,
            0.01205e18,
            0.01249e18,
            0.01235e18,
            0.01207e18,
            0.01171e18,
            0.01179e18,
            0.01175e18,
            0.01172e18,
            0.01146e18,
            0.01149e18,
            0.01153e18,
            0.0114e18,
            0.01182e18,
            0.01229e18,
            0.01238e18,
            0.01297e18,
            0.01339e18,
            0.01372e18,
            0.01355e18,
            0.01283e18,
            0.01253e18,
            0.01263e18,
            0.01265e18,
            0.01223e18,
            0.0121e18,
            0.01004e18,
            0.01013e18,
            0.01002e18,
            0.01e18,
            0.0098e18,
            0.0096e18,
            0.00944e18,
            0.00941e18,
            0.00946e18
        ];
    }

    function _multiplier(uint256 index) internal pure returns (uint64) {
        return uint64((index + 2) * 1e18); // 2x, 3x, 4x, 5x, 6x
    }

    // ------------------------------------------------------------- the bound

    /// @dev f* from the contract comment, as a WAD fraction (0.2 = a 20% fall).
    function _survivableFall(uint256 multiplierWad, uint256 saleCostWad) internal pure returns (uint256) {
        uint256 costWad = saleCostWad * WAD / (WAD - saleCostWad * multiplierWad / WAD); // c_eff
        uint256 k = WAD + uint256(BAND_BPS) * WAD / BPS;
        uint256 reductionTerm = Math.mulDiv(Math.mulDiv(costWad, multiplierWad, WAD), k - WAD, WAD);
        uint256 numerator = WAD - reductionTerm;
        uint256 growth = WAD + Math.mulDiv(costWad, multiplierWad - WAD, WAD);
        uint256 denominator = Math.mulDiv(Math.mulDiv(k, multiplierWad, WAD), growth, WAD);
        return numerator * WAD / denominator;
    }

    /// @dev Largest one-step fall in the path as a WAD fraction, and the step (index of the lower price).
    function _worstFall() internal pure returns (uint256 worst, uint256 at) {
        uint256[48] memory p = _prices();
        for (uint256 i = 1; i < 48; ++i) {
            if (p[i] < p[i - 1]) {
                uint256 fall = (p[i - 1] - p[i]) * WAD / p[i - 1];
                if (fall > worst) (worst, at) = (fall, i);
            }
        }
    }

    // -------------------------------------------------------------- the data

    /// @notice The embedded series matches the source file's opening and closing points and the worst
    ///         hourly fall is the one the scenario is known for (0.0121 to 0.01004, about 17%).
    function test_Data_SeriesEndpointsAndWorstHourlyFall() public pure {
        uint256[48] memory p = _prices();
        assertEq(p[0], 0.01252e18);
        assertEq(p[47], 0.00946e18);
        (uint256 worst, uint256 at) = _worstFall();
        assertEq(at, 39);
        assertEq(p[38], 0.0121e18);
        assertEq(p[39], 0.01004e18);
        // 1 - 0.01004 / 0.0121 = 0.170247...
        assertEq(worst, (0.0121e18 - 0.01004e18) * WAD / 0.0121e18);
        assertGt(worst, 0.17e18);
        assertLt(worst, 0.1703e18);
    }

    /// @notice The derived bound per multiplier. 2x to 5x survive the worst hourly fall by derivation;
    ///         6x does not (the bound is below the fall), which is why its outcome is logged only.
    function test_Bound_DerivedPerMultiplierAgainstTheWorstFall() public {
        (uint256 worst,) = _worstFall();
        emit log_named_decimal_uint("worst hourly fall in the path", worst, 18);
        for (uint256 i; i < POSITIONS; ++i) {
            uint256 bound = _survivableFall(_multiplier(i), SALE_COST_WAD);
            emit log_named_uint("multiplier", i + 2);
            emit log_named_decimal_uint("  survivable fall f* (c = 35 bps, band 5%, repeat sales included)", bound, 18);
            emit log_named_decimal_uint(
                "  survivable fall f* with no sale cost  ", _survivableFall(_multiplier(i), 0), 18
            );
            if (i + 2 <= 5) assertGt(bound, worst, "bound proves survival of the worst hour");
        }
        // The derivation does not cover 6x: its bound is below the worst fall.
        assertLt(_survivableFall(6e18, SALE_COST_WAD), worst);
        // Sanity: the bound is the cost-free 1 / ((1 + b) * m) when there is no sale cost.
        assertApproxEqAbs(_survivableFall(4e18, 0), WAD * BPS / (4 * (BPS + BAND_BPS)), 1);
    }

    // ------------------------------------------------------------ the replay

    function _replay() internal returns (Run[POSITIONS] memory runs) {
        uint256[48] memory prices = _prices();
        _setPrice(prices[0]);
        assertEq(
            _spot() >= prices[0] && _spot() < prices[0] + prices[0] / 1e9, true, "pool starts at the opening price"
        );

        for (uint256 i; i < POSITIONS; ++i) {
            accounts[i] = makeAddr(string.concat("pos", vm.toString(i + 2), "x"));
            _open(accounts[i], DEPOSIT, FLOOR_90, _multiplier(i));
            runs[i].minHeadroomBeforeTrade = type(int256).max;
            runs[i].minHeadroomAfterTrade = type(int256).max;
            runs[i].alwaysInsideBand = true;
        }

        (, uint256 worstAt) = _worstFall();
        for (uint256 t = 1; t < 48; ++t) {
            _setPrice(prices[t]);
            assertEq(_twap(), _spot(), "valuation price equals the close");

            for (uint256 i; i < POSITIONS; ++i) {
                IVestroiaVault.Status memory s = vault.statusOf(accounts[i]);
                int256 headroom = int256(s.value) - int256(s.floor);
                if (headroom < runs[i].minHeadroomBeforeTrade) runs[i].minHeadroomBeforeTrade = headroom;
                if (t == worstAt) runs[i].headroomBeforeWorstHour = headroom;
            }

            // The keeper polls again until nothing is pending. The TWAP cannot change inside a block,
            // so a repeat pass only finishes what the earlier pass left over (see maxPasses below).
            uint256 passes;
            address[] memory due = vault.accountsPending(0, 100);
            while (due.length != 0 && passes < 10) {
                ++passes;
                vm.recordLogs();
                vm.prank(keeper);
                vault.rebalanceMany(due);
                Vm.Log[] memory logs = vm.getRecordedLogs();
                _account(runs, logs);
                due = vault.accountsPending(0, 100);
                if (passes == 1) {
                    for (uint256 k; k < due.length; ++k) {
                        ++runs[_indexOf(due[k])].stepsNeedingASecondPass;
                    }
                }
            }
            assertEq(due.length, 0, "keeper converged");
            if (passes > maxPasses) maxPasses = passes;

            for (uint256 i; i < POSITIONS; ++i) {
                IVestroiaVault.Status memory s = vault.statusOf(accounts[i]);
                int256 headroom = int256(s.value) - int256(s.floor);
                if (headroom < runs[i].minHeadroomAfterTrade) runs[i].minHeadroomAfterTrade = headroom;
                if (s.action != IVestroiaVault.Action.None) runs[i].alwaysInsideBand = false;
                if (t == worstAt) runs[i].headroomAfterWorstHour = headroom;
            }
        }

        for (uint256 i; i < POSITIONS; ++i) {
            IVestroiaVault.Status memory s = vault.statusOf(accounts[i]);
            runs[i].finalValue = s.value;
            runs[i].finalFloor = s.floor;
        }
    }

    function _account(Run[POSITIONS] memory runs, Vm.Log[] memory logs) internal view {
        VaultEvents.Trade[] memory trades = VaultEvents.trades(logs);
        for (uint256 k; k < trades.length; ++k) {
            uint256 i = _indexOf(trades[k].account);
            ++runs[i].keeperTrades;
            if (trades[k].action == IVestroiaVault.Action.SellRisk) {
                uint256 atTwap = CppiMath.toSafe(trades[k].amountIn, trades[k].priceWad, PRICE_SCALE);
                uint256 cost = (atTwap - trades[k].amountOut) * WAD / atTwap;
                if (cost > runs[i].maxSaleCostWad) runs[i].maxSaleCostWad = cost;
            }
        }
        for (uint256 j; j < logs.length; ++j) {
            if (logs[j].topics[0] == IVestroiaVault.FloorBreached.selector) {
                ++runs[_indexOf(address(uint160(uint256(logs[j].topics[1]))))].floorBreachedEvents;
            }
        }
    }

    function _indexOf(address account) internal view returns (uint256) {
        for (uint256 i; i < POSITIONS; ++i) {
            if (accounts[i] == account) return i;
        }
        revert("unknown account");
    }

    /// @notice The replay. Asserted only where the derivation proves it: 2x, 3x, 4x and 5x keep their
    ///         value above the floor through every step, with every sale costing less than the cost
    ///         the bound assumes and every position inside its band after each keeper pass (the two
    ///         premises of the derivation). 6x is not proven, so its outcome is logged, not asserted.
    function test_Replay_UnlockDay_ProvenMultipliersKeepTheirFloorAndSixXIsLogged() public {
        Run[POSITIONS] memory runs = _replay();
        uint256[48] memory prices = _prices();
        (uint256 worst,) = _worstFall();

        emit log_string("multiplier | final value | floor | min value-floor before trade | after trade | keeper trades | hold risk asset");
        for (uint256 i; i < POSITIONS; ++i) {
            uint256 hold = DEPOSIT * prices[47] / prices[0];
            emit log_named_uint("multiplier", i + 2);
            emit log_named_decimal_uint("  final value (USD)", runs[i].finalValue, 6);
            emit log_named_decimal_uint("  floor (USD)", runs[i].finalFloor, 6);
            emit log_named_decimal_int(
                "  lowest value over floor, right after a price step (USD)", runs[i].minHeadroomBeforeTrade, 6
            );
            emit log_named_decimal_int(
                "  lowest value over floor, after the keeper (USD)", runs[i].minHeadroomAfterTrade, 6
            );
            emit log_named_uint("  rebalances by the keeper (opening purchase not counted)", runs[i].keeperTrades);
            emit log_named_uint("  FloorBreached events", runs[i].floorBreachedEvents);
            emit log_named_decimal_int(
                "  value - floor right after the 17% hour, before trading (USD)", runs[i].headroomBeforeWorstHour, 6
            );
            emit log_named_decimal_int(
                "  value - floor after the keeper in that hour (USD)", runs[i].headroomAfterWorstHour, 6
            );
            emit log_named_uint(
                "  price steps where one pass left the position outside its band", runs[i].stepsNeedingASecondPass
            );
            emit log_named_decimal_uint(
                "  worst sale cost against the TWAP value (bps)", runs[i].maxSaleCostWad * BPS, 18
            );
            emit log_named_string("  always inside the band after the keeper", runs[i].alwaysInsideBand ? "yes" : "no");
            emit log_named_decimal_uint("  holding the risk asset instead (USD, no fee)", hold, 6);
            emit log_named_decimal_uint(
                "  survivable fall f* from the derivation", _survivableFall(_multiplier(i), SALE_COST_WAD), 18
            );
        }
        emit log_named_decimal_uint("worst hourly fall", worst, 18);
        emit log_named_uint("most keeper passes one price step needed", maxPasses);

        for (uint256 i; i < 4; ++i) {
            // Premises of the derivation, then its conclusion.
            assertLe(runs[i].maxSaleCostWad, SALE_COST_WAD, "premise: every sale costs less than the assumed 35 bps");
            assertTrue(runs[i].alwaysInsideBand, "premise: inside the band after each keeper pass");
            assertGt(_survivableFall(_multiplier(i), SALE_COST_WAD), worst, "derivation covers the worst fall");
            assertGe(runs[i].minHeadroomBeforeTrade, 0, "value stayed above the floor before the sale");
            assertGe(runs[i].minHeadroomAfterTrade, 0, "value stayed above the floor after the sale");
            assertEq(runs[i].floorBreachedEvents, 0);
            assertGe(runs[i].finalValue, runs[i].finalFloor);
        }
    }
}
