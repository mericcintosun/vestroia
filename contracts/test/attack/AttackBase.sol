// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { SafeCast } from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import { SignedMath } from "@openzeppelin/contracts/utils/math/SignedMath.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { TestToken } from "../../src/tokens/TestToken.sol";
import { PoolFixture } from "../utils/PoolFixture.sol";

/// @notice Shared machinery for the adversarial suites: an attacker with unlimited inventory that
///         trades through the real pool, a deep-liquidity helper so a large position can be opened
///         without the bound deferring its opening purchase, and value and formatting helpers.
/// @dev The attacker is the fixture's arbitrageur, so `_moveSpotTo` trades as the attacker. Every
///      token the attacker spends is minted to it and counted in `mintedSafe` / `mintedRisk`, so
///      its net inventory change is `balance - minted`. These counters live in the test contract's
///      storage and therefore roll back together with `vm.revertToState`.
abstract contract AttackBase is PoolFixture {
    using SafeCast for uint256;

    address internal victim = makeAddr("victim");
    address internal lp = makeAddr("lp");
    address internal attacker = arbitrageur;

    uint256 internal mintedSafe;
    uint256 internal mintedRisk;
    int256 internal baselineSafe;
    int256 internal baselineRisk;

    function setUp() public virtual override {
        super.setUp();
        vm.startPrank(lp);
        safe.approve(address(pool), type(uint256).max);
        risk.approve(address(pool), type(uint256).max);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ attacker

    function _atkMint(address token, uint256 amount) internal {
        TestToken(token).mint(attacker, amount);
        if (token == address(safe)) mintedSafe += amount;
        else mintedRisk += amount;
    }

    /// @notice The attacker sells `amountIn` of `tokenIn` into the pool.
    function _atkSwap(address tokenIn, uint256 amountIn) internal returns (uint256 amountOut) {
        _atkMint(tokenIn, amountIn);
        vm.prank(attacker);
        amountOut = pool.swapExactIn(tokenIn, amountIn, 0, attacker);
    }

    /// @notice The attacker moves the spot price to `target` (see `PoolFixture._moveSpotTo`).
    function _atkMoveTo(uint256 target) internal returns (address tokenIn, uint256 amountIn) {
        (tokenIn, amountIn) = _moveSpotTo(target);
        if (amountIn == 0) return (tokenIn, amountIn);
        if (tokenIn == address(safe)) mintedSafe += amountIn;
        else mintedRisk += amountIn;
    }

    /// @notice Start measuring the attacker's result from here (earlier price moves, such as the
    ///         ones that set the scene, are not part of the attack).
    function _markAttacker() internal {
        baselineSafe = safe.balanceOf(attacker).toInt256() - mintedSafe.toInt256();
        baselineRisk = risk.balanceOf(attacker).toInt256() - mintedRisk.toInt256();
    }

    /// @notice The attacker's net inventory change since `_markAttacker`, valued at `priceWad`, in
    ///         safe-asset units.
    function _atkPnl(uint256 priceWad) internal view returns (int256) {
        int256 netSafe = safe.balanceOf(attacker).toInt256() - mintedSafe.toInt256() - baselineSafe;
        int256 netRisk = risk.balanceOf(attacker).toInt256() - mintedRisk.toInt256() - baselineRisk;
        int256 riskValue = CppiMath.toSafe(SignedMath.abs(netRisk), priceWad, PRICE_SCALE).toInt256();
        if (netRisk < 0) riskValue = -riskValue;
        return netSafe + riskValue;
    }

    /// @notice Pool fee paid on an input of `amountIn`, valued in safe-asset units at `priceWad`.
    function _fee(address tokenIn, uint256 amountIn, uint256 priceWad) internal view returns (uint256) {
        uint256 feeIn = amountIn * pool.feeBps() / BPS;
        return tokenIn == address(safe) ? feeIn : CppiMath.toSafe(feeIn, priceWad, PRICE_SCALE);
    }

    // ----------------------------------------------------------------- values

    /// @notice Wallet plus position holdings of `account` at `priceWad`, in safe-asset units. The
    ///         risk asset is summed before it is converted, so the value carries one rounding step.
    function _total(address account, uint256 priceWad) internal view returns (uint256) {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        uint256 riskAmount = risk.balanceOf(account) + p.riskBalance;
        return safe.balanceOf(account) + p.safeBalance + CppiMath.toSafe(riskAmount, priceWad, PRICE_SCALE);
    }

    function _poolValue(uint256 priceWad) internal view returns (uint256) {
        (uint256 reserveRisk, uint256 reserveSafe) = pool.getReserves();
        return reserveSafe + CppiMath.toSafe(reserveRisk, priceWad, PRICE_SCALE);
    }

    // ----------------------------------------------------------------- setup

    /// @notice Open a 90% floor, 4x position for `account` in a pool that is temporarily made much
    ///         deeper, so the opening purchase fills however large the position is, then take the
    ///         extra liquidity out again. The pool ends at (almost) its original depth.
    function _openDeep(address account, uint256 amount) internal {
        (uint256 reserveRisk, uint256 reserveSafe) = pool.getReserves();
        uint256 extra = 1 + 100 * amount / reserveSafe;
        uint256 addRisk = reserveRisk * extra;
        uint256 addSafe = reserveSafe * extra;
        safe.mint(lp, addSafe);
        risk.mint(lp, addRisk);
        vm.prank(lp);
        pool.addLiquidity(addRisk, addSafe, 0, lp);

        _open(account, amount);

        uint256 shares = pool.balanceOf(lp);
        vm.prank(lp);
        pool.removeLiquidity(shares, 0, 0, lp);
    }

    /// @notice A state-changing pool call that leaves the price alone, so the pool writes an
    ///         observation for the current block. Used to keep the observation history dense.
    function _touch() internal {
        (uint256 reserveRisk, uint256 reserveSafe) = pool.getReserves();
        uint256 addRisk = reserveRisk / 1e7;
        uint256 addSafe = reserveSafe / 1e7;
        safe.mint(lp, addSafe);
        risk.mint(lp, addRisk);
        vm.prank(lp);
        pool.addLiquidity(addRisk, addSafe, 0, lp);
    }

    /// @notice Advance `blocks` blocks, writing an observation in each.
    function _advanceDense(uint256 blocks) internal {
        for (uint256 i; i < blocks; ++i) {
            _advance(1);
            _touch();
        }
    }

    // ------------------------------------------------------------- formatting

    /// @notice `value` with `decimals` decimals as text, for the result tables.
    function _dec(int256 value, uint8 decimals) internal pure returns (string memory) {
        uint256 magnitude = SignedMath.abs(value);
        uint256 unit = 10 ** decimals;
        string memory fraction = vm.toString(magnitude % unit);
        while (bytes(fraction).length < decimals) fraction = string.concat("0", fraction);
        string memory sign = value < 0 ? "-" : "";
        return decimals == 0
            ? string.concat(sign, vm.toString(magnitude))
            : string.concat(sign, vm.toString(magnitude / unit), ".", fraction);
    }

    /// @notice A safe-asset amount (6 decimals) as dollars with two decimals.
    function _usd(int256 value) internal pure returns (string memory) {
        return _dec(value / 1e4, 2);
    }

    function _decU(uint256 value, uint8 decimals) internal pure returns (string memory) {
        return _dec(value.toInt256(), decimals);
    }
}
