// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";
import { Vm } from "forge-std/Vm.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { PoolFixture } from "../utils/PoolFixture.sol";
import { VaultEvents } from "../integration/VaultEvents.sol";

/// @notice Tests that document where the design stops protecting. Each test name and comment states
///         one limit. Reference position unless stated: 100 USD, 90% floor, 4x, 10-block TWAP window,
///         500 bps band (relative to the target), 200 bps execution bound, 30 bps pool fee.
/// @dev Notation used in the derivations: S = safe balance, R = risk balance, F = floor, p = TWAP
///      price, E = R*p (exposure), V = S + E, C = V - F (cushion), m = multiplier, f = fall of p,
///      c = cost of a sale as a fraction of its value (pool fee plus price impact).
contract FloorLimitsTest is PoolFixture {
    /// @dev A part per million of price: the margin used to put a test price clearly on one side of
    ///      an exactly derived threshold. The pool's swap granularity moves the price by about one
    ///      part in 1e17 (one wei of the risk asset), so the realised price differs from the target
    ///      by far less than this margin.
    uint256 internal constant PPM = 1e12; // 1e-6 as a WAD fraction

    // ------------------------------------------------------------- helpers

    /// @dev Rebalance until nothing is pending. A sale lowers the cushion by its cost, which lowers
    ///      the target, so a large sale can leave the position slightly outside its band and a
    ///      second call finishes the job (see test_Limit_OneSaleCanLeaveThePositionOutsideItsBand).
    function _converge(address account) internal returns (uint256 passes) {
        while (vault.needsRebalance(account) && passes < 10) {
            vm.prank(keeper);
            vault.rebalance(account);
            ++passes;
        }
        assertFalse(vault.needsRebalance(account), "keeper converged");
    }

    function _headroom(address account) internal view returns (int256) {
        IVestroiaVault.Status memory s = vault.statusOf(account);
        return int256(s.value) - int256(s.floor);
    }

    /// @dev The two thresholds for the fall of the valuation price, for a position that is at rest
    ///      at the current TWAP:
    ///        fBreak: the fall at which V = F before any trade. V falls by f*E, so f = C/E.
    ///        fHold: the largest fall after which the sale to the new target still ends at V >= F.
    ///               After the fall C1 = C - f*E and E1 = E*(1 - f); the target is m*C1 and the sale
    ///               S1 = E1 - m*C1 = (E - m*C) + f*E*(m - 1) costs c_eff * S1, where
    ///               c_eff = c / (1 - m*c) adds the repeat sales a sale can trigger (the fee lowers
    ///               the cushion, which lowers the target again). V >= F afterwards iff
    ///               C - f*E - c_eff*S1 >= 0, i.e.
    ///               f <= (C - c_eff*(E - m*C)) / (E * (1 + c_eff*(m - 1))).
    ///        c is bounded by the pool fee plus the impact of selling the WHOLE risk balance:
    ///        impact <= R / reserveRisk (a sale of r into a reserve of x moves the output by less
    ///        than r/x), and the reserve only grows when the price falls, so the reserve before the
    ///        fall is a safe (small) denominator. Both bounds are conservative by construction.
    function _thresholds(address account) internal view returns (uint256 fHold, uint256 fBreak) {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        uint256 e = CppiMath.toSafe(p.riskBalance, _twap(), PRICE_SCALE);
        uint256 cushion = p.safeBalance + e - p.floor;
        uint256 m = p.multiplierWad;
        uint256 mc = cushion * m / WAD;
        require(e >= mc, "thresholds: exposure below the target");

        (uint256 reserveRisk,) = pool.getReserves();
        uint256 c = uint256(_poolFeeBps()) * WAD / BPS + uint256(p.riskBalance) * WAD / reserveRisk;
        uint256 cEff = c * WAD / (WAD - c * m / WAD);

        uint256 numerator = cushion * WAD - cEff * (e - mc);
        uint256 denominator = e * (WAD + cEff * (m - WAD) / WAD) / WAD;
        fHold = numerator / denominator;
        fBreak = cushion * WAD / e;
    }

    /// @dev The valuation price at which V == F for the position, as a real number: V < F exactly
    ///      when p < (F - S) * priceScale / R. Rounded up to a whole price unit.
    function _breakEvenPrice(address account) internal view returns (uint256) {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        return Math.mulDiv(p.floor - p.safeBalance, PRICE_SCALE, p.riskBalance, Math.Rounding.Ceil);
    }

    // ---------------------------------------------------- gap larger than the bound

    /// @notice LIMIT 1: the floor survives a price gap only up to about 1/m. A 4x position loses its
    ///         whole cushion when the price falls by C/E (24.8% here, a little under 1/4 because the
    ///         opening purchase paid its fee out of the cushion). Beyond that, the position is below
    ///         its floor BEFORE anyone can trade, the next rebalance sells everything and reports
    ///         `FloorBreached`: the loss is realised, not prevented.
    function test_Limit_GapBeyondTheFloorDistanceBreachesBeforeAnyRebalance() public {
        _open(alice, 100 * USD);
        _advance(TWAP_WINDOW);
        IVestroiaVault.Position memory opened = vault.positionOf(alice);
        uint256 p0 = _twap();
        (uint256 fHold, uint256 fBreak) = _thresholds(alice);
        emit log_named_decimal_uint("fall that exhausts the cushion (C/E)", fBreak, 18);
        assertLt(fBreak, 0.25e18, "just under 1/m: the purchase fee came out of the cushion");

        // Price just below the exact break-even price: V < F by construction.
        uint256 breakEven = _breakEvenPrice(alice);
        {
            // The break-even price and C/E agree up to the rounding of E and C to whole raw units
            // (1e-6 USD each): the relative error of C/E is at most 1/C + 1/E.
            IVestroiaVault.Status memory s0 = vault.statusOf(alice);
            uint256 tolerance = fBreak * (WAD / s0.cushion + WAD / s0.exposure) / WAD + 1;
            assertApproxEqAbs(
                Math.mulDiv(breakEven, WAD, p0), WAD - fBreak, tolerance, "break-even price is the fall C/E"
            );
        }
        _setPrice(breakEven - breakEven * PPM / WAD);
        assertEq(_twap(), _spot());

        IVestroiaVault.Status memory status = vault.statusOf(alice);
        assertTrue(status.floorBreached, "floor breached with no trade possible in between");
        assertLt(status.value, status.floor);
        assertEq(status.cushion, 0);
        assertEq(status.targetExposure, 0, "nothing is allowed to stay at risk");
        assertEq(uint8(status.action), uint8(IVestroiaVault.Action.SellRisk));
        assertEq(status.amountIn, opened.riskBalance, "everything is to be sold");
        assertTrue(vault.needsRebalance(alice));
        emit log_named_decimal_uint("value before the sale (USD)", status.value, 6);
        emit log_named_decimal_uint("floor (USD)", status.floor, 6);
        assertGt(fBreak, fHold, "the cost-inclusive bound sits below the break-even fall");

        vm.expectEmit(true, false, false, true, address(vault));
        emit IVestroiaVault.FloorBreached(alice, status.value, status.floor);
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Position memory after_ = vault.positionOf(alice);
        assertEq(after_.riskBalance, 0, "sold everything");
        assertLt(after_.safeBalance, after_.floor, "and the realised value is below the floor");
        emit log_named_decimal_uint("value realised after selling everything (USD)", after_.safeBalance, 6);
        assertFalse(vault.needsRebalance(alice));
    }

    /// @notice LIMIT 2: a gap inside the cost-inclusive bound holds. For this position the bound is
    ///         `fHold` (derivation on `_thresholds`); a fall of exactly that size leaves the value at
    ///         or above the floor after the sale. The test price is the bound rounded UP (a smaller
    ///         fall), and the bound itself is conservative (c includes the impact of selling the
    ///         whole risk balance), so the realised price, which can undershoot the target by one
    ///         wei-sized swap step (about 1e-17 of the price), cannot cross it.
    function test_Limit_GapJustInsideTheCostInclusiveBoundHolds() public {
        _open(alice, 100 * USD);
        _advance(TWAP_WINDOW);
        uint256 p0 = _twap();
        (uint256 fHold, uint256 fBreak) = _thresholds(alice);
        emit log_named_decimal_uint("fall the floor survives incl. sale cost", fHold, 18);
        emit log_named_decimal_uint("fall that exhausts the cushion", fBreak, 18);
        assertLt(fHold, fBreak);

        _setPrice(Math.mulDiv(p0, WAD - fHold, WAD, Math.Rounding.Ceil));
        IVestroiaVault.Status memory before_ = vault.statusOf(alice);
        assertFalse(before_.floorBreached, "not breached by the gap itself");
        emit log_named_decimal_int(
            "value over floor right after the gap (USD)", int256(before_.value) - int256(before_.floor), 6
        );

        vm.recordLogs();
        uint256 passes = _converge(alice);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        // The log recorded by the keeper's passes holds no breach report.
        assertEq(VaultEvents.count(logs, IVestroiaVault.FloorBreached.selector), 0);

        IVestroiaVault.Status memory after_ = vault.statusOf(alice);
        assertGe(after_.value, after_.floor, "floor held through the gap and the sale");
        emit log_named_uint("rebalance passes needed", passes);
        emit log_named_decimal_int(
            "value over floor after the sale (USD)", int256(after_.value) - int256(after_.floor), 6
        );
    }

    /// @notice LIMIT 3: between the two thresholds the gap alone does not breach the floor, yet the
    ///         position still ends below it, because the sale that follows costs fee and impact out
    ///         of a cushion that is already almost gone. Here the price is one part per million above
    ///         the break-even price: the cushion is about 0.00003 USD and the sale costs about 0.09
    ///         USD (0.3% of roughly 30 USD sold).
    function test_Limit_GapBetweenTheBoundsEndsBelowTheFloorThroughTheSaleCost() public {
        _open(alice, 100 * USD);
        _advance(TWAP_WINDOW);
        uint256 breakEven = _breakEvenPrice(alice);

        _setPrice(breakEven + breakEven * PPM / WAD);
        IVestroiaVault.Status memory before_ = vault.statusOf(alice);
        assertFalse(before_.floorBreached, "the gap alone did not breach the floor");
        assertLt(before_.cushion, 100, "less than 0.0001 USD of cushion left");
        assertGt(before_.exposure, 29 * USD, "and about 30 USD still exposed");

        _converge(alice);
        IVestroiaVault.Status memory after_ = vault.statusOf(alice);
        // Cost of selling ~30 USD at a 0.30% fee is ~0.09 USD, far above the cushion.
        assertLt(after_.value, after_.floor, "the sale cost took the position below its floor");
        emit log_named_decimal_uint("shortfall below the floor after the sale (USD)", after_.floor - after_.value, 6);
    }

    /// @notice LIMIT 4: one rebalance does not always leave a position inside its band. The sale's
    ///         fee lowers the cushion, so the new target is lower than the exposure the sale was
    ///         sized for; when the cushion is nearly gone the leftover exceeds the 5% band and
    ///         another rebalance is due in the same block. A keeper that calls once per block leaves
    ///         the position over-exposed for one more block.
    function test_Limit_OneSaleCanLeaveThePositionOutsideItsBand() public {
        _open(alice, 100 * USD);
        _setPrice(_shifted(P0, -2200)); // 22% fall: cushion drops from ~9.9 to ~1.1 USD

        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));
        IVestroiaVault.Status memory afterOneSale = vault.statusOf(alice);
        // Excess left after one sale is about m*c times the amount sold, over a target of
        // about 4 * 1.1 USD: 4 * 0.3% * 26 USD = 0.31 USD, about 7% of the target (band: 5%).
        assertEq(uint8(afterOneSale.action), uint8(IVestroiaVault.Action.SellRisk));
        assertGe(
            (afterOneSale.exposure - afterOneSale.targetExposure) * BPS, uint256(BAND_BPS) * afterOneSale.targetExposure
        );
        assertTrue(vault.needsRebalance(alice));

        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));
        assertEq(uint8(vault.statusOf(alice).action), uint8(IVestroiaVault.Action.None));
    }

    // ------------------------------------------------------------ no keeper

    /// @notice LIMIT 5: the protection is only as good as the rebalancing. Two identical positions
    ///         go through the same eight falls of 5%; one is rebalanced after every fall, the other
    ///         never. The rebalanced one stays above its floor throughout (each step is a fall of 5%,
    ///         far below the 23.5% bound for a 4x position at 5% band). The other one, which still
    ///         shows `needsRebalance == true` at every step, ends below its floor: its exposure of
    ///         about 40 USD loses 33.7% (1 - 0.95^8) = 13.5 USD against a cushion of 9.9 USD.
    function test_Limit_WithoutAKeeperThereIsNoProtection() public {
        _open(alice, 100 * USD); // rebalanced after every stage
        _open(bob, 100 * USD); // never rebalanced
        uint256 bobOpenBlock = block.number;
        uint256 price = _spot();
        uint256 bobBreachStage;

        for (uint256 stage = 1; stage <= 8; ++stage) {
            price = _shifted(price, -500);
            _setPrice(price);

            assertTrue(vault.needsRebalance(bob), "bob needs a rebalance and nobody calls it");
            _converge(alice);

            assertGe(_headroom(alice), 0, "the rebalanced position stays above its floor");
            if (bobBreachStage == 0 && _headroom(bob) < 0) bobBreachStage = stage;
        }

        emit log_named_uint("stage at which the unrebalanced position fell below its floor", bobBreachStage);
        emit log_named_decimal_uint("rebalanced position value (USD)", vault.statusOf(alice).value, 6);
        emit log_named_decimal_uint("unrebalanced position value (USD)", vault.statusOf(bob).value, 6);
        emit log_named_decimal_uint("floor (USD)", vault.statusOf(bob).floor, 6);

        assertTrue(vault.statusOf(bob).floorBreached, "no keeper, no protection");
        assertEq(bobBreachStage, 6, "0.95^6 = 0.735 < 1 - C/E = 0.752 > 0.95^5 = 0.774");
        assertEq(vault.positionOf(bob).lastRebalanceBlock, bobOpenBlock, "bob was never rebalanced after opening");
        assertGt(vault.positionOf(alice).lastRebalanceBlock, bobOpenBlock);
    }

    // ------------------------------------------------------------ cash lock

    /// @notice LIMIT 6: once the cushion is gone the position is all cash and a rally does not help.
    ///         The target exposure is `multiplier * cushion` and the cushion is zero while the value
    ///         is below the floor, so the position stays in the safe asset however far the price
    ///         rises. Only a deposit that lifts the value above the (raised) floor helps: a deposit d
    ///         adds d to the value and d * 90% to the floor, so it adds only 10% of d to the cushion
    ///         and has to be larger than the shortfall divided by that 10% before any risk is bought.
    function test_Limit_CashLockAfterTheCushionIsGoneARallyDoesNotHelpUntilTheOwnerDeposits() public {
        _open(alice, 100 * USD);
        _setPrice(_shifted(P0, -3000)); // a 30% gap: beyond the 24.8% the position can bear
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));
        uint256 locked = vault.positionOf(alice).safeBalance;
        assertEq(vault.positionOf(alice).riskBalance, 0);
        assertLt(locked, vault.positionOf(alice).floor);

        // The price more than doubles from the low (0.014 to 0.04).
        _setPrice(_shifted(P0, 10_000));
        IVestroiaVault.Status memory status = vault.statusOf(alice);
        assertEq(status.exposure, 0);
        assertEq(status.targetExposure, 0, "no cushion, no exposure");
        assertFalse(vault.needsRebalance(alice), "nothing to do");
        assertEq(vault.positionOf(alice).safeBalance, locked, "the rally changed nothing");
        assertEq(vault.positionOf(alice).riskBalance, 0);

        // Shortfall and the deposit that closes it: d * (1 - 90%) > floor - safe.
        uint256 shortfall = vault.positionOf(alice).floor - locked;
        uint256 needed = shortfall * BPS / (BPS - FLOOR_90);
        emit log_named_decimal_uint("shortfall below the floor (USD)", shortfall, 6);
        emit log_named_decimal_uint("deposit that makes the cushion positive (USD)", needed, 6);

        _fund(alice, 10 * needed);
        vm.prank(alice);
        vault.deposit(needed / 2);
        assertEq(vault.positionOf(alice).riskBalance, 0, "half of that deposit buys no exposure");
        assertEq(vault.statusOf(alice).cushion, 0);

        vm.prank(alice);
        vault.deposit(needed * 2);
        assertGt(vault.positionOf(alice).riskBalance, 0, "a large enough deposit re-opens the exposure");
        assertGt(vault.statusOf(alice).cushion, 0);
        emit log_named_decimal_uint("exposure after the deposits (USD)", vault.statusOf(alice).exposure, 6);
    }

    // ------------------------------------------------------- valuation lag

    /// @notice LIMIT 7: the vault sees a fall late. A 20% fall completes inside one block; with the
    ///         last observation 10 blocks earlier, the TWAP j blocks later is
    ///         (10 * oldPrice + j * newPrice) / (10 + j) for j below the window, and jumps to the new
    ///         price at j = 10 (the anchor then moves onto the observation the fall wrote). From
    ///         j = 1 the position is due to sell at that TWAP, but the pool quote (0.8 of the old
    ///         price, less fee) is below 98% of the TWAP value for every j < 10: the sale defers. So
    ///         the vault cannot act for exactly `twapWindow` blocks, and carries the whole fall.
    function test_Limit_ValuationLagTheVaultActsOnlyAFullWindowAfterAFall() public {
        _open(alice, 100 * USD);
        _advance(TWAP_WINDOW); // the opening trade is the last observation, 10 blocks back
        uint256 oldPrice = _spot();
        IVestroiaVault.Position memory p = vault.positionOf(alice);

        _moveSpotTo(_shifted(oldPrice, -2000));
        uint256 newPrice = _spot();
        uint256 lagBlocks = type(uint256).max;

        for (uint256 j; j <= TWAP_WINDOW; ++j) {
            if (j != 0) _advance(1);
            uint256 expected = j < TWAP_WINDOW ? (TWAP_WINDOW * oldPrice + j * newPrice) / (TWAP_WINDOW + j) : newPrice;
            assertEq(_twap(), expected, "TWAP follows the closed form");

            CppiMath.Plan memory plan = CppiMath.plan(
                p.safeBalance, p.riskBalance, p.floor, p.multiplierWad, BAND_BPS, expected, PRICE_SCALE
            );
            IVestroiaVault.Status memory status = vault.statusOf(alice);
            assertEq(uint8(status.action), uint8(plan.action));
            bool due = vault.needsRebalance(alice);
            if (due && lagBlocks == type(uint256).max) lagBlocks = j;

            emit log_named_uint("blocks since the fall", j);
            emit log_named_decimal_uint("  TWAP (price)", _twap(), 18);
            emit log_named_decimal_uint("  value at TWAP (USD)", _value(alice), 6);
            emit log_named_decimal_uint("  value at spot (USD)", _valueAtSpot(alice), 6);
            emit log_named_string("  sale wanted", status.action == IVestroiaVault.Action.SellRisk ? "yes" : "no");
            emit log_named_string("  sale executable", due ? "yes" : "no");
            if (j < TWAP_WINDOW) assertFalse(due, "deferred: the quote is far below the TWAP bound");
        }
        assertEq(lagBlocks, TWAP_WINDOW, "the vault can act only a full window after the fall");
        emit log_named_uint("lag in blocks between the fall and the earliest executable sale", lagBlocks);

        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));
    }

    // -------------------------------------------------------- volatility drag

    /// @notice LIMIT 8: a rebalanced CPPI position pays for every swing, even a round trip. The price
    ///         falls 10% and returns to where it started, five times; each time the position sells
    ///         low and buys back high. Logged per cycle for 2x, 4x and 6x (pool fee 30 bps, so the
    ///         loss includes fees; the fee-free closed form is checked in FloorLimitsNoFeeTest).
    function test_Limit_VolatilityDragARoundTripPriceEndsLowerForARebalancedPosition() public {
        _dragRun(2);
        _dragRun(4);
        _dragRun(6);
    }

    function _dragRun(uint256 multiple) internal {
        address account = makeAddr(string.concat("drag", vm.toString(multiple)));
        // forge-lint: disable-next-line(unsafe-typecast)
        _open(account, 100 * USD, FLOOR_90, uint64(multiple * 1e18)); // multiple <= 6, far below 2^64
        _advance(TWAP_WINDOW);
        uint256 startPrice = _twap();
        uint256 startValue = _value(account);
        uint256 previous = startValue;

        emit log_named_uint("multiplier", multiple);
        emit log_named_decimal_uint("  start value (USD)", startValue, 6);
        for (uint256 cycle = 1; cycle <= 5; ++cycle) {
            _setPrice(_shifted(startPrice, -1000));
            _converge(account);
            _setPrice(startPrice);
            _converge(account);

            uint256 value = _value(account);
            assertLt(value, previous, "a round trip must cost the position value");
            emit log_named_decimal_uint("  loss in this cycle (USD)", previous - value, 6);
            previous = value;
        }
        emit log_named_decimal_uint("  value after 5 cycles at the start price (USD)", previous, 6);
        emit log_named_decimal_uint("  loss per cycle, average (USD)", (startValue - previous) / 5, 6);
        emit log_named_decimal_uint(
            "  total loss as share of start value (bps)", (startValue - previous) * BPS * 1e18 / startValue, 18
        );
        emit log_named_string("  still above the floor", previous >= vault.positionOf(account).floor ? "yes" : "no");
    }
}

