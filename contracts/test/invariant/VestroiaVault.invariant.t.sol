// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../src/libraries/CppiMath.sol";
import { CppiBounds } from "../fuzz/CppiBounds.sol";
import { PoolFixture } from "../utils/PoolFixture.sol";
import { VaultHandler } from "./handlers/VaultHandler.sol";

/// @notice Invariants shared by both runs against the real pool. The handler records every
///         violation it can only see during a call (reverts, isolation, post-conditions); the
///         rest is read from the state after each call.
abstract contract VaultInvariantBase is PoolFixture {
    VaultHandler internal handler;

    function _settings() internal view virtual returns (VaultHandler.Settings memory);
    function _selectors() internal view virtual returns (bytes4[] memory);

    function setUp() public virtual override {
        super.setUp();
        handler = new VaultHandler(vault, pool, _settings());
        safe.setMinter(address(handler), true);
        risk.setMinter(address(handler), true);
        targetContract(address(handler));
        targetSelector(FuzzSelector({ addr: address(handler), selectors: _selectors() }));
    }

    function afterInvariant() public view {
        handler.logSummary();
    }

    // ---------------------------------------------------------------- accounting

    /// @notice The vault holds exactly its totals plus whatever was donated to it.
    function invariant_TokenBalancesEqualTotalsPlusDonations() public view {
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe() + handler.donatedSafe(), "safe");
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk() + handler.donatedRisk(), "risk");
    }

    /// @notice The totals are the sums over all positions (only the actors can hold one).
    function invariant_PositionSumsEqualTotals() public view {
        address[] memory actors = handler.actors();
        uint256 sumSafe;
        uint256 sumRisk;
        for (uint256 i; i < actors.length; ++i) {
            IVestroiaVault.Position memory p = vault.positionOf(actors[i]);
            sumSafe += p.safeBalance;
            sumRisk += p.riskBalance;
        }
        assertEq(vault.totalSafe(), sumSafe, "totalSafe");
        assertEq(vault.totalRisk(), sumRisk, "totalRisk");
    }

    /// @notice The account set holds exactly the open positions, each once; closed positions are
    ///         deleted.
    function invariant_AccountSetMatchesOpenPositions() public view {
        address[] memory actors = handler.actors();
        uint256 open;
        for (uint256 i; i < actors.length; ++i) {
            IVestroiaVault.Position memory p = vault.positionOf(actors[i]);
            bool isOpen = p.multiplierWad != 0;
            assertEq(isOpen, handler.expectedOf(actors[i]).open, "position existence");
            if (isOpen) {
                ++open;
            } else {
                IVestroiaVault.Position memory empty;
                assertEq(keccak256(abi.encode(p)), keccak256(abi.encode(empty)), "closed position not deleted");
            }
        }
        uint256 count = vault.accountCount();
        assertEq(count, open, "accountCount");
        for (uint256 i; i < count; ++i) {
            address member = vault.accountAt(i);
            assertTrue(vault.positionOf(member).multiplierWad != 0, "closed account in the set");
            for (uint256 j; j < i; ++j) {
                assertTrue(vault.accountAt(j) != member, "duplicate in the set");
            }
        }
        assertEq(vault.positionOf(handler.stranger()).multiplierWad, 0, "stranger");
    }

    /// @notice Every stored position keeps the profile limits of the configuration.
    function invariant_PositionsRespectConfiguredBounds() public view {
        address[] memory actors = handler.actors();
        for (uint256 i; i < actors.length; ++i) {
            IVestroiaVault.Position memory p = vault.positionOf(actors[i]);
            if (p.multiplierWad == 0) continue;
            assertGe(p.floorBps, vault.minFloorBps(), "floorBps below minimum");
            assertLe(p.floorBps, vault.maxFloorBps(), "floorBps above maximum");
            assertGe(p.multiplierWad, vault.minMultiplierWad(), "multiplier below minimum");
            assertLe(p.multiplierWad, vault.maxMultiplierWad(), "multiplier above maximum");
            // Pro-rata reductions round down, so a positive floor and principal never reach zero.
            assertGt(p.floor, 0, "floor");
            assertGt(p.principal, 0, "principal");
            assertLe(p.lastRebalanceBlock, block.number, "lastRebalanceBlock in the future");
        }
    }

    /// @notice Floor and principal follow their formulas: set on open, raised by
    ///         amount * floorBps on deposit, reduced pro rata on withdrawal, settled by lockGains
    ///         on the position its trade left (max(floor, min(value - exposure / multiplier,
    ///         floorBps * value))) when floorBps of the value is above the floor, untouched by
    ///         rebalances.
    function invariant_FloorAndPrincipalFollowTheirFormulas() public view {
        assertEq(handler.formulaViolations(), 0, handler.earliestViolation());
        address[] memory actors = handler.actors();
        for (uint256 i; i < actors.length; ++i) {
            IVestroiaVault.Position memory p = vault.positionOf(actors[i]);
            VaultHandler.Expected memory e = handler.expectedOf(actors[i]);
            assertEq(p.floor, e.floor, "floor");
            assertEq(p.principal, e.principal, "principal");
        }
    }

    /// @notice accountsPending lists, in set order, exactly the accounts needsRebalance flags.
    function invariant_AccountsPendingAgreesWithNeedsRebalance() public view {
        uint256 count = vault.accountCount();
        address[] memory pending = vault.accountsPending(0, count);
        uint256 found;
        for (uint256 i; i < count; ++i) {
            address member = vault.accountAt(i);
            if (!vault.needsRebalance(member)) continue;
            assertLt(found, pending.length, "accountsPending missed an account");
            assertEq(pending[found++], member, "accountsPending order");
        }
        assertEq(pending.length, found, "accountsPending listed an account that needs nothing");
    }

    // ------------------------------------------------------------- call outcomes

    function invariant_RebalanceNeverReverts() public view {
        assertEq(handler.rebalanceReverts(), 0, handler.earliestViolation());
    }

    function invariant_OwnerActionsWithValidInputsNeverRevert() public view {
        assertEq(handler.ownerActionReverts(), 0, handler.earliestViolation());
    }

    function invariant_NoActionChangesAnotherPosition() public view {
        assertEq(handler.isolationViolations(), 0, handler.earliestViolation());
    }

    /// @notice After an executed keeper rebalance: the trade is the one statusOf planned at the
    ///         TWAP, or the largest halving of it (at most six) the pool fills inside the bound;
    ///         the output is at least the TWAP value less maxDeviationBps; the balances move by
    ///         exactly the trade and nothing else changes; the event reports the stored position;
    ///         a whole sale ends at or below its target; the value lost is at most maxDeviationBps
    ///         of the traded value plus 2 raw units; FloorBreached appears exactly when the trade
    ///         started below the floor. A deferred one emits its reason and changes nothing;
    ///         rebalance executes exactly when needsRebalance said so.
    function invariant_RebalanceMeetsItsPostConditions() public view {
        assertEq(handler.postConditionViolations(), 0, handler.earliestViolation());
    }
}

