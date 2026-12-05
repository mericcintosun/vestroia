// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { VaultFixture } from "../utils/VaultFixture.sol";
import { CppiBounds } from "./CppiBounds.sol";

/// @notice Properties of the vault against the scripted market (VaultFixture: 18-decimal risk
///         asset, 6-decimal safe asset, 5% band, 2% max deviation, floors 50% to 99%, 1x to 6x).
///         The market fills any size at its spot price less its fee and mints the output, so the
///         vault's own rules are tested without pool mechanics.
contract VestroiaVaultFuzzTest is VaultFixture {
    uint256 private constant BAND_BPS = 500;
    uint256 private constant MAX_DEVIATION_BPS = 200;
    uint256 private constant MIN_FLOOR_BPS = 5000;
    uint256 private constant MAX_FLOOR_BPS = 9900;
    uint256 private constant MIN_MULTIPLIER = 1e18;
    uint256 private constant MAX_MULTIPLIER = 6e18;
    uint256 private constant MAX_FEE_BPS = 100;

    /// @dev Rounding allowance of the floor-survival test, in raw safe units (1e-6 USD).
    ///      CppiBounds is exact arithmetic; the contract and the market round in integer units.
    ///      Per rebalance step the position can lose, beyond the fee the bound already charges:
    ///      - the market's floor on the gross output of a trade (< 1 unit; for a purchase < 1 raw
    ///        risk unit, worth < 1 safe unit because the path keeps price < priceScale),
    ///      - the market's floor on the fee deduction (< 1 unit),
    ///      - the floored valuation the band decision is made on (the exposure may sit up to 1 unit
    ///        above the band edge without a trade; the next fall r < 1 costs < 1 unit more).
    ///      Every other rounding in plan() goes the safe way (sales round up, the target rounds
    ///      down). So 3 units per step, open included. Once per path: a sale whose output rounds
    ///      to zero is deferred (ZeroOutput) and strands an exposure below 2 units (gross <= 1 unit
    ///      at a fee <= 1%), and the value read here is itself floored (1 unit): 3 units.
    uint256 private constant DUST_PER_STEP = 3;
    uint256 private constant DUST_ONCE = 3;

    /// @dev Price domain of a path: six orders of magnitude either side of P0. The scripted market
    ///      mints its output, so this keeps every balance far inside uint128 for deposits up to
    ///      1e7 USD (a purchase at P_MIN gets 1e13 * 1e30 / 2e10 = 5e32 raw risk units) and one raw
    ///      risk unit worth less than one raw safe unit (P_MAX = 2e22 < priceScale), which the dust
    ///      allowance relies on. Falls are clamped at P_MIN, which only makes them smaller.
    uint256 private constant P_MIN = P0 / 1e6;
    uint256 private constant P_MAX = P0 * 1e6;
    /// @dev Rises are not limited by the survival bound; +100% per step only bounds the range.
    uint256 private constant MAX_RISE_WAD = 1e18;

    address internal carol = makeAddr("carol");
    address internal stranger = makeAddr("stranger");

    // Ghost model of the accounting run.
    struct Expected {
        bool open;
        uint256 floor;
        uint256 principal;
        uint16 floorBps;
        uint64 multiplierWad;
    }

    mapping(address account => Expected) private _expected;
    address[3] private _accounts;

    function setUp() public override {
        super.setUp();
        _fund(carol, 1_000_000 * USD);
        _accounts = [alice, bob, carol];
    }

    // =============================================================================================
    // Floor survival
    // =============================================================================================

    /// @notice The central claim: a position whose price never falls by more than the path bound
    ///         between two rebalances ends every rebalance at or above its floor, up to dust.
    /// @dev The bound is CppiBounds.pathFallWad (derivation there): the band is measured against the
    ///      target, the fee is paid on the liquidation that follows the fall, and a sale leaves the
    ///      position re-targeted to its pre-fee cushion. Three steps in ten fall by exactly the
    ///      bound, three by less, four rise. TWAP == spot at every rebalance.
    function testFuzz_FloorSurvival_HoldsAlongAnyPathWithinTheFallBound(
        uint256 amount,
        uint256 floorBps,
        uint256 multiplierWad,
        uint256 feeBps,
        uint256 steps,
        uint256 seed
    ) public {
        amount = _bound(amount, USD, 10_000_000 * USD);
        floorBps = _bound(floorBps, MIN_FLOOR_BPS, MAX_FLOOR_BPS);
        multiplierWad = _bound(multiplierWad, MIN_MULTIPLIER, MAX_MULTIPLIER);
        feeBps = _bound(feeBps, 0, MAX_FEE_BPS);
        steps = _bound(steps, 1, 40);
        uint256 fallBound = CppiBounds.pathFallWad(multiplierWad, BAND_BPS, feeBps);

        market.setFeeBps(feeBps);
        _openWith(alice, amount, floorBps, multiplierWad);
        uint256 floor = vault.positionOf(alice).floor;
        assertGe(_value(alice) + DUST_PER_STEP + DUST_ONCE, floor, "below the floor after open");

        uint256 price = P0;
        for (uint256 i; i < steps; ++i) {
            price = _nextPrice(price, uint256(keccak256(abi.encode(seed, i))), fallBound);
            market.setPrice(price);
            vault.rebalance(alice);

            uint256 allowance = DUST_PER_STEP * (i + 2) + DUST_ONCE;
            assertGe(_value(alice) + allowance, floor, "floor breached beyond dust within the fall bound");
        }
    }

    /// @notice The limit, from the target. A position sitting at its target (just opened, so its
    ///         leverage on the cushion is about m) survives one fall up to breachFall(m), the fall
    ///         that the subsequent sale's fee turns into exactly zero cushion; about 1/m (25% at 4x)
    ///         without a fee. Any fall clearly beyond it ends below the floor. breachFall(m) sits
    ///         above the path bound: the difference is what the band and the fee overshoot of earlier
    ///         sales may already have used up.
    function testFuzz_FloorBound_OneFallBeyondTheBreachPointFromTargetBreaches(
        uint256 floorBps,
        uint256 multiplierWad,
        uint256 feeBps,
        uint256 marginBps
    ) public {
        floorBps = _bound(floorBps, MIN_FLOOR_BPS, MAX_FLOOR_BPS);
        // Above 1.25x so that the breach point plus the margin stays below a 100% fall.
        multiplierWad = _bound(multiplierWad, 1.25e18, MAX_MULTIPLIER);
        feeBps = _bound(feeBps, 0, MAX_FEE_BPS);
        // "Clearly beyond": 1 to 10 percentage points past the breach point.
        marginBps = _bound(marginBps, 100, 1000);

        market.setFeeBps(feeBps);
        _openWith(alice, 1000 * USD, floorBps, multiplierWad);
        IVestroiaVault.Status memory s = vault.statusOf(alice);
        uint256 breachFall = CppiBounds.breachFallWad(s.exposure, s.cushion, multiplierWad, feeBps);
        assertGe(breachFall, CppiBounds.pathFallWad(multiplierWad, BAND_BPS, feeBps), "breach point below the bound");

        uint256 fall = breachFall + marginBps * 1e14;
        market.setPrice(P0 - Math.mulDiv(P0, fall, WAD));
        vault.rebalance(alice);
        assertLt(_value(alice) + DUST_PER_STEP * 2 + DUST_ONCE, s.floor, "a fall past the breach point must breach");
    }

    /// @notice Without a fee the bound 1 / (m (1 + b)) is exact: a 4x position brought to the very
    ///         edge of its band (exposure 4.2 times its cushion) survives a fall of 1 / 4.2 = 23.81%
    ///         and breaches at 23.91%.
    function test_FloorBound_IsExactAtTheBandEdgeWithoutAFee() public {
        _open(alice, 100 * USD);
        // A 1.56% fall lifts the leverage from 4 to 4.1997, just inside the 5% band.
        uint256 edge = P0 - Math.mulDiv(P0, 156, BPS);
        market.setPrice(edge);
        assertFalse(vault.rebalance(alice), "still inside the band");
        IVestroiaVault.Status memory s = vault.statusOf(alice);
        assertGt(s.exposure * 10_000, s.cushion * 41_990, "leverage at the band edge");

        uint256 bound = CppiBounds.pathFallWad(MULT_4X, BAND_BPS, 0);
        assertEq(bound / 1e12, 238_095, "1 / 4.2");

        uint256 snapshot = vm.snapshotState();
        market.setPrice(edge - Math.mulDiv(edge, bound, WAD));
        vault.rebalance(alice);
        assertGe(_value(alice) + DUST_PER_STEP * 3 + DUST_ONCE, s.floor, "the bound itself is survived");

        vm.revertToState(snapshot);
        market.setPrice(edge - Math.mulDiv(edge, bound + 0.001e18, WAD));
        vault.rebalance(alice);
        assertLt(_value(alice) + 30_000, s.floor, "0.1 point past the bound breaches by about 0.04 USD");
    }

    /// @notice With a fee the path bound is tight too: at 4x, 90% and a 1% fee, falls of exactly the
    ///         path bound (16.88%) keep the floor however often they repeat, while falls two points
    ///         larger breach it on the fourth step, by about 6 USD on 100,000 USD.
    function test_FloorBound_PathBoundIsTightWithAFee() public {
        market.setFeeBps(100);
        _fund(alice, 100_000 * USD);
        _open(alice, 100_000 * USD);
        uint256 floor = vault.positionOf(alice).floor;
        uint256 bound = CppiBounds.pathFallWad(MULT_4X, BAND_BPS, 100);
        assertEq(bound / 1e14, 1688, "16.88%");

        uint256 snapshot = vm.snapshotState();
        uint256 price = P0;
        for (uint256 i; i < 12; ++i) {
            price -= Math.mulDiv(price, bound, WAD);
            market.setPrice(price);
            vault.rebalance(alice);
            assertGe(_value(alice) + DUST_PER_STEP * (i + 2) + DUST_ONCE, floor, "falls at the bound");
        }

        vm.revertToState(snapshot);
        price = P0;
        for (uint256 i; i < 4; ++i) {
            price -= Math.mulDiv(price, bound + 0.02e18, WAD);
            market.setPrice(price);
            vault.rebalance(alice);
        }
        assertLt(_value(alice) + 5 * USD, floor, "falls two points past the bound breach");
    }

    /// @notice Why the bound has to account for the path. At 4x, 90% and a 1% fee the single-fall
    ///         figure breachFall(m (1 + b)) is 23.07%. Two falls below it, 23.00% then 23.06%, breach
    ///         the floor by 0.26 USD on 100 USD: the sale after the earlier fall re-targets to the
    ///         cushion before its own fee, leaving the position at 1.5 times the band edge's leverage.
    function test_FloorBound_TwoFallsBelowTheSingleFallFigureBreachWithAFee() public {
        market.setFeeBps(100);
        _open(alice, 100 * USD);
        uint256 singleFall = CppiBounds.breachFallWad(4.2e18, 1e18, MULT_4X, 100);
        assertEq(singleFall / 1e14, 2306, "23.07% (rounded down)");

        uint256 price = P0 - Math.mulDiv(P0, 0.23e18, WAD);
        market.setPrice(price);
        assertTrue(vault.rebalance(alice), "the 23.00% fall sells");
        IVestroiaVault.Status memory s = vault.statusOf(alice);
        assertGt(s.exposure * 2, s.cushion * 4 * 105 * 3 / 100, "left at over 1.5x the band-edge leverage");

        price -= Math.mulDiv(price, 0.2306e18, WAD);
        market.setPrice(price);
        vault.rebalance(alice);
        assertLt(_value(alice) + 0.25e6, 90 * USD, "breach of about 0.26 USD");
    }

    // =============================================================================================
    // Accounting and isolation
    // =============================================================================================

    /// @notice Random owner actions of three accounts, keeper rebalances and price changes. After
    ///         every action: totals equal the sums over positions and the vault's balances; floor
    ///         and principal follow their formulas; the account set is exactly the open positions;
    ///         a full withdrawal deletes the position; accountsPending agrees with needsRebalance.
    function testFuzz_Accounting_TotalsFloorsAndAccountSetFollowEveryAction(uint256 seed) public {
        for (uint256 step; step < 32; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            _randomAction(rand);
            _assertAccounting(rand >> 200);
        }
    }

    /// @notice Nothing one account does (or a keeper does to it) changes another account's stored
    ///         position, compared field by field through the whole struct.
    function testFuzz_Isolation_AnActionNeverChangesAnotherPosition(uint256 seed) public {
        for (uint256 step; step < 32; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step, "isolation")));
            address actor = _accounts[rand % 3];
            bytes32[3] memory before = _positionHashes();
            _randomAction(rand);
            bytes32[3] memory afterwards = _positionHashes();
            for (uint256 i; i < 3; ++i) {
                if (_accounts[i] != actor) assertEq(afterwards[i], before[i], "another position changed");
            }
        }
    }

    // =============================================================================================
    // rebalance never reverts
    // =============================================================================================

    /// @notice rebalance() and rebalanceMany() return instead of reverting for open, closed and
    ///         unknown accounts at any TWAP in the path domain (six orders of magnitude either side
    ///         of P0, jumping anywhere in it from one step to the next), a spot price up to 50%
    ///         either side of that TWAP, and any market fee up to 100%; so do the views a keeper
    ///         relies on.
    /// @dev The spot range. This market mints its output at the spot price, so a spot far from the
    ///      TWAP pays the vault a windfall (the TWAP bound only stops executions WORSE than the
    ///      TWAP) that compounds step after step; with a spot 1e12 times the TWAP the balances pass
    ///      2^128 within a few steps and the uint128 bookkeeping reverts. No real market can pay
    ///      that: its output is bounded by its reserves, and a position's balance by the token's
    ///      supply. +-50% still covers every deferral (anything beyond -2%) and windfalls; 24 steps
    ///      of 1.5x keep every balance below 2^128 (1e13 * 1.5^24 * 5e19 < 1e38).
    ///      A TWAP of exactly 0 is outside the domain and is reported as a finding: a due purchase
    ///      then divides by the price in _minOut.
    function testFuzz_Rebalance_NeverRevertsAtAnyReachablePrice(uint256 seed) public {
        for (uint256 i; i < 3; ++i) {
            uint256 rand = uint256(keccak256(abi.encode(seed, "open", i)));
            _openWith(
                _accounts[i],
                _bound(rand, USD, 10_000_000 * USD),
                _bound(rand >> 64, MIN_FLOOR_BPS, MAX_FLOOR_BPS),
                _bound(rand >> 128, MIN_MULTIPLIER, MAX_MULTIPLIER)
            );
        }
        address[] memory batch = new address[](6);
        (batch[0], batch[1], batch[2], batch[3], batch[4], batch[5]) = (alice, bob, carol, stranger, alice, bob);

        for (uint256 step; step < 24; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            uint256 twap = _logPrice(rand);
            market.setTwap(twap);
            market.setSpot(rand % 3 == 0 ? twap : _bound(rand >> 64, twap / 2, twap * 3 / 2));
            market.setFeeBps(rand % 5 == 0 ? _bound(rand >> 128, 0, BPS) : _bound(rand >> 128, 0, 300));
            if (step == 12) {
                vm.prank(carol);
                vault.withdrawInKind(10_000); // a closed account in the batch from here on
            }

            for (uint256 i; i < batch.length; ++i) {
                try vault.rebalance(batch[i]) returns (bool) { }
                catch {
                    assertTrue(false, "rebalance reverted");
                }
                try vault.needsRebalance(batch[i]) returns (bool) { }
                catch {
                    assertTrue(false, "needsRebalance reverted");
                }
            }
            try vault.rebalanceMany(batch) returns (uint256) { }
            catch {
                assertTrue(false, "rebalanceMany reverted");
            }
            try vault.accountsPending(0, 10) returns (address[] memory) { }
            catch {
                assertTrue(false, "accountsPending reverted");
            }
        }
    }

    // =============================================================================================
    // lockGains
    // =============================================================================================

    /// @notice lockGains() never lowers the floor. When floorBps of the value is above the floor, it
    ///         settles the floor on what its trade left: max(previous, min(value - exposure /
    ///         multiplier, floorBps * value)), so a moved floor is at most the value and the
    ///         position is not over-exposed at it, whatever the price, the spot gap and the
    ///         rebalances in between.
    function testFuzz_LockGains_NeverLowersTheFloor(uint256 floorBps, uint256 multiplierWad, uint256 seed) public {
        floorBps = _bound(floorBps, MIN_FLOOR_BPS, MAX_FLOOR_BPS);
        multiplierWad = _bound(multiplierWad, MIN_MULTIPLIER, MAX_MULTIPLIER);
        _openWith(alice, 1000 * USD, floorBps, multiplierWad);

        for (uint256 step; step < 24; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            uint256 twap = _bound(rand, P0 / 10, P0 * 10);
            market.setTwap(twap);
            market.setSpot(rand % 2 == 0 ? twap : _bound(rand >> 64, twap * 95 / 100, twap * 105 / 100));
            market.setFeeBps(_bound(rand >> 128, 0, 100));
            if ((rand >> 192) % 2 == 0) {
                vault.rebalance(alice);
                continue;
            }
            uint256 before = vault.positionOf(alice).floor;
            uint256 candidate = _value(alice) * floorBps / BPS;
            vm.prank(alice);
            uint256 returned = vault.lockGains();
            uint256 stored = vault.positionOf(alice).floor;
            assertGe(stored, before, "floor lowered");
            assertEq(stored, _settledFloor(alice, before, candidate), "floor settled on the position after the trade");
            assertEq(returned, stored, "returned floor");
            _assertLockGainsProperties(alice, before);
        }
    }

    /// @notice After lockGains, at any fee the vault accepts (0 to 1.9%), any floor and multiplier
    ///         it allows and after any path of rallies and falls with a keeper rebalance at each
    ///         step: the floor did not go down; if it moved, the value is at or above it and the
    ///         exposure is at most the target at it; and a position that started at or above its
    ///         floor, inside its band, ends at or above its floor up to dust.
    /// @dev The last property, when the floor did not move: the trade lockGains makes sells at most
    ///      the exposure, which inside the band is below (1 + band) * multiplier * cushion <= 6.3
    ///      cushions, at a cost below 1.9%, so it costs less than 0.12 of the cushion. The market
    ///      floors its output twice and the vault floors its valuation once: DUST_ONCE units.
    function testFuzz_LockGains_SettlesTheFloorAfterTheCostOfItsTrade(
        uint256 feeBps,
        uint256 floorBps,
        uint256 multiplierWad,
        uint256 seed
    ) public {
        feeBps = _bound(feeBps, 0, 190);
        floorBps = _bound(floorBps, MIN_FLOOR_BPS, MAX_FLOOR_BPS);
        multiplierWad = _bound(multiplierWad, MIN_MULTIPLIER, MAX_MULTIPLIER);
        market.setFeeBps(feeBps);
        _openWith(alice, 1000 * USD, floorBps, multiplierWad);

        uint256 price = P0;
        uint256 steps = seed % 8;
        for (uint256 step; step < steps; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            // Falls of up to 15% and rises of up to 100%, each followed by a keeper rebalance.
            price = rand % 2 == 0
                ? price - Math.mulDiv(price, _bound(rand >> 8, 0, 0.15e18), WAD)
                : price + Math.mulDiv(price, _bound(rand >> 8, 0, 1e18), WAD);
            market.setPrice(price);
            vault.rebalance(alice);
        }

        uint256 previous = vault.positionOf(alice).floor;
        uint256 valueBefore = _value(alice);
        bool premise = valueBefore >= previous && vault.statusOf(alice).action == IVestroiaVault.Action.None;
        uint256 candidate = valueBefore * floorBps / BPS;

        vm.prank(alice);
        uint256 floor = vault.lockGains();
        assertEq(floor, vault.positionOf(alice).floor, "returned floor");
        assertEq(floor, _settledFloor(alice, previous, candidate), "settled floor");
        _assertLockGainsProperties(alice, previous);
        if (premise) assertGe(_value(alice) + DUST_ONCE, floor, "a position inside its band ends below its floor");
    }

    // =============================================================================================
    // Execution bound
    // =============================================================================================

    /// @notice A due rebalance whose market output is below the TWAP value less maxDeviationBps is
    ///         deferred with RebalanceDeferred and changes no balance; otherwise it executes for the
    ///         market's quote, which is at least that minimum.
    /// @dev The fuzzer moves the TWAP far enough for a trade to be due, then places the spot up to
    ///      10% either side of it and picks a fee up to 5%. The exact rule is quote >= minOut on the
    ///      contract's integer arithmetic; independently, an execution rate clearly (> 0.1 point)
    ///      worse than the allowed deviation must defer and one clearly better must execute.
    function testFuzz_Rebalance_DefersOutsideTheTwapBoundAndOtherwiseFillsAtLeastTheMinimum(
        uint256 amount,
        int256 twapMoveBps,
        int256 spotGapBps,
        uint256 feeBps
    ) public {
        amount = _bound(amount, 100 * USD, 1_000_000 * USD);
        // A move of 3% to 20% either way puts a 4x, 90% position outside its 5% band.
        twapMoveBps = _bound(twapMoveBps, -2000, 2000);
        if (twapMoveBps > -300 && twapMoveBps < 300) twapMoveBps = twapMoveBps < 0 ? -300 : int256(300);
        spotGapBps = _bound(spotGapBps, -1000, 1000);
        feeBps = _bound(feeBps, 0, 500);

        _fund(alice, amount);
        _open(alice, amount);
        uint256 twap = _shift(P0, twapMoveBps);
        uint256 spot = _shift(twap, spotGapBps);
        market.setTwap(twap);
        market.setSpot(spot);
        market.setFeeBps(feeBps);

        IVestroiaVault.Status memory s = vault.statusOf(alice);
        assertTrue(s.action != IVestroiaVault.Action.None, "construction: a trade is due");
        bool selling = s.action == IVestroiaVault.Action.SellRisk;
        uint256 atTwap =
            selling ? CppiMath.toSafe(s.amountIn, twap, PRICE_SCALE) : CppiMath.toRisk(s.amountIn, twap, PRICE_SCALE);
        uint256 minOut = atTwap * (BPS - MAX_DEVIATION_BPS) / BPS;
        uint256 quote = market.quoteExactIn(selling ? address(risk) : address(safe), s.amountIn);
        bool due = quote != 0 && quote >= minOut;
        // The scripted market fills at one rate whatever the size, so a part of the trade meets the
        // bound exactly when the whole does, up to the rounding of the smaller amounts.
        (uint256 fill, uint256 fillMinOut, IVestroiaVault.DeferReason reason) = _expectedFill(s);
        if (due) assertEq(fill, s.amountIn, "a trade that fits whole is filled whole");
        due = fill != 0;
        assertEq(vault.needsRebalance(alice), due, "needsRebalance agrees with the bound");

        // Execution rate against the TWAP, in units of 1e-8: spot (1 - fee) / twap for a sale,
        // twap (1 - fee) / spot for a purchase. Compared with 1 - maxDeviation, 0.1 point apart.
        uint256 rate =
            selling ? Math.mulDiv(spot * (BPS - feeBps), 1e4, twap) : Math.mulDiv(twap * (BPS - feeBps), 1e4, spot);
        uint256 allowed = (BPS - MAX_DEVIATION_BPS) * 1e4;
        if (rate + 10 * 1e4 < allowed) assertFalse(due, "clearly worse than the bound, yet executable");
        if (rate > allowed + 10 * 1e4) assertTrue(due, "clearly inside the bound, yet deferred");

        IVestroiaVault.Position memory before = vault.positionOf(alice);
        uint256[4] memory balancesBefore = _balances();
        if (!due) {
            vm.expectEmit(address(vault));
            emit IVestroiaVault.RebalanceDeferred(alice, reason);
            assertFalse(vault.rebalance(alice), "deferred rebalance reported a trade");
            assertEq(keccak256(abi.encode(vault.positionOf(alice))), keccak256(abi.encode(before)), "position changed");
            uint256[4] memory balancesAfter = _balances();
            for (uint256 i; i < 4; ++i) {
                assertEq(balancesAfter[i], balancesBefore[i], "a balance changed on deferral");
            }
        } else {
            quote = market.quoteExactIn(selling ? address(risk) : address(safe), fill);
            assertTrue(vault.rebalance(alice), "executable rebalance did not trade");
            IVestroiaVault.Position memory afterwards = vault.positionOf(alice);
            uint256 received =
                selling ? afterwards.safeBalance - before.safeBalance : afterwards.riskBalance - before.riskBalance;
            uint256 spent =
                selling ? before.riskBalance - afterwards.riskBalance : before.safeBalance - afterwards.safeBalance;
            assertEq(spent, fill, "traded the expected part");
            assertEq(received, quote, "filled at the quote");
            assertGe(received, fillMinOut, "filled below the minimum");
        }
    }

    // =============================================================================================
    // Drivers and helpers
    // =============================================================================================

    function _randomAction(uint256 rand) private {
        address account = _accounts[rand % 3];
        uint256 kind = (rand >> 8) % 7;
        Expected storage e = _expected[account];

        if (kind == 6) {
            uint256 twap = _bound(rand >> 16, P0 / 100, P0 * 100);
            market.setTwap(twap);
            market.setSpot((rand >> 80) % 3 == 0 ? twap : _bound(rand >> 96, twap * 95 / 100, twap * 105 / 100));
            market.setFeeBps(_bound(rand >> 160, 0, 300));
            return;
        }
        if (kind == 5) {
            vm.prank(keeper);
            vault.rebalance(account);
            return;
        }
        if (kind == 0) {
            _actOpen(account, e, rand >> 16);
            return;
        }
        if (!e.open) {
            // Every other owner action needs a position.
            vm.prank(account);
            vm.expectRevert(IVestroiaVault.NoPosition.selector);
            if (kind == 1) vault.deposit(USD);
            else if (kind == 2) vault.withdraw(10_000, 0);
            else if (kind == 3) vault.withdrawInKind(10_000);
            else vault.lockGains();
            return;
        }
        if (kind == 1) _actDeposit(account, e, rand >> 16);
        else if (kind == 2) _actWithdraw(account, e, _share(rand >> 16), false);
        else if (kind == 3) _actWithdraw(account, e, _share(rand >> 16), true);
        else _actLockGains(account, e);
    }

    function _actOpen(address account, Expected storage e, uint256 rand) private {
        uint256 amount = _bound(rand, USD, 1_000_000 * USD);
        uint16 floorBps = uint16(_bound(rand >> 64, MIN_FLOOR_BPS, MAX_FLOOR_BPS));
        uint64 multiplierWad = uint64(_bound(rand >> 96, MIN_MULTIPLIER, MAX_MULTIPLIER));
        safe.mint(account, amount);
        vm.prank(account);
        if (e.open) {
            vm.expectRevert(IVestroiaVault.PositionExists.selector);
            vault.open(amount, floorBps, multiplierWad);
            return;
        }
        vault.open(amount, floorBps, multiplierWad);
        e.open = true;
        e.floor = amount * floorBps / BPS;
        e.principal = amount;
        e.floorBps = floorBps;
        e.multiplierWad = multiplierWad;
    }

    function _actDeposit(address account, Expected storage e, uint256 rand) private {
        uint256 amount = _bound(rand, USD, 1_000_000 * USD);
        safe.mint(account, amount);
        vm.prank(account);
        vault.deposit(amount);
        e.floor += amount * e.floorBps / BPS;
        e.principal += amount;
    }

    function _actWithdraw(address account, Expected storage e, uint16 shareBps, bool inKind) private {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        bool full = shareBps == BPS;
        uint256 safePart = full ? p.safeBalance : uint256(p.safeBalance) * shareBps / BPS;
        uint256 riskPart = full ? p.riskBalance : uint256(p.riskBalance) * shareBps / BPS;
        uint256[2] memory paid = [safe.balanceOf(account), risk.balanceOf(account)];

        uint256[2] memory expectedPaid = inKind
            ? _withdrawInKindAndCheck(account, shareBps, safePart, riskPart)
            : _withdrawAndCheck(account, shareBps, safePart, riskPart);
        assertEq(safe.balanceOf(account) - paid[0], expectedPaid[0], "safe paid");
        assertEq(risk.balanceOf(account) - paid[1], expectedPaid[1], "risk paid");

        if (full) {
            delete _expected[account];
        } else {
            e.floor -= e.floor * shareBps / BPS;
            e.principal -= e.principal * shareBps / BPS;
        }
    }

    function _withdrawInKindAndCheck(address account, uint16 shareBps, uint256 safePart, uint256 riskPart)
        private
        returns (uint256[2] memory expectedPaid)
    {
        vm.prank(account);
        (uint256 safeOut, uint256 riskOut) = vault.withdrawInKind(shareBps);
        assertEq(safeOut, safePart, "in-kind safe part");
        assertEq(riskOut, riskPart, "in-kind risk part");
        expectedPaid = [safePart, riskPart];
    }

    function _withdrawAndCheck(address account, uint16 shareBps, uint256 safePart, uint256 riskPart)
        private
        returns (uint256[2] memory expectedPaid)
    {
        uint256 proceeds = riskPart == 0 ? 0 : market.quoteExactIn(address(risk), riskPart);
        vm.prank(account);
        uint256 safeOut = vault.withdraw(shareBps, 0);
        assertEq(safeOut, safePart + proceeds, "withdraw payout");
        // A share too small to sell for anything is handed over as the risk asset.
        expectedPaid = [safePart + proceeds, proceeds == 0 ? riskPart : 0];
    }

    function _actLockGains(address account, Expected storage e) private {
        uint256 previous = e.floor;
        uint256 candidate = _value(account) * e.floorBps / BPS;
        vm.prank(account);
        uint256 floor = vault.lockGains();
        e.floor = _settledFloor(account, previous, candidate);
        assertEq(floor, e.floor, "lockGains return");
        _assertLockGainsProperties(account, previous);
    }

    function _assertAccounting(uint256 rand) private view {
        uint256 sumSafe;
        uint256 sumRisk;
        uint256 open;
        for (uint256 i; i < 3; ++i) {
            address account = _accounts[i];
            IVestroiaVault.Position memory p = vault.positionOf(account);
            Expected storage e = _expected[account];
            sumSafe += p.safeBalance;
            sumRisk += p.riskBalance;
            if (e.open) {
                ++open;
                assertGt(p.multiplierWad, 0, "open position missing");
                assertEq(p.floor, e.floor, "floor formula");
                assertEq(p.principal, e.principal, "principal formula");
                assertEq(p.floorBps, e.floorBps, "floorBps");
                assertEq(p.multiplierWad, e.multiplierWad, "multiplier");
            } else {
                IVestroiaVault.Position memory empty;
                assertEq(keccak256(abi.encode(p)), keccak256(abi.encode(empty)), "closed position not deleted");
            }
        }
        assertEq(vault.totalSafe(), sumSafe, "totalSafe != sum of positions");
        assertEq(vault.totalRisk(), sumRisk, "totalRisk != sum of positions");
        assertEq(safe.balanceOf(address(vault)), sumSafe, "safe balance != totalSafe");
        assertEq(risk.balanceOf(address(vault)), sumRisk, "risk balance != totalRisk");

        // The set holds exactly the open positions, each once.
        uint256 count = vault.accountCount();
        assertEq(count, open, "account count");
        for (uint256 i; i < count; ++i) {
            address member = vault.accountAt(i);
            assertTrue(_expected[member].open, "closed account in the set");
            for (uint256 j; j < i; ++j) {
                assertTrue(vault.accountAt(j) != member, "duplicate in the set");
            }
        }

        // accountsPending lists, in set order, the accounts of the window that needsRebalance flags.
        uint256 start = rand % (count + 1);
        uint256 window = (rand >> 8) % (count + 2);
        address[] memory pending = vault.accountsPending(start, window);
        uint256 found;
        uint256 end = Math.min(count, start + window);
        for (uint256 i = start; i < end; ++i) {
            address member = vault.accountAt(i);
            if (vault.needsRebalance(member)) {
                assertLt(found, pending.length, "accountsPending missed an account");
                assertEq(pending[found++], member, "accountsPending order");
            }
        }
        assertEq(pending.length, found, "accountsPending listed an account that needs nothing");
    }

    function _positionHashes() private view returns (bytes32[3] memory hashes) {
        for (uint256 i; i < 3; ++i) {
            hashes[i] = keccak256(abi.encode(vault.positionOf(_accounts[i])));
        }
    }

    function _balances() private view returns (uint256[4] memory b) {
        b[0] = safe.balanceOf(address(vault));
        b[1] = risk.balanceOf(address(vault));
        b[2] = vault.totalSafe();
        b[3] = vault.totalRisk();
    }

    function _openWith(address account, uint256 amount, uint256 floorBps, uint256 multiplierWad) private {
        safe.mint(account, amount);
        vm.prank(account);
        // Bounded by the caller to the uint16 / uint64 configuration ranges.
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.open(amount, uint16(floorBps), uint64(multiplierWad));
    }

    /// @dev Next price of a path: 3 in 10 fall by exactly `fallBound`, 3 by a uniform share of it,
    ///      4 rise by up to MAX_RISE_WAD. Clamped to [P_MIN, P_MAX]; a fall rounds its decrease down,
    ///      so it never exceeds the requested share.
    function _nextPrice(uint256 price, uint256 rand, uint256 fallBound) private pure returns (uint256) {
        uint256 kind = rand % 10;
        if (kind < 6) {
            uint256 fall = kind < 3 ? fallBound : _bound(rand >> 8, 0, fallBound);
            return Math.max(price - Math.mulDiv(price, fall, WAD), Math.min(price, P_MIN));
        }
        return Math.min(price + Math.mulDiv(price, _bound(rand >> 8, 0, MAX_RISE_WAD), WAD), P_MAX);
    }

    /// @dev A price between P_MIN and P_MAX, log-uniform.
    function _logPrice(uint256 rand) private pure returns (uint256) {
        uint256 lowBits = Math.log2(P_MIN);
        uint256 highBits = Math.log2(P_MAX);
        uint256 bits = _bound(rand, lowBits, highBits);
        return _bound(rand >> 16, Math.max(P_MIN, 2 ** bits), Math.min(P_MAX, 2 ** (bits + 1) - 1));
    }

    function _share(uint256 rand) private pure returns (uint16) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return rand % 4 == 0 ? uint16(BPS) : uint16(_bound(rand >> 8, 1, BPS - 1));
    }

    function _shift(uint256 price, int256 changeBps) private pure returns (uint256) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return price * uint256(int256(BPS) + changeBps) / BPS;
    }
}
