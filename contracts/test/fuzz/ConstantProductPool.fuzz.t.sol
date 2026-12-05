// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import { IConstantProductPool } from "../../src/interfaces/IConstantProductPool.sol";
import { TestToken } from "../../src/tokens/TestToken.sol";
import { ConstantProductPoolBase } from "../utils/ConstantProductPoolBase.sol";

contract ConstantProductPoolFuzzTest is ConstantProductPoolBase {
    uint256 internal constant STEPS = 140;

    uint256 internal donatedRisk;
    uint256 internal donatedSafe;

    // ---------------------------------------------------------------------------------------------
    // Differential: twapPrice against the naive reference model
    // ---------------------------------------------------------------------------------------------

    /// @dev Random swaps, liquidity changes, donations and block jumps (including many actions in
    ///      one block and gaps far beyond the window). Enough steps advance the block to wrap the
    ///      64-slot ring in almost every run.
    function testFuzz_TwapMatchesReference(uint256 seed) public {
        _seed();
        for (uint256 step; step < STEPS; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            _randomRoll(rand);

            uint32 window = SafeCast.toUint32(1 + (rand >> 32) % 63);
            uint256 twapBefore = pool.twapPrice(window);
            _randomAction(rand >> 64);
            // Only the creation block, with no elapsed block to average, reports the live spot price.
            if (block.number > refBlocks[0]) {
                assertEq(pool.twapPrice(window), twapBefore, "an action moved the twap of its own block");
            }

            _assertTwapMatchesReference(window);
            _assertTwapMatchesReference(1 + (rand >> 160) % 63);
            _assertTwapMatchesReference(1);
            _assertTwapMatchesReference(63);
            if (step % 20 == 0) _assertObservationsMatchReference();
        }
        _assertAllWindowsMatchReference();
        _assertObservationsMatchReference();
        assertGt(refBlocks.length, 64, "the run did not wrap the ring");

        vm.roll(block.number + 1 + seed % 100);
        _assertAllWindowsMatchReference();
    }

    // ---------------------------------------------------------------------------------------------
    // Properties
    // ---------------------------------------------------------------------------------------------

    function testFuzz_SwapsNeverDecreaseK(uint256 seedRisk, uint256 seedSafe, uint256 seed) public {
        seedRisk = bound(seedRisk, 1e6, 1e30);
        seedSafe = bound(seedSafe, 1e6, 1e30);
        _add(lp, seedRisk, seedSafe);

        for (uint256 step; step < 40; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            if (rand % 3 == 0) vm.roll(block.number + 1);
            (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
            bool riskIn = (rand >> 8) % 2 == 0;
            address tokenIn = riskIn ? address(risk) : address(safe);
            // Anything from one raw unit to three times the input reserve, within the uint128 reserves.
            uint256 reserveIn = riskIn ? reserveRisk : reserveSafe;
            uint256 maxIn = 3 * reserveIn;
            if (maxIn > type(uint128).max - reserveIn) maxIn = type(uint128).max - reserveIn;
            if (maxIn == 0) continue;
            uint256 amountIn = bound(rand >> 16, 1, maxIn);
            uint256 quoted = pool.quoteExactIn(tokenIn, amountIn);
            if (quoted == 0) {
                _expectZeroOutputRevert(tokenIn, amountIn);
                continue;
            }
            assertEq(_swap(tokenIn, amountIn), quoted, "swap paid a different amount than quoted");

            (uint256 newRisk, uint256 newSafe) = _reserves();
            assertGe(newRisk * newSafe, reserveRisk * reserveSafe, "k decreased");
            assertGt(newRisk, 0);
            assertGt(newSafe, 0);
        }
    }

    function testFuzz_QuoteEqualsSwap(uint256 amountIn, bool riskIn) public {
        _seed();
        address tokenIn = riskIn ? address(risk) : address(safe);
        amountIn = bound(amountIn, 1, riskIn ? 1e30 : 1e16);
        uint256 quoted = pool.quoteExactIn(tokenIn, amountIn);
        if (quoted == 0) {
            _expectZeroOutputRevert(tokenIn, amountIn);
        } else {
            assertEq(_swap(tokenIn, amountIn), quoted);
        }
    }

    /// @dev A provider who adds and immediately removes everything never gets back more of either
    ///      asset than was deposited.
    function testFuzz_AddRemoveRoundTripNeverProfits(
        uint256 seedRisk,
        uint256 seedSafe,
        uint256 riskDesired,
        uint256 safeDesired
    ) public {
        seedRisk = bound(seedRisk, 1e6, 1e30);
        seedSafe = bound(seedSafe, 1e6, 1e30);
        _add(lp, seedRisk, seedSafe);
        riskDesired = bound(riskDesired, 1, 1e31);
        safeDesired = bound(safeDesired, 1, 1e31);

        _fund(lp2, riskDesired, safeDesired);
        vm.prank(lp2);
        try pool.addLiquidity(riskDesired, safeDesired, 0, lp2) returns (
            uint256 riskUsed, uint256 safeUsed, uint256 shares
        ) {
            (uint256 riskOut, uint256 safeOut) = _remove(lp2, shares);
            assertLe(riskOut, riskUsed, "risk profit");
            assertLe(safeOut, safeUsed, "safe profit");
        } catch (bytes memory reason) {
            assertEq(
                reason,
                abi.encodeWithSelector(IConstantProductPool.ZeroAmount.selector),
                "only a zero-share add may fail"
            );
        }
    }

    /// @dev Removing all of a provider's shares after arbitrary trading pays at most the provider's
    ///      pro-rata fraction of each reserve, and no add or remove ever lowers the reserves backing
    ///      one share, so nobody can extract value from the other providers.
    function testFuzz_RemoveAllNeverExceedsProRataShare(uint256 seed, uint256 riskDesired, uint256 safeDesired) public {
        _seed();
        riskDesired = bound(riskDesired, 1e15, 1e27);
        safeDesired = bound(safeDesired, 1e3, 1e13);
        (uint256 riskBacking, uint256 safeBacking) = _backingPerShare();
        _add(lp2, riskDesired, safeDesired);
        _assertBackingNotBelow(riskBacking, safeBacking);

        for (uint256 step; step < 25; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            if (rand % 2 == 0) vm.roll(block.number + 1 + (rand >> 8) % 5);
            _randomSwap(rand >> 16);
        }

        uint256 shares = pool.balanceOf(lp2);
        uint256 supply = pool.totalSupply();
        (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
        (uint256 riskBefore, uint256 safeBefore) = _backingPerShare();
        (uint256 riskOut, uint256 safeOut) = _remove(lp2, shares);
        assertLe(riskOut * supply, shares * reserveRisk, "more risk than the pro-rata share");
        assertLe(safeOut * supply, shares * reserveSafe, "more safe than the pro-rata share");
        assertEq(pool.balanceOf(lp2), 0);
        _assertBackingNotBelow(riskBefore, safeBefore);
    }

    /// @dev Every function, interleaved with direct token donations: the internal reserves always
    ///      equal the pool's token balances minus what was donated, so they never exceed them.
    function testFuzz_ReservesNeverExceedBalances(uint256 seed) public {
        _seed();
        _assertReservesBacked();
        for (uint256 step; step < 60; ++step) {
            uint256 rand = uint256(keccak256(abi.encode(seed, step)));
            _randomRoll(rand);
            _randomAction(rand >> 64);
            _assertReservesBacked();
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Random actions (sized against the reserves so they never revert)
    // ---------------------------------------------------------------------------------------------

    function _randomRoll(uint256 rand) internal {
        uint256 bucket = rand % 100;
        if (bucket < 25) return; // several actions in one block
        if (bucket < 70) {
            vm.roll(block.number + 1);
        } else if (bucket < 85) {
            vm.roll(block.number + 2 + (rand >> 8) % 9);
        } else if (bucket < 95) {
            vm.roll(block.number + 11 + (rand >> 8) % 90);
        } else {
            vm.roll(block.number + 101 + (rand >> 8) % 100_000);
        }
    }

    function _randomAction(uint256 rand) internal {
        uint256 kind = rand % 12;
        rand >>= 8;
        if (kind < 8) {
            _randomSwap(rand);
        } else if (kind < 10) {
            (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
            address provider = rand % 2 == 0 ? lp : lp2;
            uint256 riskDesired = reserveRisk * (1 + (rand >> 8) % 50) / 100;
            uint256 safeDesired = reserveSafe * (1 + (rand >> 16) % 60) / 100;
            if (riskDesired == 0 || safeDesired == 0) return;
            (uint256 riskBefore, uint256 safeBefore) = _backingPerShare();
            _add(provider, riskDesired, safeDesired);
            _assertBackingNotBelow(riskBefore, safeBefore);
        } else if (kind == 10) {
            address provider = rand % 2 == 0 ? lp : lp2;
            uint256 shares = pool.balanceOf(provider) * (1 + (rand >> 8) % 50) / 100;
            if (shares == 0) return;
            (uint256 riskBefore, uint256 safeBefore) = _backingPerShare();
            _remove(provider, shares);
            _assertBackingNotBelow(riskBefore, safeBefore);
        } else {
            uint256 riskGift = (rand >> 8) % 1000e18;
            uint256 safeGift = (rand >> 80) % 100e6;
            risk.mint(address(pool), riskGift);
            safe.mint(address(pool), safeGift);
            donatedRisk += riskGift;
            donatedSafe += safeGift;
        }
    }

    function _randomSwap(uint256 rand) internal {
        (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
        bool riskIn = rand % 2 == 0;
        // 0.1% to 20% of the input reserve.
        uint256 amountIn = (riskIn ? reserveRisk : reserveSafe) * (1 + (rand >> 8) % 200) / 1000;
        address tokenIn = riskIn ? address(risk) : address(safe);
        if (amountIn == 0 || pool.quoteExactIn(tokenIn, amountIn) == 0) return;
        _swap(tokenIn, amountIn);
    }

    // ---------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------

    /// @dev Reserves per share, scaled by 1e18 and rounded down.
    function _backingPerShare() internal view returns (uint256 riskPerShare, uint256 safePerShare) {
        (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
        uint256 supply = pool.totalSupply();
        return (reserveRisk * 1e18 / supply, reserveSafe * 1e18 / supply);
    }

    function _assertBackingNotBelow(uint256 riskBefore, uint256 safeBefore) internal view {
        (uint256 riskAfter, uint256 safeAfter) = _backingPerShare();
        assertGe(riskAfter, riskBefore, "risk backing per share dropped");
        assertGe(safeAfter, safeBefore, "safe backing per share dropped");
    }

    function _assertReservesBacked() internal view {
        (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
        assertEq(risk.balanceOf(address(pool)), reserveRisk + donatedRisk, "risk balance");
        assertEq(safe.balanceOf(address(pool)), reserveSafe + donatedSafe, "safe balance");
    }

    function _expectZeroOutputRevert(address tokenIn, uint256 amountIn) internal {
        TestToken(tokenIn).mint(trader, amountIn);
        vm.startPrank(trader);
        TestToken(tokenIn).approve(address(pool), amountIn);
        vm.expectRevert(abi.encodeWithSelector(IConstantProductPool.InsufficientOutput.selector, 0, 0));
        pool.swapExactIn(tokenIn, amountIn, 0, trader);
        vm.stopPrank();
    }
}
