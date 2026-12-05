// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { IERC20Errors } from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import { IConstantProductPool } from "../../src/interfaces/IConstantProductPool.sol";
import { ConstantProductPool } from "../../src/market/ConstantProductPool.sol";
import { TestToken } from "../../src/tokens/TestToken.sol";
import { ConstantProductPoolBase } from "../utils/ConstantProductPoolBase.sol";

/// @dev A token that calls back into the pool while the pool pulls it, to prove the guard holds.
contract ReentrantToken is ERC20 {
    ConstantProductPool internal target;
    bytes internal payload;
    bytes public lastRevertData;

    constructor() ERC20("Reentrant", "RE") { }

    function arm(ConstantProductPool target_, bytes calldata payload_) external {
        (target, payload) = (target_, payload_);
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (address(target) != address(0)) {
            (bool ok, bytes memory data) = address(target).call(payload);
            if (ok) revert("reentered");
            lastRevertData = data;
        }
        return super.transferFrom(from, to, value);
    }
}

contract ConstantProductPoolTest is ConstantProductPoolBase {
    // ---------------------------------------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------------------------------------

    function test_Constructor_SetsImmutables() public view {
        assertEq(pool.riskAsset(), address(risk));
        assertEq(pool.safeAsset(), address(safe));
        assertEq(pool.feeBps(), FEE_BPS);
        assertEq(pool.priceScale(), 1e30, "10 ** (18 + 18 - 6)");
        assertEq(pool.maxTwapWindow(), 63);
        assertEq(pool.MINIMUM_LIQUIDITY(), 1000);
        assertEq(pool.OBSERVATION_CAPACITY(), 64);
        assertEq(pool.name(), "Vestroia Pool Share");
        assertEq(pool.symbol(), "VPS");
        assertEq(pool.decimals(), 18);
        assertEq(pool.observationCount(), 0);
    }

    function test_Constructor_RevertsOnZeroRiskAsset() public {
        vm.expectRevert(IConstantProductPool.ZeroAddress.selector);
        new ConstantProductPool(address(0), address(safe), FEE_BPS);
    }

    function test_Constructor_RevertsOnZeroSafeAsset() public {
        vm.expectRevert(IConstantProductPool.ZeroAddress.selector);
        new ConstantProductPool(address(risk), address(0), FEE_BPS);
    }

    function test_Constructor_RevertsOnSameAsset() public {
        vm.expectRevert(IConstantProductPool.InvalidToken.selector);
        new ConstantProductPool(address(risk), address(risk), FEE_BPS);
    }

    function test_Constructor_RevertsOnFeeAtOrAboveLimit() public {
        vm.expectRevert(IConstantProductPool.InvalidFee.selector);
        new ConstantProductPool(address(risk), address(safe), 1000);
        vm.expectRevert(IConstantProductPool.InvalidFee.selector);
        new ConstantProductPool(address(risk), address(safe), type(uint16).max);
        assertEq(new ConstantProductPool(address(risk), address(safe), 999).feeBps(), 999);
        assertEq(new ConstantProductPool(address(risk), address(safe), 0).feeBps(), 0);
    }

    function test_Constructor_RevertsWhenSafeDecimalsExceedRiskPlus18() public {
        TestToken riskZero = new TestToken("R", "R", 0, tokenOwner, 0, 0);
        TestToken safe19 = new TestToken("S", "S", 19, tokenOwner, 0, 0);
        vm.expectRevert(IConstantProductPool.InvalidToken.selector);
        new ConstantProductPool(address(riskZero), address(safe19), FEE_BPS);

        TestToken safe18 = new TestToken("S", "S", 18, tokenOwner, 0, 0);
        assertEq(new ConstantProductPool(address(riskZero), address(safe18), FEE_BPS).priceScale(), 1);
    }

    function test_Constructor_RevertsWhenPriceScaleCouldOverflowPrice() public {
        TestToken risk21 = new TestToken("R", "R", 21, tokenOwner, 0, 0);
        TestToken risk20 = new TestToken("R", "R", 20, tokenOwner, 0, 0);
        TestToken safeZero = new TestToken("S", "S", 0, tokenOwner, 0, 0);
        vm.expectRevert(IConstantProductPool.InvalidToken.selector);
        new ConstantProductPool(address(risk21), address(safeZero), FEE_BPS);
        assertEq(new ConstantProductPool(address(risk20), address(safeZero), FEE_BPS).priceScale(), 1e38);
    }

    function test_Constructor_PriceScaleForOtherDecimals() public {
        TestToken risk8 = new TestToken("BTC", "BTC", 8, tokenOwner, 0, 0);
        TestToken safe18 = new TestToken("DAI", "DAI", 18, tokenOwner, 0, 0);
        assertEq(new ConstantProductPool(address(risk8), address(safe18), FEE_BPS).priceScale(), 1e8);
        assertEq(new ConstantProductPool(address(safe18), address(risk8), FEE_BPS).priceScale(), 1e28);
    }

    // ---------------------------------------------------------------------------------------------
    // addLiquidity
    // ---------------------------------------------------------------------------------------------

    function test_AddLiquidity_FirstProvisionMintsSqrtMinusLocked() public {
        _fund(lp, INITIAL_RISK, INITIAL_SAFE);
        vm.prank(lp);
        (uint256 riskUsed, uint256 safeUsed, uint256 shares) = pool.addLiquidity(INITIAL_RISK, INITIAL_SAFE, 0, lp);

        // sqrt(1e24 * 1.73e10) = 131529464379659054.67...
        assertEq(riskUsed, INITIAL_RISK);
        assertEq(safeUsed, INITIAL_SAFE);
        assertEq(shares, 131_529_464_379_658_054);
        assertEq(pool.balanceOf(lp), shares);
        assertEq(pool.balanceOf(address(0xdead)), 1000);
        assertEq(pool.totalSupply(), 131_529_464_379_659_054);

        (uint128 reserveRisk, uint128 reserveSafe) = pool.getReserves();
        assertEq(reserveRisk, INITIAL_RISK);
        assertEq(reserveSafe, INITIAL_SAFE);
        assertEq(risk.balanceOf(address(pool)), INITIAL_RISK);
        assertEq(safe.balanceOf(address(pool)), INITIAL_SAFE);
        assertEq(risk.balanceOf(lp), 0);
        assertEq(safe.balanceOf(lp), 0);
    }

    function test_AddLiquidity_FirstProvisionRecordsInitialObservation() public {
        _seed();
        assertEq(pool.observationCount(), 1);
        IConstantProductPool.Observation memory observation = pool.observationAt(0);
        assertEq(observation.blockNumber, START_BLOCK);
        assertEq(observation.priceCumulative, 0);
    }

    function test_AddLiquidity_FirstProvisionEmitsEvents() public {
        _fund(lp, INITIAL_RISK, INITIAL_SAFE);
        vm.expectEmit(address(pool));
        emit IConstantProductPool.Sync(SafeCast.toUint128(INITIAL_RISK), SafeCast.toUint128(INITIAL_SAFE));
        vm.expectEmit(address(pool));
        emit IConstantProductPool.LiquidityAdded(lp, lp2, INITIAL_RISK, INITIAL_SAFE, 131_529_464_379_658_054);
        vm.prank(lp);
        pool.addLiquidity(INITIAL_RISK, INITIAL_SAFE, 0, lp2);
        assertEq(pool.balanceOf(lp2), 131_529_464_379_658_054);
    }

    function test_AddLiquidity_RevertsWhenFirstProvisionTooSmall() public {
        _fund(lp, 1001, 1001);
        vm.prank(lp);
        vm.expectRevert(IConstantProductPool.ZeroAmount.selector);
        pool.addLiquidity(1000, 1000, 0, lp); // sqrt = 1000, nothing left after the lock

        vm.prank(lp);
        (,, uint256 shares) = pool.addLiquidity(1001, 1001, 0, lp);
        assertEq(shares, 1);
    }

    function test_AddLiquidity_MinimumLiquidityStaysLocked() public {
        uint256 shares = _seed();
        _remove(lp, shares);
        assertEq(pool.totalSupply(), 1000);
        assertEq(pool.balanceOf(address(0xdead)), 1000);
        (uint128 reserveRisk, uint128 reserveSafe) = pool.getReserves();
        assertGt(reserveRisk, 0);
        assertGt(reserveSafe, 0);
        // The locked fraction of the reserves (1000 / supply) cannot be withdrawn by anyone.
        assertEq(reserveRisk, INITIAL_RISK - INITIAL_RISK * shares / (shares + 1000));
    }

    function test_AddLiquidity_LaterProvisionCapsSafeAtRatio() public {
        uint256 seedShares = _seed();
        uint256 supply = seedShares + 1000;
        // Offer twice the safe asset the ratio needs: all the risk asset and half the safe are used.
        _fund(lp2, 10_000e18, 346e6);
        vm.prank(lp2);
        (uint256 riskUsed, uint256 safeUsed, uint256 shares) = pool.addLiquidity(10_000e18, 346e6, 0, lp2);
        assertEq(riskUsed, 10_000e18);
        assertEq(safeUsed, 173e6);
        assertEq(shares, 10_000e18 * supply / INITIAL_RISK);
        assertEq(safe.balanceOf(lp2), 173e6, "unused safe stays with the provider");
        assertEq(risk.balanceOf(lp2), 0);
        assertEq(pool.spotPrice(), INITIAL_PRICE, "price unchanged");
    }

    function test_AddLiquidity_LaterProvisionCapsRiskAtRatio() public {
        uint256 seedShares = _seed();
        uint256 supply = seedShares + 1000;
        _fund(lp2, 30_000e18, 173e6);
        vm.prank(lp2);
        (uint256 riskUsed, uint256 safeUsed, uint256 shares) = pool.addLiquidity(30_000e18, 173e6, 0, lp2);
        assertEq(riskUsed, 10_000e18);
        assertEq(safeUsed, 173e6);
        assertEq(shares, 173e6 * supply / INITIAL_SAFE);
        assertEq(risk.balanceOf(lp2), 20_000e18);
    }

    function test_AddLiquidity_LaterProvisionMintsMinOfBothRatios() public {
        _seed();
        // A swap leaves a ratio that does not divide evenly, so the two share formulas differ.
        _swap(address(risk), 12_345e18 + 6789);
        (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
        uint256 supply = pool.totalSupply();

        _fund(lp2, 777e18 + 1, 1_000_000e6);
        vm.prank(lp2);
        (uint256 riskUsed, uint256 safeUsed, uint256 shares) = pool.addLiquidity(777e18 + 1, 1_000_000e6, 0, lp2);
        uint256 expectedSafe = (777e18 + 1) * reserveSafe / reserveRisk;
        assertEq(riskUsed, 777e18 + 1);
        assertEq(safeUsed, expectedSafe);
        uint256 byRisk = riskUsed * supply / reserveRisk;
        uint256 bySafe = safeUsed * supply / reserveSafe;
        assertEq(shares, byRisk < bySafe ? byRisk : bySafe);
    }

    function test_AddLiquidity_RevertsBelowMinShares() public {
        uint256 seedShares = _seed();
        uint256 expected = 10_000e18 * (seedShares + 1000) / INITIAL_RISK;
        _fund(lp2, 10_000e18, 173e6);
        vm.prank(lp2);
        vm.expectRevert(
            abi.encodeWithSelector(IConstantProductPool.InsufficientShares.selector, expected, expected + 1)
        );
        pool.addLiquidity(10_000e18, 173e6, expected + 1, lp2);
    }

    function test_AddLiquidity_RevertsOnZeroAmounts() public {
        vm.startPrank(lp);
        vm.expectRevert(IConstantProductPool.ZeroAmount.selector);
        pool.addLiquidity(0, 1e6, 0, lp);
        vm.expectRevert(IConstantProductPool.ZeroAmount.selector);
        pool.addLiquidity(1e18, 0, 0, lp);
        vm.stopPrank();
    }

    function test_AddLiquidity_RevertsWhenLaterProvisionMintsNothing() public {
        _seed();
        // 1 wei of risk needs 0 of the safe asset at this ratio: no shares.
        _fund(lp2, 1, 1);
        vm.prank(lp2);
        vm.expectRevert(IConstantProductPool.ZeroAmount.selector);
        pool.addLiquidity(1, 1, 0, lp2);
    }

    function test_AddLiquidity_RevertsOnZeroRecipient() public {
        _fund(lp, INITIAL_RISK, INITIAL_SAFE);
        vm.prank(lp);
        vm.expectRevert(IConstantProductPool.ZeroAddress.selector);
        pool.addLiquidity(INITIAL_RISK, INITIAL_SAFE, 0, address(0));
    }

    function test_AddLiquidity_RevertsWhenReserveExceedsUint128() public {
        uint256 tooMuch = uint256(type(uint128).max) + 1;
        _fund(lp, tooMuch, 1e6);
        vm.prank(lp);
        vm.expectRevert(abi.encodeWithSelector(SafeCast.SafeCastOverflowedUintDowncast.selector, 128, tooMuch));
        pool.addLiquidity(tooMuch, 1e6, 0, lp);
    }

    // ---------------------------------------------------------------------------------------------
    // removeLiquidity
    // ---------------------------------------------------------------------------------------------

    function test_RemoveLiquidity_PaysProRata() public {
        uint256 shares = _seed();
        _swap(address(risk), 25_000e18);
        (uint256 reserveRisk, uint256 reserveSafe) = _reserves();
        uint256 supply = pool.totalSupply();
        uint256 burn = shares / 3;

        vm.prank(lp);
        (uint256 riskOut, uint256 safeOut) = pool.removeLiquidity(burn, 0, 0, lp2);
        assertEq(riskOut, burn * reserveRisk / supply);
        assertEq(safeOut, burn * reserveSafe / supply);
        assertEq(risk.balanceOf(lp2), riskOut);
        assertEq(safe.balanceOf(lp2), safeOut);
        assertEq(pool.balanceOf(lp), shares - burn);
        assertEq(pool.totalSupply(), supply - burn);
        (uint128 newRisk, uint128 newSafe) = pool.getReserves();
        assertEq(newRisk, reserveRisk - riskOut);
        assertEq(newSafe, reserveSafe - safeOut);
    }

    function test_RemoveLiquidity_EmitsEvents() public {
        uint256 shares = _seed();
        uint256 supply = shares + 1000;
        uint256 riskOut = shares * INITIAL_RISK / supply;
        uint256 safeOut = shares * INITIAL_SAFE / supply;
        vm.expectEmit(address(pool));
        emit IConstantProductPool.Sync(
            SafeCast.toUint128(INITIAL_RISK - riskOut), SafeCast.toUint128(INITIAL_SAFE - safeOut)
        );
        vm.expectEmit(address(pool));
        emit IConstantProductPool.LiquidityRemoved(lp, lp2, riskOut, safeOut, shares);
        vm.prank(lp);
        pool.removeLiquidity(shares, 0, 0, lp2);
    }

    function test_RemoveLiquidity_RevertsBelowMinRisk() public {
        uint256 shares = _seed();
        uint256 riskOut = shares * INITIAL_RISK / (shares + 1000);
        vm.prank(lp);
        vm.expectRevert(abi.encodeWithSelector(IConstantProductPool.InsufficientOutput.selector, riskOut, riskOut + 1));
        pool.removeLiquidity(shares, riskOut + 1, 0, lp);
    }

    function test_RemoveLiquidity_RevertsBelowMinSafe() public {
        uint256 shares = _seed();
        uint256 safeOut = shares * INITIAL_SAFE / (shares + 1000);
        vm.prank(lp);
        vm.expectRevert(abi.encodeWithSelector(IConstantProductPool.InsufficientOutput.selector, safeOut, safeOut + 1));
        pool.removeLiquidity(shares, 0, safeOut + 1, lp);
    }

    function test_RemoveLiquidity_RevertsOnZeroShares() public {
        _seed();
        vm.prank(lp);
        vm.expectRevert(IConstantProductPool.ZeroAmount.selector);
        pool.removeLiquidity(0, 0, 0, lp);
    }

    function test_RemoveLiquidity_OneSharePaysOnTheLargerSide() public {
        // A lopsided seed: 1e12 risk units against 2 safe units mints sqrt(2e12) = 1,414,213 shares.
        _fund(lp, 1e12, 2);
        vm.prank(lp);
        (,, uint256 shares) = pool.addLiquidity(1e12, 2, 0, lp);
        assertEq(shares, 1_414_213 - 1000);
        // 1e12 / 1,414,213 = 707,107.06 risk units and 2 / 1,414,213 = 0 safe units.
        (uint256 riskOut, uint256 safeOut) = _remove(lp, 1);
        assertEq(riskOut, 707_107);
        assertEq(safeOut, 0);
    }

    function test_RemoveLiquidity_RevertsWithoutShares() public {
        _seed();
        vm.prank(lp2);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, lp2, 0, 1));
        pool.removeLiquidity(1, 0, 0, lp2);
    }

    function test_RemoveLiquidity_RevertsOnZeroRecipient() public {
        uint256 shares = _seed();
        vm.prank(lp);
        vm.expectRevert(IConstantProductPool.ZeroAddress.selector);
        pool.removeLiquidity(shares, 0, 0, address(0));
    }

    // ---------------------------------------------------------------------------------------------
    // Swaps
    // ---------------------------------------------------------------------------------------------

    function test_SwapExactIn_RiskForSafeMatchesHandComputedOutput() public {
        _seed();
        // 1000e18 * 9970 * 17_300e6 / (1e24 * 10_000 + 1000e18 * 9970) = 17,230,920.6...
        uint256 amountOut = _swap(address(risk), 1000e18);
        assertEq(amountOut, 17_230_920);
        assertEq(safe.balanceOf(trader), 17_230_920);
        (uint128 reserveRisk, uint128 reserveSafe) = pool.getReserves();
        assertEq(reserveRisk, INITIAL_RISK + 1000e18, "full input, fee included, enters the reserve");
        assertEq(reserveSafe, INITIAL_SAFE - 17_230_920);
    }

    function test_SwapExactIn_SafeForRiskMatchesHandComputedOutput() public {
        _seed();
        // 100e6 * 9970 * 1e24 / (17_300e6 * 10_000 + 100e6 * 9970) = 5729.983850296269475910...e18
        uint256 amountOut = _swap(address(safe), 100e6);
        assertEq(amountOut, 5_729_983_850_296_269_475_910);
        assertEq(risk.balanceOf(trader), 5_729_983_850_296_269_475_910);
        (uint128 reserveRisk, uint128 reserveSafe) = pool.getReserves();
        assertEq(reserveRisk, INITIAL_RISK - 5_729_983_850_296_269_475_910);
        assertEq(reserveSafe, INITIAL_SAFE + 100e6);
    }

    function test_SwapExactIn_QuoteEqualsSwap() public {
        _seed();
        uint256 quotedRisk = pool.quoteExactIn(address(risk), 4321e18);
        assertEq(_swap(address(risk), 4321e18), quotedRisk);
        vm.roll(block.number + 1);
        uint256 quotedSafe = pool.quoteExactIn(address(safe), 987e6);
        assertEq(_swap(address(safe), 987e6), quotedSafe);
    }

    function test_SwapExactIn_FeeStaysInPool() public {
        _seed();
        uint256 k0 = INITIAL_RISK * INITIAL_SAFE;
        _swap(address(risk), 50_000e18);
        (uint256 r1, uint256 s1) = _reserves();
        assertGt(r1 * s1, k0);
        _swap(address(safe), 3000e6);
        (uint256 r2, uint256 s2) = _reserves();
        assertGt(r2 * s2, r1 * s1);

        // A zero-fee pool keeps k at least constant too (rounding is in the pool's favour).
        ConstantProductPool noFee = new ConstantProductPool(address(risk), address(safe), 0);
        risk.mint(lp2, INITIAL_RISK);
        safe.mint(lp2, INITIAL_SAFE);
        vm.startPrank(lp2);
        risk.approve(address(noFee), INITIAL_RISK);
        safe.approve(address(noFee), INITIAL_SAFE);
        noFee.addLiquidity(INITIAL_RISK, INITIAL_SAFE, 0, lp2);
        vm.stopPrank();
        risk.mint(trader, 50_000e18);
        vm.startPrank(trader);
        risk.approve(address(noFee), 50_000e18);
        noFee.swapExactIn(address(risk), 50_000e18, 0, trader);
        vm.stopPrank();
        (uint128 r3, uint128 s3) = noFee.getReserves();
        assertGe(uint256(r3) * s3, k0);
    }

    function test_SwapExactIn_RoundTripLosesFee() public {
        _seed();
        uint256 safeOut = _swap(address(risk), 1000e18);
        uint256 riskBack = _swap(address(safe), safeOut);
        assertLt(riskBack, 1000e18);
        // Two fee legs of 0.3% each, plus price impact: at least 0.59% lost.
        assertLt(riskBack, 1000e18 * 9941 / 10_000);
    }

    function test_SwapExactIn_EmitsEvents() public {
        _seed();
        risk.mint(trader, 1000e18);
        vm.prank(trader);
        risk.approve(address(pool), 1000e18);
        vm.expectEmit(address(pool));
        emit IConstantProductPool.Sync(
            SafeCast.toUint128(INITIAL_RISK + 1000e18), SafeCast.toUint128(INITIAL_SAFE - 17_230_920)
        );
        vm.expectEmit(address(pool));
        emit IConstantProductPool.Swap(trader, lp2, address(risk), 1000e18, 17_230_920);
        vm.prank(trader);
        pool.swapExactIn(address(risk), 1000e18, 17_230_920, lp2);
        assertEq(safe.balanceOf(lp2), 17_230_920);
    }

    function test_SwapExactIn_RevertsBelowMinOutput() public {
        _seed();
        risk.mint(trader, 1000e18);
        vm.startPrank(trader);
        risk.approve(address(pool), 1000e18);
        vm.expectRevert(
            abi.encodeWithSelector(IConstantProductPool.InsufficientOutput.selector, 17_230_920, 17_230_921)
        );
        pool.swapExactIn(address(risk), 1000e18, 17_230_921, trader);
        vm.stopPrank();
    }

    function test_SwapExactIn_RevertsOnZeroOutput() public {
        _seed();
        // 1e12 wei of risk is worth 0.0173 raw units of the safe asset.
        risk.mint(trader, 1e12);
        vm.startPrank(trader);
        risk.approve(address(pool), 1e12);
        vm.expectRevert(abi.encodeWithSelector(IConstantProductPool.InsufficientOutput.selector, 0, 0));
        pool.swapExactIn(address(risk), 1e12, 0, trader);
        vm.stopPrank();
        assertEq(pool.quoteExactIn(address(risk), 1e12), 0);
    }

    function test_SwapExactIn_RevertsOnForeignToken() public {
        _seed();
        TestToken other = new TestToken("O", "O", 18, tokenOwner, 0, 0);
        vm.expectRevert(IConstantProductPool.InvalidToken.selector);
        pool.swapExactIn(address(other), 1e18, 0, trader);
    }

    function test_SwapExactIn_RevertsOnZeroAmount() public {
        _seed();
        vm.expectRevert(IConstantProductPool.ZeroAmount.selector);
        pool.swapExactIn(address(risk), 0, 0, trader);
    }

    function test_SwapExactIn_RevertsOnZeroRecipient() public {
        _seed();
        vm.expectRevert(IConstantProductPool.ZeroAddress.selector);
        pool.swapExactIn(address(risk), 1e18, 0, address(0));
    }

    function test_SwapExactIn_RevertsOnEmptyPool() public {
        vm.expectRevert(IConstantProductPool.InsufficientLiquidity.selector);
        pool.swapExactIn(address(risk), 1e18, 0, trader);
    }

    function test_SwapExactIn_RevertsWithoutAllowance() public {
        _seed();
        risk.mint(trader, 1000e18);
        vm.prank(trader);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(pool), 0, 1000e18)
        );
        pool.swapExactIn(address(risk), 1000e18, 0, trader);
    }

    // ---------------------------------------------------------------------------------------------
    // quoteExactIn
    // ---------------------------------------------------------------------------------------------

    function test_QuoteExactIn_ReturnsZeroOnEmptyPool() public view {
        assertEq(pool.quoteExactIn(address(risk), 1e18), 0);
        assertEq(pool.quoteExactIn(address(safe), 1e6), 0);
    }

    function test_QuoteExactIn_ReturnsZeroForZeroAmount() public {
        _seed();
        assertEq(pool.quoteExactIn(address(risk), 0), 0);
        assertEq(pool.quoteExactIn(address(safe), 0), 0);
    }

    function test_QuoteExactIn_RevertsOnForeignToken() public {
        vm.expectRevert(IConstantProductPool.InvalidToken.selector);
        pool.quoteExactIn(address(0xBEEF), 1e18);
        _seed();
        vm.expectRevert(IConstantProductPool.InvalidToken.selector);
        pool.quoteExactIn(address(pool), 1e18);
    }

    function test_QuoteExactIn_HandComputedValues() public {
        _seed();
        assertEq(pool.quoteExactIn(address(risk), 1000e18), 17_230_920);
        assertEq(pool.quoteExactIn(address(safe), 100e6), 5_729_983_850_296_269_475_910);
    }

    // ---------------------------------------------------------------------------------------------
    // spotPrice, donations, reentrancy
    // ---------------------------------------------------------------------------------------------

    function test_SpotPrice_HandComputed18And6Decimals() public {
        _seed();
        // 17,300 USD for 1,000,000 MON = 0.0173 USD per MON.
        assertEq(pool.spotPrice(), 0.0173e18);
    }

    function test_SpotPrice_HandComputed8And18Decimals() public {
        TestToken btc = new TestToken("BTC", "BTC", 8, tokenOwner, 0, 0);
        TestToken dai = new TestToken("DAI", "DAI", 18, tokenOwner, 0, 0);
        vm.startPrank(tokenOwner);
        btc.setMinter(address(this), true);
        dai.setMinter(address(this), true);
        vm.stopPrank();
        ConstantProductPool btcPool = new ConstantProductPool(address(btc), address(dai), FEE_BPS);
        btc.mint(lp, 10e8);
        dai.mint(lp, 600_000e18);
        vm.startPrank(lp);
        btc.approve(address(btcPool), type(uint256).max);
        dai.approve(address(btcPool), type(uint256).max);
        btcPool.addLiquidity(10e8, 600_000e18, 0, lp);
        vm.stopPrank();
        // 600,000 DAI for 10 BTC = 60,000 DAI per BTC.
        assertEq(btcPool.spotPrice(), 60_000e18);
        vm.roll(block.number + 5);
        assertEq(btcPool.twapPrice(3), 60_000e18);

        // 1e8 * 9970 * 600_000e18 / (10e8 * 10_000 + 1e8 * 9970) = 54,396.65...e18 for one BTC.
        assertEq(btcPool.quoteExactIn(address(btc), 1e8), 54_396_653_632_808_947_894_880);
    }

    function test_SpotPrice_RevertsOnEmptyPool() public {
        vm.expectRevert(IConstantProductPool.InsufficientLiquidity.selector);
        pool.spotPrice();
    }

    function test_Donation_DoesNotChangeReservesOrPrice() public {
        _seed();
        uint256 quoteBefore = pool.quoteExactIn(address(safe), 500e6);
        risk.mint(address(pool), 123_456e18);
        safe.mint(address(pool), 999e6);

        (uint128 reserveRisk, uint128 reserveSafe) = pool.getReserves();
        assertEq(reserveRisk, INITIAL_RISK);
        assertEq(reserveSafe, INITIAL_SAFE);
        assertEq(pool.spotPrice(), INITIAL_PRICE);
        assertEq(pool.quoteExactIn(address(safe), 500e6), quoteBefore);
        assertEq(_swap(address(safe), 500e6), quoteBefore);

        // The donation is not paid out to providers either.
        uint256 supply = pool.totalSupply();
        (uint256 r, uint256 s) = _reserves();
        uint256 shares = pool.balanceOf(lp);
        (uint256 riskOut, uint256 safeOut) = _remove(lp, shares);
        assertEq(riskOut, shares * r / supply);
        assertEq(safeOut, shares * s / supply);
    }

    function test_Reentrancy_GuardBlocksCallbacks() public {
        ReentrantToken evil = new ReentrantToken();
        ConstantProductPool evilPool = new ConstantProductPool(address(evil), address(safe), FEE_BPS);
        evil.mint(lp, 2e24);
        safe.mint(lp, 2e10);
        vm.startPrank(lp);
        evil.approve(address(evilPool), type(uint256).max);
        safe.approve(address(evilPool), type(uint256).max);
        evilPool.addLiquidity(1e24, 1e10, 0, lp);

        bytes memory expected = abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        bytes[3] memory payloads = [
            abi.encodeCall(evilPool.swapExactIn, (address(safe), 1e6, 0, lp)),
            abi.encodeCall(evilPool.addLiquidity, (1e18, 1e6, 0, lp)),
            abi.encodeCall(evilPool.removeLiquidity, (1, 0, 0, lp))
        ];
        for (uint256 i; i < payloads.length; ++i) {
            evil.arm(evilPool, payloads[i]);
            evilPool.swapExactIn(address(evil), 1e18, 0, lp);
            assertEq(evil.lastRevertData(), expected);
        }
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------------------------------
    // Observation views
    // ---------------------------------------------------------------------------------------------

    function test_ObservationAt_RevertsOutOfRange() public {
        vm.expectRevert(abi.encodeWithSelector(IConstantProductPool.ObservationOutOfRange.selector, 0, 0));
        pool.observationAt(0);
        _seed();
        vm.expectRevert(abi.encodeWithSelector(IConstantProductPool.ObservationOutOfRange.selector, 1, 1));
        pool.observationAt(1);
    }

    function test_CurrentCumulative_RevertsOnEmptyPool() public {
        vm.expectRevert(IConstantProductPool.InsufficientLiquidity.selector);
        pool.currentCumulative();
    }

    function test_CurrentCumulative_AccruesWithoutWriting() public {
        _seed();
        vm.roll(START_BLOCK + 7);
        (uint256 cumulative, uint64 blockNumber) = pool.currentCumulative();
        assertEq(cumulative, 7 * INITIAL_PRICE);
        assertEq(blockNumber, START_BLOCK + 7);
        assertEq(pool.observationCount(), 1);
    }

    function test_Observe_AtMostOneObservationPerBlock() public {
        _seed();
        vm.roll(START_BLOCK + 3);
        _swap(address(risk), 1000e18);
        _swap(address(safe), 10e6);
        _add(lp2, 1000e18, 100e6);
        _remove(lp2, pool.balanceOf(lp2) / 2);
        assertEq(pool.observationCount(), 2);
        IConstantProductPool.Observation memory newest = pool.observationAt(0);
        assertEq(newest.blockNumber, START_BLOCK + 3);
        assertEq(newest.priceCumulative, 3 * INITIAL_PRICE);
    }

    function test_Observe_FailedCallWritesNothing() public {
        _seed();
        vm.roll(START_BLOCK + 3);
        vm.expectRevert(IConstantProductPool.ZeroAmount.selector);
        pool.swapExactIn(address(risk), 0, 0, trader);
        risk.mint(trader, 1e18);
        uint256 quoted = pool.quoteExactIn(address(risk), 1e18);
        vm.startPrank(trader);
        risk.approve(address(pool), 1e18);
        vm.expectRevert(
            abi.encodeWithSelector(IConstantProductPool.InsufficientOutput.selector, quoted, type(uint256).max)
        );
        pool.swapExactIn(address(risk), 1e18, type(uint256).max, trader);
        vm.stopPrank();
        assertEq(pool.observationCount(), 1);
    }
}
