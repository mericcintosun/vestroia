// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import { IConstantProductPool } from "../../src/interfaces/IConstantProductPool.sol";
import { ConstantProductPool } from "../../src/market/ConstantProductPool.sol";
import { TestToken } from "../../src/tokens/TestToken.sol";

/// @notice Shared fixture for the pool tests (risk asset with 18 decimals, safe asset with 6) and a
///         naive TWAP reference model: an unbounded list of every observation the pool should have
///         written, searched linearly.
abstract contract ConstantProductPoolBase is Test {
    uint16 internal constant FEE_BPS = 30;
    uint256 internal constant INITIAL_RISK = 1_000_000e18;
    uint256 internal constant INITIAL_SAFE = 17_300e6;
    /// @dev 0.0173 safe tokens per risk token: 17,300 / 1,000,000.
    uint256 internal constant INITIAL_PRICE = 0.0173e18;
    uint256 internal constant START_BLOCK = 100;

    TestToken internal risk;
    TestToken internal safe;
    ConstantProductPool internal pool;

    address internal tokenOwner = makeAddr("tokenOwner");
    address internal lp = makeAddr("lp");
    address internal lp2 = makeAddr("lp2");
    address internal trader = makeAddr("trader");

    // Reference model: every (block, cumulative) the pool should have recorded, oldest first.
    uint256[] internal refBlocks;
    uint256[] internal refCumulatives;

    function setUp() public virtual {
        vm.roll(START_BLOCK);
        risk = new TestToken("Test MON", "tMON", 18, tokenOwner, 0, 0);
        safe = new TestToken("Test USD", "tUSD", 6, tokenOwner, 1000e6, 1 days);
        vm.startPrank(tokenOwner);
        risk.setMinter(address(this), true);
        safe.setMinter(address(this), true);
        vm.stopPrank();
        pool = _deployPool(address(risk), address(safe), FEE_BPS);
    }

    /// @dev Overridden by tests that need a harness instead of the production contract.
    function _deployPool(address riskAsset, address safeAsset, uint16 feeBps)
        internal
        virtual
        returns (ConstantProductPool)
    {
        return new ConstantProductPool(riskAsset, safeAsset, feeBps);
    }

    // ---------------------------------------------------------------------------------------------
    // Actions (each one keeps the reference model in step with the pool)
    // ---------------------------------------------------------------------------------------------

    function _fund(address account, uint256 riskAmount, uint256 safeAmount) internal {
        risk.mint(account, riskAmount);
        safe.mint(account, safeAmount);
        vm.startPrank(account);
        risk.approve(address(pool), type(uint256).max);
        safe.approve(address(pool), type(uint256).max);
        vm.stopPrank();
    }

    function _seed() internal returns (uint256 shares) {
        (,, shares) = _add(lp, INITIAL_RISK, INITIAL_SAFE);
    }

    function _add(address provider, uint256 riskAmount, uint256 safeAmount)
        internal
        returns (uint256 riskUsed, uint256 safeUsed, uint256 shares)
    {
        _fund(provider, riskAmount, safeAmount);
        (uint256 preRisk, uint256 preSafe) = _reserves();
        vm.prank(provider);
        (riskUsed, safeUsed, shares) = pool.addLiquidity(riskAmount, safeAmount, 0, provider);
        _refRecord(preRisk, preSafe);
    }

    function _remove(address provider, uint256 shares) internal returns (uint256 riskOut, uint256 safeOut) {
        (uint256 preRisk, uint256 preSafe) = _reserves();
        vm.prank(provider);
        (riskOut, safeOut) = pool.removeLiquidity(shares, 0, 0, provider);
        _refRecord(preRisk, preSafe);
    }

    function _swap(address tokenIn, uint256 amountIn) internal returns (uint256 amountOut) {
        TestToken(tokenIn).mint(trader, amountIn);
        vm.prank(trader);
        TestToken(tokenIn).approve(address(pool), amountIn);
        (uint256 preRisk, uint256 preSafe) = _reserves();
        vm.prank(trader);
        amountOut = pool.swapExactIn(tokenIn, amountIn, 0, trader);
        _refRecord(preRisk, preSafe);
    }

    function _reserves() internal view returns (uint256 reserveRisk, uint256 reserveSafe) {
        (reserveRisk, reserveSafe) = pool.getReserves();
    }

    // ---------------------------------------------------------------------------------------------
    // Reference model
    // ---------------------------------------------------------------------------------------------

    /// @dev Price from reserves with plain integer math, independent of the pool's code.
    function _refPrice(uint256 reserveRisk, uint256 reserveSafe) internal view returns (uint256) {
        return reserveSafe * pool.priceScale() / reserveRisk;
    }

    /// @dev Call after every successful state-changing pool call, with the reserves from before it.
    function _refRecord(uint256 preRisk, uint256 preSafe) internal {
        uint256 length = refBlocks.length;
        if (length == 0) {
            // The first provision: history starts in this block with nothing accrued.
            refBlocks.push(block.number);
            refCumulatives.push(0);
            return;
        }
        uint256 lastBlock = refBlocks[length - 1];
        if (block.number > lastBlock) {
            refCumulatives.push(refCumulatives[length - 1] + _refPrice(preRisk, preSafe) * (block.number - lastBlock));
            refBlocks.push(block.number);
        }
    }

    function _refCumulativeNow() internal view returns (uint256) {
        uint256 length = refBlocks.length;
        (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
        return refCumulatives[length - 1] + _refPrice(reserveRisk, reserveSafe) * (block.number - refBlocks[length - 1]);
    }

    function _refTwap(uint256 windowBlocks) internal view returns (uint256) {
        uint256 target = block.number >= windowBlocks ? block.number - windowBlocks : 0;
        uint256 anchor; // the oldest observation unless a newer one qualifies
        for (uint256 i = refBlocks.length; i > 0; --i) {
            if (refBlocks[i - 1] <= target) {
                anchor = i - 1;
                break;
            }
        }
        uint256 elapsed = block.number - refBlocks[anchor];
        if (elapsed == 0) {
            (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
            return _refPrice(reserveRisk, reserveSafe);
        }
        return (_refCumulativeNow() - refCumulatives[anchor]) / elapsed;
    }

    function _assertTwapMatchesReference(uint256 windowBlocks) internal view {
        assertEq(
            pool.twapPrice(SafeCast.toUint32(windowBlocks)),
            _refTwap(windowBlocks),
            string.concat("twap mismatch, window ", vm.toString(windowBlocks))
        );
    }

    function _assertAllWindowsMatchReference() internal view {
        uint256 maxWindow = pool.maxTwapWindow();
        for (uint256 w = 1; w <= maxWindow; ++w) {
            _assertTwapMatchesReference(w);
        }
    }

    function _assertObservationsMatchReference() internal view {
        uint256 length = refBlocks.length;
        uint256 count = pool.observationCount();
        assertEq(count, length < 64 ? length : 64, "observation count");
        for (uint256 age; age < count; ++age) {
            IConstantProductPool.Observation memory observation = pool.observationAt(age);
            assertEq(observation.blockNumber, refBlocks[length - 1 - age], "observation block");
            assertEq(observation.priceCumulative, refCumulatives[length - 1 - age], "observation cumulative");
        }
        (uint256 cumulative, uint64 blockNumber) = pool.currentCumulative();
        assertEq(cumulative, _refCumulativeNow(), "current cumulative");
        assertEq(blockNumber, block.number, "current block");
    }
}
