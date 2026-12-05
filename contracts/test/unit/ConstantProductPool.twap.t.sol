// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import { IConstantProductPool } from "../../src/interfaces/IConstantProductPool.sol";
import { ConstantProductPool } from "../../src/market/ConstantProductPool.sol";
import { ConstantProductPoolBase } from "../utils/ConstantProductPoolBase.sol";
import { ConstantProductPoolHarness } from "../utils/ConstantProductPoolHarness.sol";

contract ConstantProductPoolTwapTest is ConstantProductPoolBase {
    // ---------------------------------------------------------------------------------------------
    // (a) constant price
    // ---------------------------------------------------------------------------------------------

    function test_TwapPrice_ConstantPriceEqualsSpotForEveryWindow() public {
        _seed();
        // Adding exactly the seed amounts again keeps the ratio exact, so the price never moves
        // while observations are written at irregular block gaps.
        uint256[6] memory gaps = [uint256(1), 1, 3, 10, 40, 100];
        for (uint256 i; i < gaps.length; ++i) {
            vm.roll(block.number + gaps[i]);
            _add(lp2, INITIAL_RISK, INITIAL_SAFE);
            assertEq(pool.spotPrice(), INITIAL_PRICE);
            for (uint32 w = 1; w <= 63; ++w) {
                assertEq(pool.twapPrice(w), INITIAL_PRICE);
            }
        }
        vm.roll(block.number + 1000);
        for (uint32 w = 1; w <= 63; ++w) {
            assertEq(pool.twapPrice(w), INITIAL_PRICE);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // (b) a swap only counts from the next block
    // ---------------------------------------------------------------------------------------------

    function test_TwapPrice_SwapInCurrentBlockDoesNotMoveTwap() public {
        _seed();
        vm.roll(START_BLOCK + 20);
        _swap(address(safe), 300e6); // some history that is not flat
        vm.roll(START_BLOCK + 30);

        uint256[64] memory before;
        for (uint32 w = 1; w <= 63; ++w) {
            before[w] = pool.twapPrice(w);
        }
        (uint256 cumulativeBefore,) = pool.currentCumulative();

        _swap(address(risk), 200_000e18); // a large move down
        assertLt(pool.spotPrice(), INITIAL_PRICE * 8 / 10);
        _swap(address(safe), 1000e6);
        _add(lp2, 10_000e18, 1_000_000e6);
        _remove(lp2, pool.balanceOf(lp2) / 2);

        for (uint32 w = 1; w <= 63; ++w) {
            assertEq(pool.twapPrice(w), before[w]);
        }
        (uint256 cumulativeAfter,) = pool.currentCumulative();
        assertEq(cumulativeAfter, cumulativeBefore);
    }

    function test_TwapPrice_SwapMovesTwapByExactFractionNextBlock() public {
        uint32[5] memory windows = [uint32(1), 2, 7, 10, 63];
        for (uint256 i; i < windows.length; ++i) {
            uint256 snapshot = vm.snapshotState();
            uint32 w = windows[i];
            _seed();
            // A proportional add leaves the price at P0 and puts an observation at the anchor block.
            uint256 anchorBlock = START_BLOCK + 10;
            vm.roll(anchorBlock);
            _add(lp2, INITIAL_RISK, INITIAL_SAFE);

            // The swap lands in the last block of the window that ends at anchorBlock + w.
            vm.roll(anchorBlock + w - 1);
            _swap(address(risk), 100_000e18);
            uint256 p1 = pool.spotPrice();
            assertLt(p1, INITIAL_PRICE);
            assertEq(pool.twapPrice(w), INITIAL_PRICE, "same block: unchanged");

            // One block later the window holds w - 1 blocks that started at P0 and one at P1, so the
            // average drops by exactly (P0 - P1) / w, rounded so that the result is floored.
            vm.roll(anchorBlock + w);
            uint256 twap = pool.twapPrice(w);
            assertEq(twap, ((w - 1) * INITIAL_PRICE + p1) / w);
            assertEq(INITIAL_PRICE - twap, (INITIAL_PRICE - p1 + w - 1) / w);
            assertEq(pool.twapPrice(1), p1, "a one-block window is the new start-of-block price");

            vm.revertToState(snapshot);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // (c) known answer
    // ---------------------------------------------------------------------------------------------

    /// @dev Hand-built sequence (prices are reserveSafe * 1e30 / reserveRisk, swaps use the 0.3% fee):
    ///        block 100  seed 1,000,000 MON / 17,300 USD                  A = 17_300_000_000_000_000
    ///        block 102  sell 50,000 MON                                  B = 15_693_851_956_190_476
    ///        block 105  sell 2,000 USD of MON..., then sell 10,000 MON   C = 19_728_148_779_752_045
    ///                                                                    D = 19_314_166_925_279_023
    ///      Start-of-block prices: blocks 101-102 = A, 103-105 = B, 106-110 = D (C never lasts a block).
    ///      Observations: (100, 0), (102, 2A), (105, 2A + 3B). At block 110 the cumulative is
    ///      2A + 3B + 5D = 178_252_390_494_966_543.
    function test_TwapPrice_KnownAnswerSequence() public {
        _seed();
        assertEq(pool.spotPrice(), 17_300_000_000_000_000);

        vm.roll(102);
        assertEq(_swap(address(risk), 50_000e18), 821_455_446);
        assertEq(pool.spotPrice(), 15_693_851_956_190_476);

        vm.roll(105);
        assertEq(_swap(address(safe), 2000e6), 113_341_180_143_297_328_219_290);
        assertEq(pool.spotPrice(), 19_728_148_779_752_045);
        assertEq(_swap(address(risk), 10_000e18), 194_618_086);
        assertEq(pool.spotPrice(), 19_314_166_925_279_023);

        assertEq(pool.observationCount(), 3);
        assertEq(pool.observationAt(2).blockNumber, 100);
        assertEq(pool.observationAt(2).priceCumulative, 0);
        assertEq(pool.observationAt(1).blockNumber, 102);
        assertEq(pool.observationAt(1).priceCumulative, 34_600_000_000_000_000);
        assertEq(pool.observationAt(0).blockNumber, 105);
        assertEq(pool.observationAt(0).priceCumulative, 81_681_555_868_571_428);

        vm.roll(110);
        (uint256 cumulative, uint64 blockNumber) = pool.currentCumulative();
        assertEq(cumulative, 178_252_390_494_966_543);
        assertEq(blockNumber, 110);

        // Windows 1-5 anchor on block 105: 5D / 5.
        for (uint32 w = 1; w <= 5; ++w) {
            assertEq(pool.twapPrice(w), 19_314_166_925_279_023);
        }
        // Windows 6-8 anchor on block 102: (3B + 5D) / 8.
        for (uint32 w = 6; w <= 8; ++w) {
            assertEq(pool.twapPrice(w), 17_956_548_811_870_817);
        }
        // Windows 9-10 anchor on block 100, and longer ones fall back to it: (2A + 3B + 5D) / 10.
        for (uint32 w = 9; w <= 63; ++w) {
            assertEq(pool.twapPrice(w), 17_825_239_049_496_654);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // (d) history shorter than the window
    // ---------------------------------------------------------------------------------------------

    function test_TwapPrice_ShortHistoryFallsBackToOldestObservation() public {
        _seed();
        vm.roll(START_BLOCK + 3);
        _swap(address(risk), 30_000e18);
        uint256 b = pool.spotPrice();
        vm.roll(START_BLOCK + 5);

        // Blocks 101-103 started at the seed price, blocks 104-105 at B.
        uint256 expected = (3 * INITIAL_PRICE + 2 * b) / 5;
        assertEq(pool.twapPrice(20), expected);
        assertEq(pool.twapPrice(63), expected);
        assertEq(pool.twapPrice(6), expected);
        assertEq(pool.twapPrice(5), expected, "anchor exactly at the seed block");
        assertEq(pool.twapPrice(4), expected, "newest observation at or before block 101 is the seed");
        assertEq(pool.twapPrice(2), b, "anchors on the swap block");
        assertEq(pool.twapPrice(1), b);
    }

    function test_TwapPrice_CreationBlockReturnsSpot() public {
        _seed();
        for (uint32 w = 1; w <= 63; ++w) {
            assertEq(pool.twapPrice(w), INITIAL_PRICE);
        }
        // With no elapsed block there is no average yet, so a same-block trade is visible.
        _swap(address(risk), 100_000e18);
        assertEq(pool.twapPrice(10), pool.spotPrice());
        vm.roll(START_BLOCK + 1);
        assertEq(pool.twapPrice(10), pool.spotPrice());
        assertLt(pool.twapPrice(10), INITIAL_PRICE);
    }

    function test_TwapPrice_IdlePoolReturnsSpot() public {
        _seed();
        vm.roll(START_BLOCK + 4);
        _swap(address(safe), 1000e6);
        vm.roll(START_BLOCK + 500);
        // The newest observation is older than every window: the average is the price since then.
        for (uint32 w = 1; w <= 63; ++w) {
            assertEq(pool.twapPrice(w), pool.spotPrice());
        }
    }

    // ---------------------------------------------------------------------------------------------
    // (e) wrap-around of the ring buffer
    // ---------------------------------------------------------------------------------------------

    function test_TwapPrice_WrapAroundMatchesReference() public {
        _seed();
        for (uint256 i = 1; i <= 150; ++i) {
            vm.roll(START_BLOCK + i);
            if (i % 2 == 0) {
                _swap(address(risk), (i % 7 + 1) * 3000e18);
            } else {
                _swap(address(safe), (i % 5 + 1) * 40e6);
            }
            if (i % 3 == 0) _swap(address(safe), 25e6); // a second trade in the same block
            // Every window around the moment the ring fills and starts overwriting, a sample elsewhere.
            if ((i >= 60 && i <= 70) || i % 10 == 0) {
                _assertAllWindowsMatchReference();
            } else {
                _assertTwapMatchesReference(1);
                _assertTwapMatchesReference(i % 63 + 1);
                _assertTwapMatchesReference(63);
            }
        }

        assertEq(pool.observationCount(), 64);
        assertEq(refBlocks.length, 151);
        assertEq(pool.observationAt(0).blockNumber, START_BLOCK + 150);
        assertEq(pool.observationAt(63).blockNumber, START_BLOCK + 87);
        _assertObservationsMatchReference();

        // Queries in later blocks, with no new observation, still match.
        uint256[5] memory gaps = [uint256(1), 1, 30, 32, 100];
        for (uint256 i; i < gaps.length; ++i) {
            vm.roll(block.number + gaps[i]);
            _assertAllWindowsMatchReference();
        }
    }

    function test_TwapPrice_FullRingAlwaysHoldsQualifyingAnchor() public {
        _seed();
        for (uint256 i = 1; i <= 64; ++i) {
            vm.roll(START_BLOCK + i);
            _swap(i % 2 == 0 ? address(risk) : address(safe), i % 2 == 0 ? 5000e18 : 90e6);
        }
        // The seed observation has been overwritten; the oldest stored one is block 101.
        assertEq(pool.observationAt(63).blockNumber, START_BLOCK + 1);
        // At block 164 the 63-block window anchors exactly on the oldest stored observation.
        assertEq(block.number, START_BLOCK + 64);
        _assertTwapMatchesReference(63);
        IConstantProductPool.Observation memory oldest = pool.observationAt(63);
        (uint256 cumulative,) = pool.currentCumulative();
        assertEq(pool.twapPrice(63), (cumulative - oldest.priceCumulative) / 63);
    }

    // ---------------------------------------------------------------------------------------------
    // (f) sparse activity
    // ---------------------------------------------------------------------------------------------

    function test_TwapPrice_SparseActivityMatchesReference() public {
        _seed();
        uint256[14] memory gaps = [uint256(1), 200, 7, 1000, 63, 64, 65, 1, 1, 100_000, 2, 62, 31, 5];
        for (uint256 i; i < gaps.length; ++i) {
            vm.roll(block.number + gaps[i]);
            if (i % 3 == 0) {
                _swap(address(risk), (i + 1) * 7000e18);
            } else if (i % 3 == 1) {
                _swap(address(safe), (i + 1) * 60e6);
            } else {
                _add(lp2, (i + 1) * 1000e18, 1_000_000e6);
            }
            _assertAllWindowsMatchReference();

            // Idle blocks between actions, around the window limits.
            uint256 snapshot = vm.snapshotState();
            uint256[4] memory idle = [uint256(1), 62, 1, 2];
            for (uint256 j; j < idle.length; ++j) {
                vm.roll(block.number + idle[j]);
                _assertAllWindowsMatchReference();
            }
            vm.revertToState(snapshot);
        }
        _assertObservationsMatchReference();
    }

    function test_TwapPrice_SparseActivityOverFullRingMatchesReference() public {
        _seed();
        for (uint256 i = 1; i <= 90; ++i) {
            // Gaps of 1 to 9 blocks, with a long pause every 17 steps.
            vm.roll(block.number + (i % 17 == 0 ? 500 : (i * 7) % 9 + 1));
            _swap(i % 2 == 0 ? address(risk) : address(safe), i % 2 == 0 ? (i % 4 + 1) * 4000e18 : (i % 3 + 1) * 70e6);
            _assertAllWindowsMatchReference();
        }
        _assertObservationsMatchReference();
    }

    // ---------------------------------------------------------------------------------------------
    // (g) window validation
    // ---------------------------------------------------------------------------------------------

    function test_TwapPrice_RevertsOnZeroWindow() public {
        _seed();
        vm.expectRevert(IConstantProductPool.InvalidWindow.selector);
        pool.twapPrice(0);
    }

    function test_TwapPrice_RevertsAboveMaxWindow() public {
        _seed();
        vm.roll(START_BLOCK + 100);
        vm.expectRevert(IConstantProductPool.InvalidWindow.selector);
        pool.twapPrice(64);
        vm.expectRevert(IConstantProductPool.InvalidWindow.selector);
        pool.twapPrice(type(uint32).max);
        assertEq(pool.twapPrice(63), INITIAL_PRICE);
    }

    function test_TwapPrice_RevertsOnEmptyPool() public {
        vm.expectRevert(IConstantProductPool.InsufficientLiquidity.selector);
        pool.twapPrice(1);
        vm.expectRevert(IConstantProductPool.InvalidWindow.selector);
        pool.twapPrice(0);
    }

    function test_TwapPrice_EarlyBlockNumbersDoNotUnderflow() public {
        vm.roll(2);
        _seed();
        vm.roll(5);
        for (uint32 w = 1; w <= 63; ++w) {
            assertEq(pool.twapPrice(w), INITIAL_PRICE);
        }
        _swap(address(risk), 10_000e18);
        vm.roll(6);
        _assertAllWindowsMatchReference();
    }
}

/// @notice The 192-bit accumulator wraps instead of reverting; differences stay exact.
contract ConstantProductPoolAccumulatorWrapTest is ConstantProductPoolBase {
    function _deployPool(address riskAsset, address safeAsset, uint16 feeBps)
        internal
        override
        returns (ConstantProductPool)
    {
        return new ConstantProductPoolHarness(riskAsset, safeAsset, feeBps);
    }

    function test_TwapPrice_ExactAcrossAccumulatorWrap() public {
        _seed();
        // Five blocks at the seed price from overflowing 2^192.
        uint192 start = type(uint192).max - SafeCast.toUint192(5 * INITIAL_PRICE);
        ConstantProductPoolHarness(address(pool)).harnessSetNewestCumulative(start);
        refCumulatives[0] = start; // the reference keeps the unwrapped sum in 256 bits

        bool wrapped;
        for (uint256 i = 1; i <= 80; ++i) {
            vm.roll(START_BLOCK + i);
            _swap(i % 2 == 0 ? address(risk) : address(safe), i % 2 == 0 ? 6000e18 : 100e6);
            wrapped = wrapped || pool.observationAt(0).priceCumulative < start;
            _assertAllWindowsMatchReference();
            (uint256 cumulative,) = pool.currentCumulative();
            assertEq(cumulative, _refCumulativeNow() % 2 ** 192);
        }
        assertTrue(wrapped, "the accumulator crossed 2^192");
    }

    function test_ExtremePriceDoesNotLockPool() public {
        // 2^127 raw safe units against 1e6 raw risk units: about 1.7e62 per block, above 2^192.
        _add(lp, 1e6, 2 ** 127);
        assertGt(pool.spotPrice(), type(uint192).max);

        vm.roll(START_BLOCK + 3);
        _swap(address(risk), 1e5);
        assertEq(pool.observationCount(), 2);
        pool.twapPrice(1);
        pool.twapPrice(63);
        pool.currentCumulative();

        vm.roll(START_BLOCK + 9);
        (uint256 riskOut, uint256 safeOut) = _remove(lp, pool.balanceOf(lp));
        assertGt(riskOut, 0);
        assertGt(safeOut, 0);
        assertEq(pool.observationCount(), 3);
    }
}