/// @notice Open run: owner actions with sizes up to 5% of the pool, keeper rebalances, free price
///         moves of up to 15% per call, 1 to 15 blocks at a time, and donations.
/// forge-config: default.invariant.show-metrics = true
contract VestroiaVaultInvariantTest is VaultInvariantBase {
    function _settings() internal pure override returns (VaultHandler.Settings memory) {
        return VaultHandler.Settings({
            maxDeposit: 50_000 * USD,
            maxPrincipal: 200_000 * USD,
            priceLow: P0 / 16,
            priceHigh: P0 * 16,
            maxMoveBps: 1500,
            fallBoundWad: 0
        });
    }

    function _selectors() internal pure override returns (bytes4[] memory s) {
        s = new bytes4[](10);
        s[0] = VaultHandler.open.selector;
        s[1] = VaultHandler.deposit.selector;
        s[2] = VaultHandler.withdraw.selector;
        s[3] = VaultHandler.withdrawInKind.selector;
        s[4] = VaultHandler.lockGains.selector;
        s[5] = VaultHandler.rebalance.selector;
        s[6] = VaultHandler.rebalanceMany.selector;
        s[7] = VaultHandler.movePrice.selector;
        s[8] = VaultHandler.advance.selector;
        s[9] = VaultHandler.donate.selector;
    }
}

