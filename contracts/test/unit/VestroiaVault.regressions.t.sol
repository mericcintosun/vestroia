// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { VaultFixture } from "../utils/VaultFixture.sol";

/// @notice Regressions for reviewed faults, on the scripted market: a TWAP of zero (F1), lockGains
///         ending below the floor it set (F3) and the overflow of accountsPending (F6).
contract VestroiaVaultRegressionTest is VaultFixture {
    // ------------------------------------------------------------------ F1

    /// @notice A TWAP of zero gives no price to hold a trade to: a due purchase is deferred, every
    ///         path that plans one returns instead of dividing by zero, and open still works.
    function test_ZeroTwap_DefersThePurchaseAndNothingReverts() public {
        // A position holding only the safe asset, above its floor: its opening purchase is deferred
        // because the spot is 5% above the TWAP (the scripted market fills every size at that rate).
        market.setSpot(P0 * 105 / 100);
        _open(alice, 100 * USD);
        assertEq(vault.positionOf(alice).riskBalance, 0, "setup: opening purchase deferred");

        market.setTwap(0);
        market.setSpot(P0);
        assertEq(uint8(vault.statusOf(alice).action), uint8(IVestroiaVault.Action.BuyRisk), "a purchase is due");

        assertFalse(vault.needsRebalance(alice), "needsRebalance");
        assertEq(vault.accountsPending(0, 1).length, 0, "accountsPending");

        IVestroiaVault.Position memory before = vault.positionOf(alice);
        vm.expectEmit(address(vault));
        emit IVestroiaVault.RebalanceDeferred(alice, IVestroiaVault.DeferReason.ExecutionBelowTwapBound);
        assertFalse(vault.rebalance(alice), "rebalance");
        assertEq(keccak256(abi.encode(vault.positionOf(alice))), keccak256(abi.encode(before)), "position changed");

        address[] memory batch = new address[](1);
        batch[0] = alice;
        assertEq(vault.rebalanceMany(batch), 0, "rebalanceMany");

        vm.prank(bob);
        vault.open(100 * USD, FLOOR_90, MULT_4X);
        IVestroiaVault.Position memory p = vault.positionOf(bob);
        assertEq(p.safeBalance, 100 * USD, "open left the deposit in the safe asset");
        assertEq(p.riskBalance, 0, "open bought nothing");
    }

    // ------------------------------------------------------------------ F3

    /// @dev Alice at a 99% floor and 4x, carried by two rallies to fully invested (value about
    ///      180 USD against a 99 USD floor), then the market fee is set to `feeBps`.
    function _fullyInvestedAt99(uint256 feeBps) internal returns (uint256 previous) {
        vm.prank(alice);
        vault.open(100 * USD, 9900, 4e18);
        market.setPrice(P0 * 3);
        vault.rebalance(alice);
        market.setPrice(P0 * 9);
        vault.rebalance(alice);
        assertEq(vault.positionOf(alice).safeBalance, 0, "setup: fully invested");
        market.setFeeBps(feeBps);
        previous = vault.positionOf(alice).floor;
    }

    /// @notice With a 1% fee, lockGains at a 99% floor settles the floor after the sale's cost, so
    ///         the position is not over-exposed at it and a 1% fall afterwards stays above it.
    function test_LockGains_AtA99PercentFloorWithA1PercentFee_LeavesThePositionInsideItsCushion() public {
        uint256 previous = _fullyInvestedAt99(100);
        vm.prank(alice);
        uint256 floor = vault.lockGains();

        assertEq(floor, vault.positionOf(alice).floor, "returned floor");
        assertGt(floor, previous, "the floor moved");
        uint256 value = _value(alice);
        assertGe(value, floor, "value at or above the new floor");
        assertLe(_exposure(alice), 4 * (value - floor), "exposure at most multiplier * cushion");

        // Exposure <= 4 * cushion, so a 1% fall costs at most 4% of the cushion; the rebalance that
        // follows sells at most the excess over the band, at a 1% fee: the value stays above.
        market.setPrice(P0 * 9 * 99 / 100);
        vault.rebalance(alice);
        assertGe(_value(alice), floor, "a 1% fall does not breach the floor");
    }

    /// @notice With a venue cost between 1% and 2% (accepted by maxDeviationBps), lockGains at a
    ///         99% floor ends at or above the floor it settles, with no price move.
    function test_LockGains_AtA99PercentFloorWithA1_5PercentFee_EndsAtOrAboveItsOwnFloor() public {
        uint256 previous = _fullyInvestedAt99(150);
        uint256 candidate = _value(alice) * 9900 / BPS;
        vm.prank(alice);
        uint256 floor = vault.lockGains();

        assertGt(floor, previous, "the floor moved");
        assertLt(floor, candidate, "below the candidate: the sale's cost came out of the cushion");
        uint256 value = _value(alice);
        assertGe(value, floor, "value at or above the new floor");
        assertLe(_exposure(alice), 4 * (value - floor), "exposure at most multiplier * cushion");
        assertEq(floor, _settledFloor(alice, previous, candidate), "settled floor");
    }

    // ------------------------------------------------------------------ F6

    /// @notice A count as large as the type allows is clamped to the set instead of overflowing.
    function test_AccountsPending_HugeCountFromANonZeroStartIsClamped() public {
        _open(alice, 100 * USD);
        _open(bob, 100 * USD);
        assertEq(vault.accountsPending(1, type(uint256).max).length, 0, "nothing due");

        market.setPrice(P0 * 92 / 100); // both sales due
        address[] memory pending = vault.accountsPending(1, type(uint256).max);
        assertEq(pending.length, 1, "only index 1 is in range");
        assertEq(pending[0], bob);
        assertEq(vault.accountsPending(0, type(uint256).max).length, 2, "from the start");
        assertEq(vault.accountsPending(2, type(uint256).max).length, 0, "start at the end");
    }

    // ------------------------------------------------------- whole amount

    /// @notice A trade the market fills whole is made in full, with one quote.
    function test_Rebalance_FillsThePlannedAmountWholeWhenItFits() public {
        _open(alice, 100 * USD);
        market.setPrice(P0 * 92 / 100);
        IVestroiaVault.Status memory s = vault.statusOf(alice);
        assertEq(uint8(s.action), uint8(IVestroiaVault.Action.SellRisk));
        uint256 riskBefore = vault.positionOf(alice).riskBalance;
        uint256 out = market.quoteExactIn(address(risk), s.amountIn);

        vm.expectCall(address(market), abi.encodeWithSelector(market.quoteExactIn.selector), 1);
        vm.expectEmit(address(vault));
        emit IVestroiaVault.Rebalanced(
            alice,
            IVestroiaVault.Action.SellRisk,
            s.amountIn,
            out,
            s.priceWad,
            vault.positionOf(alice).safeBalance + out
                + CppiMath.toSafe(riskBefore - s.amountIn, s.priceWad, PRICE_SCALE),
            CppiMath.toSafe(riskBefore - s.amountIn, s.priceWad, PRICE_SCALE),
            s.floor
        );
        assertTrue(vault.rebalance(alice));
        assertEq(riskBefore - vault.positionOf(alice).riskBalance, s.amountIn, "sold the whole plan");
    }
}