/// @notice Volatility drag with a fee-free pool, to separate the price-path cost from the fee cost.
/// @dev Closed form for a position at its target, with an exact fall f and return to the start price,
///      no fee and no impact: after the fall C1 = C0*(1 - m*f); the sale restores E = m*C1; the price
///      returns by 1/(1 - f), so C2 = C1 + m*C1*(1/(1 - f) - 1) = C0*(1 - m*f)*(1 - f + m*f)/(1 - f)
///      = C0*(1 - m*(m - 1)*f^2/(1 - f)). Per cycle the cushion shrinks by the factor
///      (1 - g) with g = m*(m - 1)*f^2/(1 - f); with f = 10%: 2x 2.22%, 4x 13.33%, 6x 33.33%.
contract FloorLimitsNoFeeTest is PoolFixture {
    function _poolFeeBps() internal pure override returns (uint16) {
        return 0;
    }

    /// @dev A pool a million times deeper than the default, so the price impact of a 100 USD
    ///      position (about 4e-11 of the reserve) is below the rounding of one raw unit and the
    ///      closed form, which ignores impact, applies.
    function _poolSeedSafe() internal pure override returns (uint256) {
        return 1_000_000_000_000 * USD;
    }

    /// @notice Rounding budget: a trade rounds its amounts to whole raw units (1e-6 USD), at most 2
    ///         units of error in the cushion per trade (one for the amount, one for the valuation).
    ///         The next trade re-sizes the exposure to m times the cushion, so an error e in the cushion
    ///         becomes m*e in the exposure, and a 10% swing turns that into 0.1*m*e of cushion error.
    ///         Per cycle (two trades) that is at most 2 * (2 + 0.2 * m) units, which for m >= 2 is
    ///         below 4 * m. Over `cycles` cycles the budget is 4 * m * cycles (generous: the
    ///         observed errors are 1 to 3 units in total).
    function test_Limit_VolatilityDragFeeFreeMatchesTheClosedForm() public {
        uint256[3] memory multiples = [uint256(2), 4, 6];
        uint256 cycles = 5;
        uint256 f = 0.1e18;
        for (uint256 q; q < 3; ++q) {
            uint256 m = multiples[q];
            address account = makeAddr(string.concat("nofee", vm.toString(m)));
            // forge-lint: disable-next-line(unsafe-typecast)
            _open(account, 100 * USD, FLOOR_90, uint64(m * 1e18)); // m <= 6, far below 2^64
            // Put the valuation price back on the opening price (the purchase's own impact moved
            // it), so the position is valued where it was sized.
            _setPrice(P0);
            uint256 startPrice = _twap();
            uint256 cushion0 = _value(account) - vault.positionOf(account).floor;
            assertApproxEqAbs(cushion0, 10 * USD, 2, "no fee: the cushion is 10 USD");
            assertApproxEqAbs(_exposure(account), m * cushion0, 2 * m, "and the exposure m times it");

            uint256 shrink = WAD - m * (m - 1) * f * f / (WAD - f); // (1 - g) as a WAD factor
            uint256 expectedCushion = cushion0;
            for (uint256 cycle = 1; cycle <= cycles; ++cycle) {
                _setPrice(_shifted(startPrice, -1000));
                _converge(account);
                _setPrice(startPrice);
                _converge(account);
                expectedCushion = expectedCushion * shrink / WAD;
            }
            uint256 cushion = _value(account) - vault.positionOf(account).floor;
            emit log_named_uint("multiplier", m);
            emit log_named_decimal_uint("  cushion after 5 round trips (USD)", cushion, 6);
            emit log_named_decimal_uint("  closed form (USD)", expectedCushion, 6);
            emit log_named_decimal_uint("  loss per cycle, average (USD)", (cushion0 - cushion) / cycles, 6);
            assertApproxEqAbs(cushion, expectedCushion, 4 * m * cycles, "closed form within the rounding budget");
        }
    }

    function _converge(address account) internal {
        uint256 passes;
        while (vault.needsRebalance(account) && passes < 10) {
            vm.prank(keeper);
            vault.rebalance(account);
            ++passes;
        }
    }
}
