// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";

/// @notice Properties of CppiMath.plan over every input the vault can hand it.
/// @dev The domain. The vault calls plan() with its uint128 safe balance, risk balance and floor, a
///      multiplier in [1x, 10x] and a band in [1, 2000] bps (the constructor's MAX_MULTIPLIER_WAD and
///      MAX_BAND_BPS), the market's priceScale and the TWAP. priceScale is
///      10 ** (18 + riskDecimals - safeDecimals); the pool caps the exponent at 38.
///
///      Where plan() could overflow. Every product in it is bounded by the exposure E:
///        E = riskBalance * price / scale       (mulDiv: reverts only if E >= 2^256)
///        value = safeBalance + E               (< E + 2^128)
///        cushion * multiplier / 1e18           (<= 10 * value)
///        excess * 10_000, shortfall * 10_000   (<= 10_000 * value)
///        bandBps * target                      (<= 2000 * value)
///      10_000 < 2^13.3, so all of them fit while E < 2^242. With riskBalance < 2^128 that holds for
///      every price up to scale * 2^114, i.e. while one raw risk unit is worth at most 2^114 raw safe
///      units (for the 18/6-decimal pair: up to 2e22 dollars per whole token). The price may be 0:
///      the exposure is then 0 and the only division by the price (toRiskUp in a sale) is never
///      reached. That is the domain below; a revert inside it is a finding. Above it, a position
///      would be worth more than 2^242 safe units, which no token supply below 2^128 can price.
contract CppiMathFuzzTest is Test {
    uint256 private constant WAD = 1e18;
    uint256 private constant BPS = 10_000;
    uint256 private constant MIN_MULTIPLIER = 1e18;
    uint256 private constant MAX_MULTIPLIER = 10e18; // VestroiaVault.MAX_MULTIPLIER_WAD
    uint256 private constant MAX_BAND = 2000; // VestroiaVault.MAX_BAND_BPS
    uint256 private constant MAX_SCALE_EXPONENT = 38; // ConstantProductPool.MAX_PRICE_SCALE_EXPONENT
    uint256 private constant PRICE_HEADROOM_BITS = 114; // price <= scale * 2^114, derived above

    /// @dev One input set for plan(), named so a failing case reads directly.
    struct Input {
        uint256 safeBalance;
        uint256 riskBalance;
        uint256 floor;
        uint256 multiplierWad;
        uint256 bandBps;
        uint256 priceWad;
        uint256 priceScale;
    }

    // ---------------------------------------------------------------------------------------------
    // Whole domain: no revert, and the reported figures follow their definitions
    // ---------------------------------------------------------------------------------------------

    function testFuzz_Plan_NeverRevertsAndMatchesDefinitionsOverTheWholeDomain(
        uint128 safeBalance,
        uint128 riskBalance,
        uint128 floor,
        uint256 multiplierWad,
        uint256 bandBps,
        uint256 priceSeed,
        uint256 scaleExponent
    ) public pure {
        Input memory input;
        input.safeBalance = safeBalance;
        input.riskBalance = riskBalance;
        input.floor = floor;
        input.multiplierWad = _bound(multiplierWad, MIN_MULTIPLIER, MAX_MULTIPLIER);
        input.bandBps = _bound(bandBps, 1, MAX_BAND);
        input.priceScale = 10 ** _bound(scaleExponent, 0, MAX_SCALE_EXPONENT);
        input.priceWad = _bound(priceSeed, 0, input.priceScale << PRICE_HEADROOM_BITS);

        _assertDefinitions(input, _plan(input));
    }

    function testFuzz_Plan_MatchesDefinitionsOnShapedStates(uint256 seedA, uint256 seedB) public pure {
        Input memory input = _shapedInput(seedA, seedB);
        _assertDefinitions(input, _plan(input));
    }

    // ---------------------------------------------------------------------------------------------
    // Actions
    // ---------------------------------------------------------------------------------------------

    /// @dev None: the exposure is on target, or inside the band (strictly less than bandBps of the
    ///      target away from it), or below target with no safe asset to buy with.
    function testFuzz_Plan_NoneMeansInsideTheBandOrNothingToSpend(uint256 seedA, uint256 seedB) public pure {
        Input memory input = _shapedInput(seedA, seedB);
        CppiMath.Plan memory p = _plan(input);
        if (p.action != IVestroiaVault.Action.None) return;

        assertEq(p.amountIn, 0, "None trades nothing");
        uint256 e = p.exposure;
        uint256 t = p.targetExposure;
        if (e > t) {
            assertGt(t, 0, "a position with no target and some exposure must sell");
            assertLt((e - t) * BPS, input.bandBps * t, "excess at or beyond the band");
        } else if (t > e) {
            bool insideBand = (t - e) * BPS < input.bandBps * t;
            assertTrue(insideBand || input.safeBalance == 0, "shortfall beyond the band with safe asset to spend");
        }
    }

    /// @dev SellRisk: the exposure is above target (by at least the band unless the target is 0),
    ///      the sale fits the risk balance, sells everything when the target is 0, lands at or
    ///      below the target when valued at the same price, and is the smallest such sale.
    function testFuzz_Plan_SellRiskReachesTheTargetWithinTheRiskBalance(uint256 seedA, uint256 seedB) public pure {
        Input memory input = _shapedInput(seedA, seedB);
        CppiMath.Plan memory p = _plan(input);
        if (p.action != IVestroiaVault.Action.SellRisk) return;

        uint256 e = p.exposure;
        uint256 t = p.targetExposure;
        assertGt(e, t, "sells only above target");
        assertGt(p.amountIn, 0, "sells something");
        assertLe(p.amountIn, input.riskBalance, "sells more than the risk balance");
        if (t == 0) {
            assertEq(p.amountIn, input.riskBalance, "a zero target sells everything");
        } else {
            assertGe((e - t) * BPS, input.bandBps * t, "sells inside the band");
        }

        uint256 exposureAfter = CppiMath.toSafe(input.riskBalance - p.amountIn, input.priceWad, input.priceScale);
        assertLe(exposureAfter, t, "exposure left above target");

        // Minimality: unless capped by the balance, one raw unit less would not cover the excess.
        if (p.amountIn < input.riskBalance) {
            assertLt(CppiMath.toSafe(p.amountIn - 1, input.priceWad, input.priceScale), e - t, "oversold");
        }
    }

    /// @dev BuyRisk: spends exactly the shortfall, or the whole safe balance if that is smaller,
    ///      and never zero; only when the shortfall reaches the band.
    function testFuzz_Plan_BuyRiskSpendsTheShortfallUpToTheSafeBalance(uint256 seedA, uint256 seedB) public pure {
        Input memory input = _shapedInput(seedA, seedB);
        CppiMath.Plan memory p = _plan(input);
        if (p.action != IVestroiaVault.Action.BuyRisk) return;

        uint256 e = p.exposure;
        uint256 t = p.targetExposure;
        assertGt(t, e, "buys only below target");
        assertGe((t - e) * BPS, input.bandBps * t, "buys inside the band");
        assertEq(p.amountIn, Math.min(t - e, input.safeBalance), "spend");
        assertGt(p.amountIn, 0, "spends something");
    }

    // ---------------------------------------------------------------------------------------------
    // The band threshold is exact
    // ---------------------------------------------------------------------------------------------

    /// @dev Builds states whose exposure and target are known exactly: at price == scale one raw
    ///      risk unit is worth one raw safe unit (exposure == riskBalance), and with an integer
    ///      multiplier k and cushion c the target is exactly k * c. The smallest excess or shortfall
    ///      that trades is ceil(bandBps * target / 10_000); one unit less does not.
    function testFuzz_Plan_BandThresholdIsExact(
        uint256 cushionSeed,
        uint256 multiplierSeed,
        uint256 bandBps,
        uint256 safeSeed,
        uint256 scaleExponent
    ) public pure {
        uint256 k = _bound(multiplierSeed, 1, MAX_MULTIPLIER / WAD);
        uint256 c = _bound(cushionSeed, 1, 2 ** 96);
        uint256 target = k * c;
        uint256 band = _bound(bandBps, 1, MAX_BAND);
        uint256 scale = 10 ** _bound(scaleExponent, 0, MAX_SCALE_EXPONENT);
        uint256 threshold = Math.mulDiv(band, target, BPS, Math.Rounding.Ceil);

        // Excess side: exposure = target + x, floor = value - c.
        uint256 safeBalance = _bound(safeSeed, 0, 2 ** 100);
        CppiMath.Plan memory atBand = _planExact(safeBalance, target + threshold, c, k, band, scale);
        assertEq(atBand.targetExposure, target, "construction: target");
        assertEq(uint8(atBand.action), uint8(IVestroiaVault.Action.SellRisk), "excess at the band must sell");
        assertEq(atBand.amountIn, threshold, "sells exactly the excess at price == scale");

        CppiMath.Plan memory inside = _planExact(safeBalance, target + threshold - 1, c, k, band, scale);
        assertEq(uint8(inside.action), uint8(IVestroiaVault.Action.None), "one unit inside the band must hold");

        // Shortfall side: exposure = target - y; the safe balance must cover y for the target to be
        // reachable, so it is at least the threshold.
        uint256 safeForBuy = _bound(safeSeed, threshold, threshold + 2 ** 100);
        atBand = _planExact(safeForBuy, target - threshold, c, k, band, scale);
        assertEq(atBand.targetExposure, target, "construction: target (buy)");
        assertEq(uint8(atBand.action), uint8(IVestroiaVault.Action.BuyRisk), "shortfall at the band must buy");
        assertEq(atBand.amountIn, threshold, "buys exactly the shortfall");

        inside = _planExact(safeForBuy, target - threshold + 1, c, k, band, scale);
        assertEq(uint8(inside.action), uint8(IVestroiaVault.Action.None), "one unit inside the band must hold (buy)");
    }

    // ---------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------

    function _plan(Input memory i) private pure returns (CppiMath.Plan memory) {
        return
            CppiMath.plan(i.safeBalance, i.riskBalance, i.floor, i.multiplierWad, i.bandBps, i.priceWad, i.priceScale);
    }

    /// @dev plan() at price == scale (exposure == riskBalance) with floor = value - cushion.
    function _planExact(uint256 safeBalance, uint256 exposure, uint256 cushion, uint256 k, uint256 band, uint256 scale)
        private
        pure
        returns (CppiMath.Plan memory)
    {
        uint256 floor = safeBalance + exposure - cushion;
        return CppiMath.plan(safeBalance, exposure, floor, k * WAD, band, scale, scale);
    }

    function _assertDefinitions(Input memory i, CppiMath.Plan memory p) private pure {
        assertEq(p.exposure, Math.mulDiv(i.riskBalance, i.priceWad, i.priceScale), "exposure");
        assertEq(p.value, i.safeBalance + p.exposure, "value");
        uint256 cushion = p.value > i.floor ? p.value - i.floor : 0;
        uint256 uncapped = Math.mulDiv(cushion, i.multiplierWad, WAD);
        assertEq(p.targetExposure, Math.min(uncapped, p.value), "target");
        assertLe(p.targetExposure, p.value, "target above value");
        if (p.value <= i.floor) assertEq(p.targetExposure, 0, "target at or below the floor");
        if (p.action == IVestroiaVault.Action.None) assertEq(p.amountIn, 0, "None with an amount");
    }

    /// @dev States spread over many magnitudes, with the exposure placed either anywhere in the
    ///      value or close to the band edges of the target, so every branch is reached often.
    ///      Everything stays inside the no-revert domain derived in the contract comment.
    function _shapedInput(uint256 seedA, uint256 seedB) private pure returns (Input memory i) {
        uint256 scaleExponent = seedA % (MAX_SCALE_EXPONENT + 1);
        i.priceScale = 10 ** scaleExponent;
        // Price from 1 to scale * 2^64, log-uniform in bits.
        uint256 priceBits = Math.log2(i.priceScale) + 64;
        i.priceWad = 1 + _magnitude(seedA >> 8, priceBits);
        i.multiplierWad = _bound(seedB, MIN_MULTIPLIER, MAX_MULTIPLIER);
        i.bandBps = _bound(seedB >> 64, 1, MAX_BAND);

        uint256 value = 1 + _magnitude(seedA >> 72, 126);
        if ((seedA >> 136) % 4 == 0) {
            // Floor at or above the value, up to twice it: the target is 0.
            i.floor = Math.mulDiv(value, BPS + (seedA >> 140) % (BPS + 1), BPS);
        } else {
            // Cushion sized so the uncapped target is 0 to 125% of the value, which puts most
            // states where the multiplier, not the value cap, sets the target.
            uint256 targetShareBps = (seedA >> 140) % (BPS * 5 / 4 + 1);
            i.floor = value - Math.min(value, Math.mulDiv(value, targetShareBps * WAD, i.multiplierWad * BPS));
        }
        uint256 target = Math.min(Math.mulDiv(value > i.floor ? value - i.floor : 0, i.multiplierWad, WAD), value);

        uint256 exposure;
        if ((seedB >> 80) % 2 == 0) {
            exposure = Math.mulDiv(value, (seedB >> 88) % (BPS + 1), BPS);
        } else {
            // Within twice the band either side of the target.
            uint256 offset = Math.mulDiv(target, (seedB >> 88) % (2 * i.bandBps + 1), BPS);
            exposure = (seedB >> 120) % 2 == 0 ? target + offset : target - offset;
            if (exposure > value) exposure = value;
        }
        i.riskBalance = Math.min(CppiMath.toRisk(exposure, i.priceWad, i.priceScale), type(uint128).max);
        i.safeBalance = value - Math.min(exposure, value);
    }

    /// @dev A number below 2^bits for a seeded bit length in [0, maxBits].
    function _magnitude(uint256 seed, uint256 maxBits) private pure returns (uint256) {
        uint256 bits = seed % (maxBits + 1);
        if (bits == 0) return 0;
        return (seed >> 8) % (2 ** bits);
    }
}