/// @notice Floor run: the price only moves in keeper steps, each at most the path bound for the
///         configuration's largest multiplier (6x) with a trade cost of maxDeviationBps, after
///         which a full TWAP window passes and a keeper rebalances everyone. Under that premise no
///         position may end below its floor by more than dust.
/// @dev The premise, and why each part is needed.
///      - A trade the vault executes costs at most maxDeviationBps (2%) of its TWAP value, fee and
///        price impact included: a costlier one is deferred. So CppiBounds.pathFallWad with a cost
///        of 2% bounds the fall per keeper interval (6x: 7.56%), and a smaller multiplier only
///        tolerates more (checked in setUp).
///      - Every due keeper trade must execute. Positions are capped (20,000 USD per deposit,
///        deposits stop at 50,000 USD of principal) against a 100M USD pool, so even four actors
///        trading the same way at the edge of the price range move it well under 2%; the handler
///        counts any deferral for cost as a broken premise.
///      - Every keeper trade must be filled whole: a partial fill means the whole trade would have
///        cost more than 2%, which the handler also counts as a broken premise.
///      - lockGains is included: it settles the floor after the cost of its own trade, never above
///        the value that trade left and never where the position would be over-exposed, so the
///        position leaves it inside its band and above its floor (the handler checks both).
///      Dust allowance: 3 raw units per rounding step (an executed trade loses < 2 units to the
///      floored minimum output and valuation; a keeper decision is made on floored values, < 1
///      unit; a partial withdrawal leaves the floor rounded up and the balances rounded down,
///      < 2 units), plus 3 once (an exposure below 2 units that a ZeroOutput deferral strands,
///      and the floored value read here).
/// forge-config: default.invariant.show-metrics = true
contract VestroiaVaultFloorInvariantTest is VaultInvariantBase {
    uint256 private constant MAX_DEVIATION = 200;
    uint256 private constant DUST_PER_STEP = 3;
    uint256 private constant DUST_ONCE = 3;

    function setUp() public override {
        super.setUp();
        uint256 bound = CppiBounds.pathFallWad(vault.maxMultiplierWad(), BAND_BPS, MAX_DEVIATION);
        for (uint256 m = vault.minMultiplierWad(); m <= vault.maxMultiplierWad(); m += 0.25e18) {
            assertGe(CppiBounds.pathFallWad(m, BAND_BPS, MAX_DEVIATION), bound, "bound not monotone in m");
        }
    }

    function _poolSeedSafe() internal pure override returns (uint256) {
        return 100_000_000 * USD;
    }

    function _settings() internal pure override returns (VaultHandler.Settings memory) {
        return VaultHandler.Settings({
            maxDeposit: 20_000 * USD,
            maxPrincipal: 50_000 * USD,
            priceLow: P0 / 16,
            priceHigh: P0 * 16,
            maxMoveBps: 2000,
            fallBoundWad: CppiBounds.pathFallWad(6e18, BAND_BPS, MAX_DEVIATION)
        });
    }

    function _selectors() internal pure override returns (bytes4[] memory s) {
        s = new bytes4[](8);
        s[0] = VaultHandler.open.selector;
        s[1] = VaultHandler.deposit.selector;
        s[2] = VaultHandler.withdraw.selector;
        s[3] = VaultHandler.withdrawInKind.selector;
        s[4] = VaultHandler.rebalance.selector;
        s[5] = VaultHandler.keeperStep.selector;
        s[6] = VaultHandler.donate.selector;
        s[7] = VaultHandler.lockGains.selector;
    }

    function invariant_KeeperStepsKeepThePremise() public view {
        assertEq(handler.premiseViolations(), 0, handler.earliestViolation());
    }

    function invariant_NoPositionBelowItsFloorBeyondDust() public view {
        address[] memory actors = handler.actors();
        uint256 twap = pool.twapPrice(TWAP_WINDOW);
        for (uint256 i; i < actors.length; ++i) {
            IVestroiaVault.Position memory p = vault.positionOf(actors[i]);
            if (p.multiplierWad == 0) continue;
            uint256 value = p.safeBalance + CppiMath.toSafe(p.riskBalance, twap, PRICE_SCALE);
            uint256 allowance = DUST_PER_STEP * handler.roundingSteps(actors[i]) + DUST_ONCE;
            assertGe(value + allowance, p.floor, "position below its floor beyond dust");
        }
    }
}
