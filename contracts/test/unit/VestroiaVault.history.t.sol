// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { VaultFixture } from "../utils/VaultFixture.sol";

/// @notice The per-position history ring: when a point is written, what it holds, and how it reads
///         back. The scripted market charges no fee, so values are exact up to one unit of rounding.
contract VestroiaVaultHistoryTest is VaultFixture {
    function test_History_OpenWritesOnePoint() public {
        vm.roll(1234);
        vm.warp(1_800_000_123);
        _open(alice, 100 * USD);

        IVestroiaVault.Checkpoint[] memory points = vault.historyOf(alice, 10);
        assertEq(points.length, 1);
        assertEq(points[0].blockNumber, 1234);
        assertEq(points[0].timestamp, 1_800_000_123);
        assertEq(points[0].priceWad, P0);
        assertEq(points[0].value, 100 * USD);
        assertEq(points[0].exposureBps, 4000);
        assertEq(vault.positionOf(alice).checkpointCount, 1);
    }

    function test_History_ExecutedRebalanceAppends_IdleRebalanceDoesNot() public {
        _open(alice, 100 * USD);

        vm.prank(keeper);
        assertFalse(vault.rebalance(alice));
        assertEq(vault.positionOf(alice).checkpointCount, 1, "nothing traded, nothing written");

        vm.roll(block.number + 7);
        market.setPrice(0.018e18);
        vm.prank(keeper);
        assertTrue(vault.rebalance(alice));

        IVestroiaVault.Checkpoint[] memory points = vault.historyOf(alice, 10);
        assertEq(points.length, 2);
        assertEq(points[1].blockNumber, block.number);
        assertEq(points[1].priceWad, 0.018e18);
        // Value 96 with exposure cut from 36 to the 24 target; the sale rounds by one unit.
        assertApproxEqAbs(points[1].value, 96 * USD, 1);
        assertApproxEqAbs(points[1].exposureBps, 2500, 1);
    }

    function test_History_DepositAndLockGainsAppend() public {
        _open(alice, 100 * USD);

        vm.prank(alice);
        vault.deposit(50 * USD);
        assertEq(vault.positionOf(alice).checkpointCount, 2);
        assertEq(vault.historyOf(alice, 1)[0].value, 150 * USD);

        market.setPrice(0.03e18);
        vm.prank(alice);
        vault.lockGains();

        IVestroiaVault.Checkpoint[] memory points = vault.historyOf(alice, 10);
        assertEq(points.length, 3);
        assertEq(points[2].priceWad, 0.03e18);
        assertGt(points[2].value, 150 * USD);
    }

    function test_History_BatchWritesOnePointPerExecutedAccount() public {
        _open(alice, 100 * USD);
        _open(bob, 100 * USD);
        market.setPrice(0.018e18);

        address[] memory accounts = new address[](3);
        (accounts[0], accounts[1], accounts[2]) = (alice, keeper, bob);
        vm.prank(keeper);
        assertEq(vault.rebalanceMany(accounts), 2);

        assertEq(vault.positionOf(alice).checkpointCount, 2);
        assertEq(vault.positionOf(bob).checkpointCount, 2);
        assertEq(vault.historyOf(keeper, 10).length, 0);
    }

    function test_History_ReturnsTheNewestPointsOldestFirst() public {
        uint256 startBlock = block.number;
        _open(alice, 100 * USD);
        for (uint256 i = 1; i <= 5; ++i) {
            vm.roll(startBlock + i);
            vm.prank(alice);
            vault.lockGains();
        }

        IVestroiaVault.Checkpoint[] memory points = vault.historyOf(alice, 3);
        assertEq(points.length, 3);
        assertEq(points[0].blockNumber, startBlock + 3);
        assertEq(points[1].blockNumber, startBlock + 4);
        assertEq(points[2].blockNumber, startBlock + 5);
        assertEq(vault.historyOf(alice, 0).length, 0);
        assertEq(vault.historyOf(alice, type(uint256).max).length, 6);
    }

    function test_History_RingKeepsTheLastCapacityPoints() public {
        uint256 capacity = vault.historyCapacity();
        assertEq(capacity, 512);

        uint256 startBlock = block.number;
        _open(alice, 100 * USD);
        uint256 extra = 20;
        for (uint256 i = 1; i < capacity + extra; ++i) {
            vm.roll(startBlock + i);
            vm.prank(alice);
            vault.lockGains();
        }
        assertEq(vault.positionOf(alice).checkpointCount, capacity + extra);

        IVestroiaVault.Checkpoint[] memory points = vault.historyOf(alice, type(uint256).max);
        assertEq(points.length, capacity);
        for (uint256 i; i < capacity; ++i) {
            assertEq(points[i].blockNumber, startBlock + extra + i);
        }
    }

    function test_History_ClosedPositionHasNone_AndReopeningStartsOver() public {
        _open(alice, 100 * USD);
        vm.prank(alice);
        vault.lockGains();
        assertEq(vault.historyOf(alice, 10).length, 2);

        vm.prank(alice);
        vault.withdraw(10_000, 0);
        assertEq(vault.historyOf(alice, 10).length, 0);

        vm.roll(block.number + 50);
        _open(alice, 200 * USD);
        IVestroiaVault.Checkpoint[] memory points = vault.historyOf(alice, 10);
        assertEq(points.length, 1);
        assertEq(points[0].blockNumber, block.number);
        assertEq(points[0].value, 200 * USD);
    }

    function test_History_SaturatesInsteadOfReverting() public {
        // A price above what 80 bits hold must not stop the vault from working.
        uint256 hugePrice = uint256(type(uint80).max) * 2;
        market.setPrice(hugePrice);
        _open(alice, 100 * USD);

        IVestroiaVault.Checkpoint[] memory points = vault.historyOf(alice, 1);
        assertEq(points[0].priceWad, type(uint80).max);
        assertApproxEqAbs(points[0].value, 100 * USD, 1);
    }

    function test_History_UnknownAccountIsEmpty() public view {
        assertEq(vault.historyOf(bob, 10).length, 0);
    }
}
