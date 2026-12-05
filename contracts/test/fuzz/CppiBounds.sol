// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

/// @notice Price-fall bounds of the vault's CPPI rule, derived from CppiMath.plan and the vault's
///         execution rule, shared by the fuzz and the invariant suites. Ratios are WAD.
/// @dev Notation (real numbers). m is the multiplier, b the band, f the cost of a trade as a share
///      of the traded value at the valuation price: the scripted market's fee, or on the real pool
///      the fee plus price impact, which the vault caps at maxDeviationBps (a costlier trade is
///      deferred, not executed). A position valued at the TWAP has exposure E, cushion C = V - F
///      and leverage on its cushion q = E / C; its target is m C (when m C < V).
///
///      1. A fall r before the next rebalance gives E' = E (1 - r), C' = C - r E, so
///             q' = q (1 - r) / (1 - r q).
///      2. The rebalance sells g = E' - m C' once q' >= m (1 + b) (the band is measured against the
///         target), and pays f g:   C'' = C' - f g = C' (1 - f (q' - m)),   E'' = m C'.
///         The floor survives (C'' >= 0) iff q' <= m + 1 / f, i.e. iff
///             r <= breachFall(q) = (1 + f m - f q) / (q (1 + f (m - 1))).
///      3. Without a fee, every position left inside its band has q < m (1 + b), so any fall up to
///         1 / (m (1 + b)) is survived whatever happened before. That is CppiMath's documented
///         bound, and breachFall(m (1 + b)) is its single-fall version with the fee of the sale.
///      4. With a fee that single-fall figure does not hold along a path. The sale in 2 re-targets
///         the exposure to m C', the cushion BEFORE its own fee, so the position leaves the
///         rebalance with
///             q'' = m / (1 - f (q' - m)),   above m (1 + b) as soon as q' > m + b / (f (1 + b)),
///         i.e. outside its band, and the next fall starts from a higher leverage than 3 assumed.
///         A purchase pays f as well and leaves at most q = m (1 - f) / (1 - f m).
///      5. A bound valid along any path is a leverage Q the dynamics cannot leave: Q is at least
///         Q0 = max(m (1 + b), m (1 - f) / (1 - f m)), and a fall from Q followed by the sale lands
///         back at or below Q:  m / (1 - f (q'(Q) - m)) <= Q.  Solved for the fall:
///             r <= pathFall(Q) = (u Q - f Q^2 - m) / (Q (w Q - m)),   u = 1 + f m,  w = 1 + f (m - 1).
///         Any Q >= Q0 gives a valid bound: by induction q <= Q after every rebalance (q' falls in
///         the band below m (1 + b), or is sold back to at most Q; rises only lower q), and
///         q' <= m + (Q - m) / (f Q) < m + 1 / f keeps C'' > 0. pathFall peaks at the root of its
///         derivative,  Q* = m (w + sqrt(f (m - 1) (1 - f))) / (u w - f m),  so the bound is
///         pathFall(max(Q0, Q*)). With f = 0 it is 1 / (m (1 + b)), the bound of 3.
///      Numbers for 4x and a 5% band. Path bound: 23.81% (f = 0), 20.41% (30 bps), 16.88% (100 bps),
///      13.88% (200 bps, the vault's maxDeviationBps). Single-fall figure breachFall(m (1 + b)):
///      23.81%, 23.58%, 23.07%, 22.37%.
library CppiBounds {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;

    /// @notice Largest fall per rebalance interval that no path can turn into a floor breach
    ///         (point 5), rounded down. Requires multiplierWad >= 1e18 and costBps * m < 1.
    function pathFallWad(uint256 multiplierWad, uint256 bandBps, uint256 costBps) internal pure returns (uint256) {
        uint256 f = costBps * WAD / BPS;
        uint256 q = Math.max(_q0(multiplierWad, bandBps * WAD / BPS, f), _qStar(multiplierWad, f));
        return _pathFallAt(q, multiplierWad, f);
    }

    /// @dev Q0, rounded up: a larger Q is still a valid choice, a smaller one would not be.
    function _q0(uint256 m, uint256 b, uint256 f) private pure returns (uint256) {
        uint256 fmUp = Math.mulDiv(f, m, WAD, Math.Rounding.Ceil);
        require(fmUp < WAD, "CppiBounds: cost * multiplier >= 1");
        return Math.max(
            Math.mulDiv(m, WAD + b, WAD, Math.Rounding.Ceil), Math.mulDiv(m, WAD - f, WAD - fmUp, Math.Rounding.Ceil)
        );
    }

    /// @dev Q*, where pathFall peaks. It only picks where to evaluate, so its rounding is harmless.
    function _qStar(uint256 m, uint256 f) private pure returns (uint256) {
        uint256 fm = Math.mulDiv(f, m, WAD);
        uint256 fm1 = Math.mulDiv(f, m - WAD, WAD);
        uint256 w = WAD + fm1;
        uint256 u = WAD + fm;
        uint256 root = Math.sqrt(fm1 * (WAD - f));
        return Math.mulDiv(m, w + root, Math.mulDiv(u, w, WAD) - fm);
    }

    /// @dev pathFall(q) with its numerator rounded down and its denominator rounded up.
    function _pathFallAt(uint256 q, uint256 m, uint256 f) private pure returns (uint256) {
        uint256 u = WAD + Math.mulDiv(f, m, WAD);
        uint256 wUp = WAD + Math.mulDiv(f, m - WAD, WAD, Math.Rounding.Ceil);
        uint256 positive = Math.mulDiv(u, q, WAD);
        uint256 negative = Math.mulDiv(Math.mulDiv(f, q, WAD, Math.Rounding.Ceil), q, WAD, Math.Rounding.Ceil) + m;
        if (positive <= negative) return 0;
        uint256 denominator = Math.mulDiv(q, Math.mulDiv(wUp, q, WAD, Math.Rounding.Ceil) - m, WAD, Math.Rounding.Ceil);
        return Math.mulDiv(positive - negative, WAD, denominator);
    }

    /// @notice The single fall that exactly uses up the cushion of a position with exposure
    ///         `exposure` and cushion `cushion`, the following sale's cost included (point 2).
    ///         Rounded down; WAD (1e18 = the price goes to zero).
    function breachFallWad(uint256 exposure, uint256 cushion, uint256 multiplierWad, uint256 costBps)
        internal
        pure
        returns (uint256)
    {
        // (1 + f m - f q) / (q (1 + f (m - 1))) with q = E / C, multiplied through by C:
        // (C (1 + f m) - f E) / (E (1 + f (m - 1))).
        uint256 f = costBps * WAD / BPS;
        uint256 u = WAD + Math.mulDiv(f, multiplierWad, WAD);
        uint256 wUp = WAD + Math.mulDiv(f, multiplierWad - WAD, WAD, Math.Rounding.Ceil);
        uint256 positive = cushion * u;
        uint256 negative = exposure * f;
        if (positive <= negative) return 0;
        return Math.mulDiv(positive - negative, WAD, exposure * wUp);
    }
}
