// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { PoolFixture } from "../utils/PoolFixture.sol";

/// @notice The shortest end-to-end path through the real contracts: open against the pool, let the
///         price fall, rebalance, withdraw. Detailed behaviour is covered by the other suites.
contract VaultPoolSmokeTest is PoolFixture {
    function test_Open_BuysTargetExposureFromThePool() public {
        _open(alice, 100 * USD);

        IVestroiaVault.Status memory status = vault.statusOf(alice);
        assertEq(status.floor, 90 * USD);
        // 40 USD bought at the pool: the fee and the price impact stay inside the 2% bound.
        assertApproxEqRel(status.exposure, 40 * USD, 0.01e18);
        assertGt(status.value, 99.8e6);
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk());
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe());
    }

    function test_Rebalance_SellsAfterTheTwapFollowsAFall() public {
        _open(alice, 100 * USD);

        // The spot price falls 5%; in the same block the valuation price has not moved.
        _moveSpotTo(_shifted(P0, -500));
        assertFalse(vault.needsRebalance(alice));

        // One full window later the valuation price is the new price and the trade is due.
        _advance(TWAP_WINDOW);
        assertEq(_twap(), _spot());
        assertTrue(vault.needsRebalance(alice));

        uint256 riskBefore = vault.positionOf(alice).riskBalance;
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Status memory status = vault.statusOf(alice);
        assertLt(vault.positionOf(alice).riskBalance, riskBefore);
        assertGt(status.value, status.floor);
        assertFalse(vault.needsRebalance(alice));
    }

    function test_Withdraw_ClosesThePositionInSafeAsset() public {
        _open(alice, 100 * USD);
        _setPrice(_shifted(P0, 1000));

        vm.prank(alice);
        uint256 safeOut = vault.withdraw(10_000, 0);

        assertGt(safeOut, 100 * USD);
        assertEq(safe.balanceOf(alice), safeOut);
        assertEq(vault.accountCount(), 0);
        assertEq(vault.totalSafe(), 0);
        assertEq(vault.totalRisk(), 0);
    }
}
