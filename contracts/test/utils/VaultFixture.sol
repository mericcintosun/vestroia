// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { ISpotMarket } from "../../src/interfaces/ISpotMarket.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { VestroiaVault } from "../../src/VestroiaVault.sol";
import { MockERC20 } from "./MockERC20.sol";
import { MockMarket } from "./MockMarket.sol";

/// @notice Shared setup for vault tests: an 18-decimal risk asset, a 6-decimal safe asset, a
///         MockMarket priced at 0.02 safe per risk, and funded, approved users.
abstract contract VaultFixture is Test {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant USD = 1e6; // one whole safe token
    uint256 internal constant RISK = 1e18; // one whole risk token
    uint256 internal constant PRICE_SCALE = 1e30; // 10 ** (18 + 18 - 6)
    uint256 internal constant P0 = 0.02e18;

    uint16 internal constant FLOOR_90 = 9000;
    uint64 internal constant MULT_4X = 4e18;

    MockERC20 internal risk;
    MockERC20 internal safe;
    MockMarket internal market;
    VestroiaVault internal vault;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal keeper = makeAddr("keeper");

    function setUp() public virtual {
        risk = new MockERC20("Risk", "RISK", 18);
        safe = new MockERC20("Safe", "USD", 6);
        market = new MockMarket(address(risk), address(safe), P0);
        vault = new VestroiaVault(_defaultConfig());

        _fund(alice, 1_000_000 * USD);
        _fund(bob, 1_000_000 * USD);
    }

    function _defaultConfig() internal view returns (IVestroiaVault.Config memory) {
        return IVestroiaVault.Config({
            market: ISpotMarket(address(market)),
            twapWindow: 10,
            rebalanceBandBps: 500,
            maxDeviationBps: 200,
            minFloorBps: 5000,
            maxFloorBps: 9900,
            minMultiplierWad: 1e18,
            maxMultiplierWad: 6e18,
            minDeposit: 1e6
        });
    }

    function _fund(address account, uint256 amount) internal {
        safe.mint(account, amount);
        vm.prank(account);
        safe.approve(address(vault), type(uint256).max);
    }

    function _open(address account, uint256 amount) internal {
        vm.prank(account);
        vault.open(amount, FLOOR_90, MULT_4X);
    }

    /// @notice Position value at the market's current TWAP, in safe-asset units.
    function _value(address account) internal view returns (uint256) {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        return p.safeBalance + CppiMath.toSafe(p.riskBalance, market.twap(), PRICE_SCALE);
    }

    function _exposure(address account) internal view returns (uint256) {
        return CppiMath.toSafe(vault.positionOf(account).riskBalance, market.twap(), PRICE_SCALE);
    }

    /// @notice What rebalance() should trade for the plan in `s`, worked out independently of the
    ///         vault: the planned amount halved (at most six times) until the market's quote meets
    ///         the TWAP bound, stopping at a zero quote. Zero when the trade is deferred, with the
    ///         reason the deferral carries.
    function _expectedFill(IVestroiaVault.Status memory s)
        internal
        view
        returns (uint256 amountIn, uint256 minOut, IVestroiaVault.DeferReason reason)
    {
        reason = IVestroiaVault.DeferReason.ExecutionBelowTwapBound;
        if (s.action == IVestroiaVault.Action.None || s.priceWad == 0) return (0, 0, reason);
        bool selling = s.action == IVestroiaVault.Action.SellRisk;
        amountIn = s.amountIn;
        for (uint256 k; k <= 6 && amountIn != 0; ++k) {
            uint256 quote = market.quoteExactIn(selling ? address(risk) : address(safe), amountIn);
            if (quote == 0) {
                if (k == 0) reason = IVestroiaVault.DeferReason.ZeroOutput;
                break;
            }
            uint256 atTwap = selling
                ? CppiMath.toSafe(amountIn, s.priceWad, PRICE_SCALE)
                : CppiMath.toRisk(amountIn, s.priceWad, PRICE_SCALE);
            minOut = atTwap * (BPS - vault.maxDeviationBps()) / BPS;
            if (quote >= minOut) return (amountIn, minOut, reason);
            amountIn >>= 1;
        }
        return (0, 0, reason);
    }

    /// @notice The floor lockGains() should settle on, read from the position its trade left at the
    ///         current TWAP: when `candidate` (floorBps of the value before) is above `previous`,
    ///         the highest floor at which the exposure is within multiplier * cushion, at most
    ///         floorBps of the value and never below `previous`; otherwise `previous`.
    function _settledFloor(address account, uint256 previous, uint256 candidate) internal view returns (uint256) {
        if (candidate <= previous) return previous;
        IVestroiaVault.Position memory p = vault.positionOf(account);
        uint256 exposure = CppiMath.toSafe(p.riskBalance, market.twap(), PRICE_SCALE);
        uint256 value = p.safeBalance + exposure;
        uint256 supported = value - Math.mulDiv(exposure, WAD, p.multiplierWad, Math.Rounding.Ceil);
        return Math.max(previous, Math.min(supported, value * p.floorBps / BPS));
    }

    /// @notice The properties lockGains() keeps, checked on the stored position right after it:
    ///         the floor did not go down and, if it moved, the value is at or above it and the
    ///         exposure is at most the target at that floor.
    function _assertLockGainsProperties(address account, uint256 previous) internal view {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        assertGe(p.floor, previous, "lockGains lowered the floor");
        if (p.floor == previous) return;
        uint256 exposure = _exposure(account);
        uint256 value = _value(account);
        assertGe(value, p.floor, "value below the floor lockGains set");
        assertLe(exposure, CppiMath.targetExposure(value, p.floor, p.multiplierWad), "over-exposed at the new floor");
    }
}
