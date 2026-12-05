// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { ISpotMarket } from "../../src/interfaces/ISpotMarket.sol";
import { ConstantProductPool } from "../../src/market/ConstantProductPool.sol";
import { VestroiaVault } from "../../src/VestroiaVault.sol";
import { MockERC20 } from "../utils/MockERC20.sol";
import { MockMarket } from "../utils/MockMarket.sol";

interface IHookTarget {
    function onHook() external;
}

/// @notice A token with a transfer hook, like an ERC-777 receiver callback. It counts every balance
///         update (transfer, transferFrom, mint) since it was armed and, once, after the n-th one
///         has been applied, calls `onHook()` on the target. The call comes from inside whatever
///         the vault, the market or the test was doing, so the target re-enters at that exact point.
contract HookToken is MockERC20 {
    address public hookTarget;
    uint256 public fireAt;
    uint256 public updates;
    bool public fired;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) MockERC20(name_, symbol_, decimals_) { }

    function arm(address target, uint256 n) external {
        (hookTarget, fireAt, updates, fired) = (target, n, 0, false);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (hookTarget != address(0) && ++updates == fireAt) {
            address target = hookTarget;
            hookTarget = address(0);
            fired = true;
            IHookTarget(target).onHook();
        }
    }
}

/// @notice The attacker's contract: it owns a position, and when a token calls its hook it tries
///         one configured call into the vault with itself as the caller.
contract Reenterer is IHookTarget {
    IVestroiaVault public immutable vault;

    bytes public attempt;
    uint256 public attempts;
    bool public succeeded;
    bytes public lastRevert;

    constructor(IVestroiaVault vault_) {
        vault = vault_;
    }

    function setAttempt(bytes calldata data) external {
        attempt = data;
        (attempts, succeeded, lastRevert) = (0, false, "");
    }

    function onHook() external virtual {
        _attemptVault();
    }

    function _attemptVault() internal {
        ++attempts;
        (bool ok, bytes memory ret) = address(vault).call(attempt);
        if (ok) succeeded = true;
        lastRevert = ret;
    }

    /// @dev A plain call into the vault with this contract as the caller; reverts bubble up.
    function exec(bytes calldata data) external {
        (bool ok, bytes memory ret) = address(vault).call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function approveVault(address token) external {
        MockERC20(token).approve(address(vault), type(uint256).max);
    }
}

/// @notice Re-enter every state-changing entry point from inside every transfer of every other
///         one. The guard must refuse each attempt with its own error and the outer call must end in
///         exactly the state it reaches when nothing re-enters.
contract ReentrancyTest is Test {
    uint256 internal constant USD = 1e6;
    uint256 internal constant P0 = 0.02e18;

    enum Entry {
        Open,
        Deposit,
        Withdraw,
        WithdrawInKind,
        LockGains,
        Rebalance,
        RebalanceMany
    }

    HookToken internal risk;
    HookToken internal safe;
    MockMarket internal market;
    VestroiaVault internal vault;
    Reenterer internal attacker;
    address internal keeper = makeAddr("keeper");

    function setUp() public {
        risk = new HookToken("Hook Risk", "hRISK", 18);
        safe = new HookToken("Hook Safe", "hUSD", 6);
        market = new MockMarket(address(risk), address(safe), P0);
        vault = new VestroiaVault(
            IVestroiaVault.Config({
                market: ISpotMarket(address(market)),
                twapWindow: 10,
                rebalanceBandBps: 500,
                maxDeviationBps: 200,
                minFloorBps: 5000,
                maxFloorBps: 9900,
                minMultiplierWad: 1e18,
                maxMultiplierWad: 6e18,
                minDeposit: 1e6
            })
        );
        attacker = new Reenterer(vault);
        safe.mint(address(attacker), 1_000_000 * USD);
        attacker.approveVault(address(safe));
    }

    // ------------------------------------------------------------------ calls

    function _call(Entry entry, address account) internal pure returns (bytes memory) {
        if (entry == Entry.Open) return abi.encodeCall(IVestroiaVault.open, (100 * USD, 9000, 4e18));
        if (entry == Entry.Deposit) return abi.encodeCall(IVestroiaVault.deposit, (50 * USD));
        if (entry == Entry.Withdraw) return abi.encodeCall(IVestroiaVault.withdraw, (5000, 0));
        if (entry == Entry.WithdrawInKind) return abi.encodeCall(IVestroiaVault.withdrawInKind, (5000));
        if (entry == Entry.LockGains) return abi.encodeCall(IVestroiaVault.lockGains, ());
        if (entry == Entry.Rebalance) return abi.encodeCall(IVestroiaVault.rebalance, (account));
        address[] memory accounts = new address[](2);
        (accounts[0], accounts[1]) = (account, account);
        return abi.encodeCall(IVestroiaVault.rebalanceMany, (accounts));
    }

    /// @dev Puts the attacker's position in the state where `entry` makes the vault trade, so the
    ///      market moves tokens (and the hooks fire) in the middle of the call.
    function _prepare(Entry entry) internal {
        if (entry == Entry.Open) return;
        attacker.exec(_call(Entry.Open, address(attacker)));
        if (entry == Entry.Rebalance || entry == Entry.RebalanceMany) {
            market.setPrice(P0 * 90 / 100); // a 10% fall: the sale is due
        } else if (entry == Entry.LockGains) {
            market.setPrice(P0 * 120 / 100); // a 20% rise: locking gains raises the floor and de-risks
        }
    }

    /// @dev Runs `entry` as the attacker, or as a stranger for the permissionless entries.
    function _runOuter(Entry entry) internal {
        if (entry == Entry.Rebalance || entry == Entry.RebalanceMany) {
            vm.prank(keeper);
            (bool ok,) = address(vault).call(_call(entry, address(attacker)));
            assertTrue(ok, "the outer call must succeed");
        } else {
            attacker.exec(_call(entry, address(attacker)));
        }
    }

    function _stateHash() internal view returns (bytes32) {
        IVestroiaVault.Position memory p = vault.positionOf(address(attacker));
        bytes32 books = keccak256(
            abi.encode(
                p.safeBalance,
                p.riskBalance,
                p.floor,
                p.principal,
                p.multiplierWad,
                p.floorBps,
                vault.totalSafe(),
                vault.totalRisk(),
                vault.accountCount()
            )
        );
        bytes32 balances = keccak256(
            abi.encode(
                safe.balanceOf(address(vault)),
                risk.balanceOf(address(vault)),
                safe.balanceOf(address(attacker)),
                risk.balanceOf(address(attacker)),
                safe.balanceOf(address(market)),
                risk.balanceOf(address(market))
            )
        );
        return keccak256(abi.encode(books, balances));
    }

    function _selector(bytes memory data) internal pure returns (bytes4 sel) {
        if (data.length < 4) return bytes4(0);
        assembly ("memory-safe") {
            sel := mload(add(data, 32))
        }
    }

    // ------------------------------------------------------------------ tests

    /// @dev For one outer entry point: every token, every transfer inside it, every re-entered
    ///      function. Returns how many attempts were made.
    function _sweepEntry(Entry outer) internal returns (uint256 attemptsMade) {
        _prepare(outer);
        uint256 start = vm.snapshotState();

        // The state the outer call reaches when nothing re-enters.
        _runOuter(outer);
        bytes32 expected = _stateHash();
        vm.revertToState(start);

        HookToken[2] memory tokens = [safe, risk];
        for (uint256 t; t < tokens.length; ++t) {
            for (uint256 n = 1; n < 40; ++n) {
                bool fired;
                for (uint256 inner; inner < 7; ++inner) {
                    tokens[t].arm(address(attacker), n);
                    attacker.setAttempt(_call(Entry(inner), address(attacker)));
                    _runOuter(outer);

                    fired = tokens[t].fired();
                    if (fired) {
                        assertEq(attacker.attempts(), 1, "the hook must run exactly once");
                        assertFalse(attacker.succeeded(), "a re-entrant call went through");
                        assertEq(
                            _selector(attacker.lastRevert()),
                            ReentrancyGuard.ReentrancyGuardReentrantCall.selector,
                            "the re-entrant call must fail with the guard's error"
                        );
                        assertEq(_stateHash(), expected, "re-entry changed the outcome of the outer call");
                        ++attemptsMade;
                    }
                    vm.revertToState(start);
                    if (!fired) break;
                }
                if (!fired) break; // the outer call has fewer than n balance updates of this token
            }
        }
    }

    function test_Open_ReentryThroughTheTokenHooksIsRefused() public {
        assertGt(_sweepEntry(Entry.Open), 0);
    }

    function test_Deposit_ReentryThroughTheTokenHooksIsRefused() public {
        assertGt(_sweepEntry(Entry.Deposit), 0);
    }

    function test_Withdraw_ReentryThroughTheTokenHooksIsRefused() public {
        assertGt(_sweepEntry(Entry.Withdraw), 0);
    }

    function test_WithdrawInKind_ReentryThroughTheTokenHooksIsRefused() public {
        assertGt(_sweepEntry(Entry.WithdrawInKind), 0);
    }

    function test_LockGains_ReentryThroughTheTokenHooksIsRefused() public {
        assertGt(_sweepEntry(Entry.LockGains), 0);
    }

    function test_Rebalance_ReentryThroughTheTokenHooksIsRefused() public {
        assertGt(_sweepEntry(Entry.Rebalance), 0);
    }

    function test_RebalanceMany_ReentryThroughTheTokenHooksIsRefused() public {
        assertGt(_sweepEntry(Entry.RebalanceMany), 0);
    }

    /// @dev Control: the same hook, fired outside the vault, reaches the vault. Without it the
    ///      tests above could pass because the attempt never worked at all.
    function test_Control_HookOutsideTheVaultReachesTheVault() public {
        attacker.exec(_call(Entry.Open, address(attacker)));
        market.setPrice(P0 * 90 / 100);

        attacker.setAttempt(_call(Entry.Rebalance, address(attacker)));
        safe.arm(address(attacker), 1);
        safe.mint(address(this), 1);

        assertTrue(safe.fired());
        assertTrue(attacker.succeeded(), "outside the vault the same call must go through");
        assertEq(vault.positionOf(address(attacker)).lastRebalanceBlock, block.number);
    }
}

// ----------------------------------------------------------------------------------------------

/// @notice Reads the vault and the pool from inside a pool swap, where the vault has debited one
///         side of the trade and not yet credited the other, and tries to enter the pool.
contract MidSwapObserver is Reenterer {
    ConstantProductPool public immutable pool;

    uint256 public seenValue;
    uint256 public seenSafeBalance;
    uint256 public seenRiskBalance;
    uint256 public seenTotalSafe;
    uint256 public seenTotalRisk;
    uint256 public seenSpot;
    bytes public poolSwapRevert;
    bytes public poolAddRevert;
    bytes public poolRemoveRevert;

    constructor(IVestroiaVault vault_, ConstantProductPool pool_) Reenterer(vault_) {
        pool = pool_;
    }

    function onHook() external override {
        if (attempt.length != 0) _attemptVault();
        IVestroiaVault.Position memory p = vault.positionOf(address(this));
        (seenSafeBalance, seenRiskBalance) = (p.safeBalance, p.riskBalance);
        seenValue = vault.statusOf(address(this)).value;
        (seenTotalSafe, seenTotalRisk) = (vault.totalSafe(), vault.totalRisk());
        seenSpot = pool.spotPrice();

        bool ok;
        (ok, poolSwapRevert) = address(pool)
            .call(abi.encodeCall(ConstantProductPool.swapExactIn, (pool.safeAsset(), 1, 0, address(this))));
        assert(!ok);
        (ok, poolAddRevert) =
            address(pool).call(abi.encodeCall(ConstantProductPool.addLiquidity, (1, 1, 0, address(this))));
        assert(!ok);
        (ok, poolRemoveRevert) =
            address(pool).call(abi.encodeCall(ConstantProductPool.removeLiquidity, (1, 0, 0, address(this))));
        assert(!ok);
    }
}

/// @notice The same hooks against the real pool, which is where the vault's tokens actually move.
contract ReentrancyRealPoolTest is Test {
    uint256 internal constant USD = 1e6;
    uint256 internal constant PRICE_SCALE = 1e30;

    HookToken internal risk;
    HookToken internal safe;
    ConstantProductPool internal pool;
    VestroiaVault internal vault;
    MidSwapObserver internal observer;
    address internal keeper = makeAddr("keeper");

    function setUp() public {
        vm.roll(1000);
        risk = new HookToken("Hook Risk", "hRISK", 18);
        safe = new HookToken("Hook Safe", "hUSD", 6);
        pool = new ConstantProductPool(address(risk), address(safe), 30);
        safe.mint(address(this), 1_000_000 * USD);
        risk.mint(address(this), 50_000_000e18);
        safe.approve(address(pool), type(uint256).max);
        risk.approve(address(pool), type(uint256).max);
        pool.addLiquidity(50_000_000e18, 1_000_000 * USD, 0, address(0xdead));
        vault = new VestroiaVault(
            IVestroiaVault.Config({
                market: ISpotMarket(address(pool)),
                twapWindow: 10,
                rebalanceBandBps: 500,
                maxDeviationBps: 200,
                minFloorBps: 5000,
                maxFloorBps: 9900,
                minMultiplierWad: 1e18,
                maxMultiplierWad: 6e18,
                minDeposit: 1e6
            })
        );
        observer = new MidSwapObserver(vault, pool);
        safe.mint(address(observer), 100_000 * USD);
        observer.approveVault(address(safe));
        vm.roll(block.number + 10);
    }

    /// @dev The pool refuses every re-entry from inside a swap, and the vault's own guard refuses
    ///      the vault entry points; both with the guard's error.
    function test_Rebalance_PoolAndVaultRefuseReentryFromInsideTheSwap() public {
        observer.exec(abi.encodeCall(IVestroiaVault.open, (10_000 * USD, 9000, 4e18)));
        // A 10% fall by an outside trader, then a window for the TWAP to follow.
        uint256 sellRisk = 5_270_000e18; // moves the pool price down by about 10%
        risk.mint(address(this), sellRisk);
        pool.swapExactIn(address(risk), sellRisk, 0, address(this));
        vm.roll(block.number + 10);
        assertTrue(vault.needsRebalance(address(observer)), "a sale must be due");

        observer.setAttempt(abi.encodeCall(IVestroiaVault.rebalance, (address(observer))));
        risk.arm(address(observer), 1);
        vm.prank(keeper);
        assertTrue(vault.rebalance(address(observer)));

        assertTrue(risk.fired());
        assertFalse(observer.succeeded(), "the vault must refuse entry from inside the swap");
        bytes4 guard = ReentrancyGuard.ReentrancyGuardReentrantCall.selector;
        assertEq(bytes4(observer.lastRevert()), guard);
        assertEq(bytes4(observer.poolSwapRevert()), guard);
        assertEq(bytes4(observer.poolAddRevert()), guard);
        assertEq(bytes4(observer.poolRemoveRevert()), guard);
    }

    /// @dev FINDING (read-only re-entry): a view call made from inside a pool swap sees the vault
    ///      between its two bookkeeping steps. The input side is debited before the swap and the
    ///      output is credited after it, so `statusOf` and `totalSafe` / `totalRisk` read mid-swap
    ///      understate the position. State-changing entry points are protected by the guard; the
    ///      views are not. It matters only to a contract that reads the vault from a token hook
    ///      during a rebalance, which the test tokens of this project cannot do.
    function test_Rebalance_ViewsReadFromInsideTheSwapShowAHalfUpdatedPosition() public {
        observer.exec(abi.encodeCall(IVestroiaVault.open, (10_000 * USD, 9000, 4e18)));
        uint256 sellRisk = 5_270_000e18;
        risk.mint(address(this), sellRisk);
        pool.swapExactIn(address(risk), sellRisk, 0, address(this));
        vm.roll(block.number + 10);

        IVestroiaVault.Status memory before = vault.statusOf(address(observer));
        IVestroiaVault.Position memory positionBefore = vault.positionOf(address(observer));
        assertEq(uint256(before.action), uint256(IVestroiaVault.Action.SellRisk));

        observer.setAttempt("");
        // The earliest risk-token balance update of the rebalance is the pool pulling the sold risk
        // from the vault: the vault has debited it, the pool has not yet paid the proceeds.
        risk.arm(address(observer), 1);
        vm.prank(keeper);
        assertTrue(vault.rebalance(address(observer)));
        IVestroiaVault.Status memory afterTrade = vault.statusOf(address(observer));

        emit log_named_decimal_uint("position value before the rebalance, USD", before.value, 6);
        emit log_named_decimal_uint("position value read from inside the swap, USD", observer.seenValue(), 6);
        emit log_named_decimal_uint("position value after the rebalance, USD", afterTrade.value, 6);

        // Inside the swap the risk debit was booked and the proceeds were not.
        assertEq(observer.seenRiskBalance(), positionBefore.riskBalance - before.amountIn);
        assertEq(observer.seenSafeBalance(), positionBefore.safeBalance);
        assertLt(observer.seenValue(), before.value, "the position reads lower than it is mid-swap");
        assertEq(observer.seenTotalRisk(), vault.totalRisk());
        // After the call everything is consistent again.
        assertEq(risk.balanceOf(address(vault)), vault.totalRisk());
        assertEq(safe.balanceOf(address(vault)), vault.totalSafe());
        assertGt(afterTrade.value, observer.seenValue());
    }
}
