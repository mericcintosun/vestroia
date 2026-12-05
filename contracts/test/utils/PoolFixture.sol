// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { ISpotMarket } from "../../src/interfaces/ISpotMarket.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { ConstantProductPool } from "../../src/market/ConstantProductPool.sol";
import { TestToken } from "../../src/tokens/TestToken.sol";
import { VestroiaVault } from "../../src/VestroiaVault.sol";

/// @notice Shared setup for tests that run the vault against the real pool and the real test
///         tokens: an 18-decimal risk asset, a 6-decimal safe asset, a seeded pool priced at 0.02
///         safe per risk, and an arbitrageur with unlimited inventory that moves the pool price.
/// @dev Override the `_pool*` and `_config` hooks to test other parameters.
abstract contract PoolFixture is Test {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant USD = 1e6; // one whole safe token
    uint256 internal constant RISK = 1e18; // one whole risk token
    uint256 internal constant PRICE_SCALE = 1e30; // 10 ** (18 + 18 - 6)
    uint256 internal constant P0 = 0.02e18;

    uint32 internal constant TWAP_WINDOW = 10;
    uint16 internal constant BAND_BPS = 500;
    uint16 internal constant MAX_DEVIATION_BPS = 200;
    uint16 internal constant FLOOR_90 = 9000;
    uint64 internal constant MULT_4X = 4e18;

    TestToken internal risk;
    TestToken internal safe;
    ConstantProductPool internal pool;
    VestroiaVault internal vault;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal keeper = makeAddr("keeper");
    address internal arbitrageur = makeAddr("arbitrageur");

    function setUp() public virtual {
        vm.roll(1000);
        vm.warp(1_800_000_000);

        safe = new TestToken("Vestroia Test USD", "tUSD", 6, address(this), 1000 * USD, 1 days);
        risk = new TestToken("Vestroia Test MON", "tMON", 18, address(this), 0, 0);
        safe.setMinter(address(this), true);
        risk.setMinter(address(this), true);

        pool = new ConstantProductPool(address(risk), address(safe), _poolFeeBps());
        uint256 seedSafe = _poolSeedSafe();
        uint256 seedRisk = CppiMath.toRisk(seedSafe, P0, PRICE_SCALE);
        safe.mint(address(this), seedSafe);
        risk.mint(address(this), seedRisk);
        safe.approve(address(pool), seedSafe);
        risk.approve(address(pool), seedRisk);
        pool.addLiquidity(seedRisk, seedSafe, 0, address(0xdead));

        vault = new VestroiaVault(_config());

        vm.startPrank(arbitrageur);
        safe.approve(address(pool), type(uint256).max);
        risk.approve(address(pool), type(uint256).max);
        vm.stopPrank();

        // Give the pool a history at least as long as the vault's window.
        _advance(TWAP_WINDOW);
    }

    // ------------------------------------------------------------------ hooks

    /// @notice Pool swap fee in basis points.
    function _poolFeeBps() internal pure virtual returns (uint16) {
        return 30;
    }

    /// @notice Safe-asset side of the pool's seed liquidity (the risk side is priced at P0).
    function _poolSeedSafe() internal pure virtual returns (uint256) {
        return 1_000_000 * USD;
    }

    function _config() internal view virtual returns (IVestroiaVault.Config memory) {
        return IVestroiaVault.Config({
            market: ISpotMarket(address(pool)),
            twapWindow: TWAP_WINDOW,
            rebalanceBandBps: BAND_BPS,
            maxDeviationBps: MAX_DEVIATION_BPS,
            minFloorBps: 5000,
            maxFloorBps: 9900,
            minMultiplierWad: 1e18,
            maxMultiplierWad: 6e18,
            minDeposit: 1e6
        });
    }

    // ---------------------------------------------------------------- helpers

    /// @notice Move `blocks` blocks forward (one second per block).
    function _advance(uint256 blocks) internal {
        vm.roll(block.number + blocks);
        vm.warp(block.timestamp + blocks);
    }

    /// @notice Mint `amount` of the safe asset to `account` and approve the vault for it.
    function _fund(address account, uint256 amount) internal {
        safe.mint(account, amount);
        vm.prank(account);
        safe.approve(address(vault), type(uint256).max);
    }

    /// @notice Fund `account` and open a 90% floor, 4x position with `amount`.
    function _open(address account, uint256 amount) internal {
        _open(account, amount, FLOOR_90, MULT_4X);
    }

    function _open(address account, uint256 amount, uint16 floorBps, uint64 multiplierWad) internal {
        _fund(account, amount);
        vm.prank(account);
        vault.open(amount, floorBps, multiplierWad);
    }

    function _spot() internal view returns (uint256) {
        return pool.spotPrice();
    }

    function _twap() internal view returns (uint256) {
        return pool.twapPrice(TWAP_WINDOW);
    }

    /// @notice Position value at the vault's valuation price (the pool TWAP), in safe-asset units.
    function _value(address account) internal view returns (uint256) {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        return p.safeBalance + CppiMath.toSafe(p.riskBalance, _twap(), PRICE_SCALE);
    }

    /// @notice Position value at the pool's spot price, in safe-asset units.
    function _valueAtSpot(address account) internal view returns (uint256) {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        return p.safeBalance + CppiMath.toSafe(p.riskBalance, _spot(), PRICE_SCALE);
    }

    function _exposure(address account) internal view returns (uint256) {
        return CppiMath.toSafe(vault.positionOf(account).riskBalance, _twap(), PRICE_SCALE);
    }

    /// @notice Swap as the arbitrageur until the pool's spot price reaches `targetPriceWad`.
    /// @dev Finds the smallest input that moves the spot price to or past the target by bisection
    ///      on the pool's own quote, so the result is exact for any fee. The TWAP does not move in
    ///      the same block; use _setPrice() when the valuation price should follow.
    /// @return tokenIn The asset the arbitrageur sold (zero address when no swap was needed).
    /// @return amountIn The amount sold.
    function _moveSpotTo(uint256 targetPriceWad) internal returns (address tokenIn, uint256 amountIn) {
        uint256 spot = pool.spotPrice();
        if (targetPriceWad == spot) return (address(0), 0);

        bool sellRisk = targetPriceWad < spot;
        tokenIn = sellRisk ? address(risk) : address(safe);
        (uint256 reserveRisk, uint256 reserveSafe) = pool.getReserves();

        uint256 low = 0;
        uint256 high = (sellRisk ? reserveRisk : reserveSafe) * 1000;
        require(_reaches(sellRisk, high, reserveRisk, reserveSafe, targetPriceWad), "PoolFixture: target out of range");
        while (high - low > 1) {
            uint256 mid = (low + high) >> 1;
            if (_reaches(sellRisk, mid, reserveRisk, reserveSafe, targetPriceWad)) high = mid;
            else low = mid;
        }
        amountIn = high;

        TestToken(tokenIn).mint(arbitrageur, amountIn);
        vm.prank(arbitrageur);
        pool.swapExactIn(tokenIn, amountIn, 0, arbitrageur);
    }

    /// @notice Move the spot price to `targetPriceWad` and let a full TWAP window pass, so the
    ///         vault's valuation price equals the new spot price exactly.
    function _setPrice(uint256 targetPriceWad) internal {
        _moveSpotTo(targetPriceWad);
        _advance(TWAP_WINDOW);
    }

    /// @notice `priceWad` moved by `changeBps` (negative = fall), e.g. -500 is 5% lower.
    function _shifted(uint256 priceWad, int256 changeBps) internal pure returns (uint256) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return priceWad * uint256(int256(BPS) + changeBps) / BPS;
    }

    function _reaches(bool sellRisk, uint256 amountIn, uint256 reserveRisk, uint256 reserveSafe, uint256 target)
        private
        view
        returns (bool)
    {
        if (amountIn == 0) return false;
        uint256 amountOut = pool.quoteExactIn(sellRisk ? address(risk) : address(safe), amountIn);
        uint256 price = sellRisk
            ? Math.mulDiv(reserveSafe - amountOut, PRICE_SCALE, reserveRisk + amountIn)
            : Math.mulDiv(reserveSafe + amountIn, PRICE_SCALE, reserveRisk - amountOut);
        return sellRisk ? price <= target : price >= target;
    }
}
