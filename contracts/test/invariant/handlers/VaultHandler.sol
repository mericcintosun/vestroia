// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { Vm } from "forge-std/Vm.sol";
import { console } from "forge-std/console.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { IVestroiaVault } from "../../../src/interfaces/IVestroiaVault.sol";
import { CppiMath } from "../../../src/libraries/CppiMath.sol";
import { ConstantProductPool } from "../../../src/market/ConstantProductPool.sol";
import { TestToken } from "../../../src/tokens/TestToken.sol";
import { VestroiaVault } from "../../../src/VestroiaVault.sol";

/// @notice Drives the vault against the real pool for the invariant suites: owner actions of four
///         actors, keeper rebalances, an arbitrageur moving the pool price, block advances and
///         donations. It never asserts itself (a revert inside a handler is only counted by the
///         invariant engine); it records every violation in a ghost counter that the invariants
///         check, together with the earliest violation's description.
/// @dev Two modes. The open mode moves the price and the clock freely. The floor mode
///      (`fallBoundWad != 0`) only changes the price through keeperStep(): one bounded move, a full
///      TWAP window, then a keeper rebalance of every actor. It also keeps a per-actor count of the
///      steps that can each cost a position a few raw units of rounding.
contract VaultHandler is Test {
    struct Expected {
        bool open;
        uint256 floor;
        uint256 principal;
        uint16 floorBps;
        uint64 multiplierWad;
    }

    /// @dev State read before a keeper rebalance, compared with what the call did.
    struct Before {
        bool exists;
        IVestroiaVault.Position position;
        IVestroiaVault.Status status;
        bool needs;
        uint256 twap;
        uint256 fill; // the part of the planned amount the vault should trade (0 = deferred)
        uint256 minOut; // the TWAP bound for that part
        IVestroiaVault.DeferReason reason; // the reason a deferral should carry
    }

    /// @dev Fields of one Rebalanced event.
    struct Trade {
        bool found;
        IVestroiaVault.Action action;
        uint256 amountIn;
        uint256 amountOut;
        uint256 priceWad;
        uint256 value;
        uint256 exposure;
        uint256 floor;
    }

    struct Settings {
        uint256 maxDeposit; // largest single open or deposit
        uint256 maxPrincipal; // deposits stop once a position's principal reaches this
        uint256 priceLow; // the arbitrageur keeps the spot price inside [priceLow, priceHigh]
        uint256 priceHigh;
        uint256 maxMoveBps; // largest free price move (open mode) or rise (floor mode) per call
        uint256 fallBoundWad; // floor mode: largest fall per keeper step; 0 selects the open mode
    }

    uint256 private constant BPS = 10_000;
    uint256 private constant WAD = 1e18;
    uint256 private constant ACTORS = 4;
    uint256 private constant MAX_BLOCKS = 15;

    /// @dev Floor mode. The arbitrage swap stops at the smallest input that reaches the target, so
    ///      it can land one input unit past it; one raw unit moves a pool holding over 1e12 safe
    ///      units by far less than 1e-12 of its price. Steps aim this far inside the bound so the
    ///      realised fall never exceeds it (the keeper step checks).
    uint256 private constant FALL_MARGIN_WAD = 1e6;

    VestroiaVault public immutable vault;
    ConstantProductPool public immutable pool;
    TestToken public immutable safe;
    TestToken public immutable risk;
    uint32 public immutable twapWindow;
    uint256 public immutable priceScale;

    Settings private _settings;
    address[] private _actors;
    address public immutable stranger;
    address public immutable keeper;
    mapping(address account => Expected) private _expected;

    // ------------------------------------------------------------------ ghosts

    uint256 public donatedSafe;
    uint256 public donatedRisk;
    uint256 public rebalanceReverts;
    uint256 public ownerActionReverts;
    uint256 public isolationViolations;
    uint256 public formulaViolations;
    uint256 public postConditionViolations;
    /// @notice Floor mode: a keeper step whose fall exceeded the bound, or whose due rebalance was
    ///         deferred for execution cost. Either would void the floor property's premise.
    uint256 public premiseViolations;
    string public earliestViolation;

    /// @notice Floor mode: executed trades, keeper steps and partial withdrawals since the actor's
    ///         position was opened (see the dust allowance in the floor invariant).
    mapping(address account => uint256 count) public roundingSteps;
    /// @notice Floor mode: the TWAP at the last keeper step.
    uint256 public lastKeeperPrice;

    // ------------------------------------------------------------ call summary

    uint256 public callsOpen;
    uint256 public callsDeposit;
    uint256 public callsWithdraw;
    uint256 public callsWithdrawInKind;
    uint256 public callsLockGains;
    uint256 public callsRebalance;
    uint256 public callsRebalanceMany;
    uint256 public callsMovePrice;
    uint256 public callsAdvance;
    uint256 public callsDonate;
    uint256 public callsKeeperStep;
    uint256 public skipped;
    uint256 public fullWithdrawals;
    uint256 public tradesExecuted;
    uint256 public tradesDeferred;

    constructor(VestroiaVault vault_, ConstantProductPool pool_, Settings memory settings_) {
        vault = vault_;
        pool = pool_;
        safe = TestToken(vault_.safeAsset());
        risk = TestToken(vault_.riskAsset());
        twapWindow = vault_.twapWindow();
        priceScale = vault_.priceScale();
        _settings = settings_;
        stranger = makeAddr("stranger");
        keeper = makeAddr("handler keeper");
        for (uint256 i; i < ACTORS; ++i) {
            _actors.push(makeAddr(string.concat("actor", vm.toString(i))));
        }
        safe.approve(address(pool_), type(uint256).max);
        risk.approve(address(pool_), type(uint256).max);
        lastKeeperPrice = pool_.twapPrice(twapWindow);
    }

    // =============================================================================================
    // Owner actions
    // =============================================================================================

    function open(uint256 actorSeed, uint256 amount, uint256 floorBps, uint256 multiplierWad) external {
        ++callsOpen;
        address actor = _pickActor(actorSeed, false);
        if (actor == address(0)) return _skip();
        amount = _bound(amount, vault.minDeposit(), _settings.maxDeposit);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint16 floor16 = uint16(_bound(floorBps, vault.minFloorBps(), vault.maxFloorBps()));
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 multiplier64 = uint64(_bound(multiplierWad, vault.minMultiplierWad(), vault.maxMultiplierWad()));

        _fund(actor, amount);
        if (_ownerCall(actor, abi.encodeCall(IVestroiaVault.open, (amount, floor16, multiplier64)), "open")) {
            _expected[actor] = Expected({
                open: true,
                floor: amount * floor16 / BPS,
                principal: amount,
                floorBps: floor16,
                multiplierWad: multiplier64
            });
            _checkFormulas(actor, "open");
        }
    }

    function deposit(uint256 actorSeed, uint256 amount) external {
        ++callsDeposit;
        address actor = _pickActor(actorSeed, true);
        if (actor == address(0) || _expected[actor].principal >= _settings.maxPrincipal) return _skip();
        amount = _bound(amount, vault.minDeposit(), _settings.maxDeposit);

        _fund(actor, amount);
        if (_ownerCall(actor, abi.encodeCall(IVestroiaVault.deposit, (amount)), "deposit")) {
            Expected storage e = _expected[actor];
            e.floor += amount * e.floorBps / BPS;
            e.principal += amount;
            _checkFormulas(actor, "deposit");
        }
    }

    function withdraw(uint256 actorSeed, uint256 shareSeed) external {
        ++callsWithdraw;
        address actor = _pickActor(actorSeed, true);
        if (actor == address(0)) return _skip();
        uint16 shareBps = _share(shareSeed);
        if (_ownerCall(actor, abi.encodeCall(IVestroiaVault.withdraw, (shareBps, 0)), "withdraw")) {
            _afterReduce(actor, shareBps);
        }
    }

    function withdrawInKind(uint256 actorSeed, uint256 shareSeed) external {
        ++callsWithdrawInKind;
        address actor = _pickActor(actorSeed, true);
        if (actor == address(0)) return _skip();
        uint16 shareBps = _share(shareSeed);
        if (_ownerCall(actor, abi.encodeCall(IVestroiaVault.withdrawInKind, (shareBps)), "withdrawInKind")) {
            _afterReduce(actor, shareBps);
        }
    }

    function lockGains(uint256 actorSeed) external {
        ++callsLockGains;
        address actor = _pickActor(actorSeed, true);
        if (actor == address(0)) return _skip();
        Expected storage e = _expected[actor];
        uint256 twap = pool.twapPrice(twapWindow);
        IVestroiaVault.Position memory p = vault.positionOf(actor);
        uint256 previous = e.floor;
        uint256 candidate = (p.safeBalance + CppiMath.toSafe(p.riskBalance, twap, priceScale)) * e.floorBps / BPS;
        if (_ownerCall(actor, abi.encodeCall(IVestroiaVault.lockGains, ()), "lockGains")) {
            // The floor settles on the position the trade left (the TWAP does not move in a block):
            // the highest floor at which it is not over-exposed, at most floorBps of its value,
            // never below the previous floor.
            p = vault.positionOf(actor);
            uint256 exposure = CppiMath.toSafe(p.riskBalance, twap, priceScale);
            uint256 value = p.safeBalance + exposure;
            if (candidate > previous) {
                uint256 supported = value - Math.mulDiv(exposure, WAD, e.multiplierWad, Math.Rounding.Ceil);
                e.floor = Math.max(previous, Math.min(supported, value * e.floorBps / BPS));
            }
            _checkFormulas(actor, "lockGains");
            if (p.floor < previous) _postCondition("lockGains lowered the floor");
            if (
                p.floor > previous
                    && (value < p.floor || exposure > CppiMath.targetExposure(value, p.floor, p.multiplierWad))
            ) _postCondition("lockGains moved the floor above what the position supports");
        }
    }

    // =============================================================================================
    // Keepers
    // =============================================================================================

    /// @notice A keeper rebalances one account (an actor or a stranger with no position). The call
    ///         must not revert, and its outcome must match what statusOf and needsRebalance said
    ///         just before, in the same block.
    function rebalance(uint256 accountSeed) external {
        ++callsRebalance;
        uint256 index = accountSeed % (ACTORS + 1);
        address account = index == ACTORS ? stranger : _actors[index];
        Before memory b = _readBefore(account);
        bytes32[] memory others = _hashes();

        vm.recordLogs();
        vm.prank(keeper);
        try vault.rebalance(account) returns (bool executed) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            _checkRebalance(account, b, executed, logs);
            _checkOthersUnchanged(others, account, "rebalance changed another position");
        } catch {
            ++rebalanceReverts;
            _violation("rebalance reverted");
        }
    }

    /// @notice A keeper rebalances a random batch with duplicates and the stranger in it. The call
    ///         must not revert, must report as many trades as it emitted, and must leave the
    ///         accounts outside the batch untouched.
    function rebalanceMany(uint256 seed) external {
        ++callsRebalanceMany;
        uint256 length = 1 + seed % 6;
        address[] memory batch = new address[](length);
        bool[] memory inBatch = new bool[](ACTORS);
        for (uint256 i; i < length; ++i) {
            uint256 index = (seed >> (8 + 8 * i)) % (ACTORS + 1);
            batch[i] = index == ACTORS ? stranger : _actors[index];
            if (index < ACTORS) inBatch[index] = true;
        }
        bytes32[] memory before = _hashes();

        vm.recordLogs();
        vm.prank(keeper);
        try vault.rebalanceMany(batch) returns (uint256 executed) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            uint256 trades = _countEvents(logs, IVestroiaVault.Rebalanced.selector, address(0));
            if (executed != trades) _postCondition("rebalanceMany count != Rebalanced events");
            tradesExecuted += trades;
            tradesDeferred += _countEvents(logs, IVestroiaVault.RebalanceDeferred.selector, address(0));
            _addRoundingSteps(logs, false);
            for (uint256 i; i < ACTORS; ++i) {
                address actor = _actors[i];
                if (!inBatch[i]) {
                    if (keccak256(abi.encode(vault.positionOf(actor))) != before[i]) {
                        ++isolationViolations;
                        _violation("rebalanceMany changed an account outside the batch");
                    }
                } else if (_countEvents(logs, IVestroiaVault.Rebalanced.selector, actor) != 0) {
                    if (vault.positionOf(actor).lastRebalanceBlock != block.number) {
                        _postCondition("rebalanceMany: lastRebalanceBlock not updated");
                    }
                }
            }
        } catch {
            ++rebalanceReverts;
            _violation("rebalanceMany reverted");
        }
    }

    /// @notice Floor mode: one to three keeper steps. In each the price makes one bounded move, a
    ///         full TWAP window passes so the valuation price is the new price, and a keeper
    ///         rebalances every actor.
    function keeperStep(uint256 seed) external {
        uint256 steps = 1 + seed % 3;
        for (uint256 i; i < steps; ++i) {
            _keeperStep(uint256(keccak256(abi.encode(seed, i))));
        }
    }

    function _keeperStep(uint256 seed) private {
        ++callsKeeperStep;
        uint256 last = lastKeeperPrice;
        uint256 kind = seed % 3;
        uint256 target;
        if (kind == 2) {
            uint256 rise = Math.mulDiv(last, _bound(seed >> 8, 0, _settings.maxMoveBps), BPS);
            target = Math.min(last + rise, _settings.priceHigh);
        } else {
            uint256 maxFall = _settings.fallBoundWad - FALL_MARGIN_WAD;
            uint256 fall = kind == 0 ? maxFall : _bound(seed >> 8, 0, maxFall);
            // The decrease rounds down, so the step never falls further than `fall`.
            target = Math.max(last - Math.mulDiv(last, fall, WAD), _settings.priceLow);
        }
        _moveSpotTo(target);
        _roll(twapWindow);

        uint256 twap = pool.twapPrice(twapWindow);
        if (twap < last && (last - twap) * WAD > _settings.fallBoundWad * last) {
            ++premiseViolations;
            _violation("keeper step fell further than the bound");
        }
        lastKeeperPrice = twap;

        uint256[ACTORS] memory planned;
        for (uint256 i; i < ACTORS; ++i) {
            if (_expected[_actors[i]].open) planned[i] = vault.statusOf(_actors[i]).amountIn;
        }

        vm.recordLogs();
        vm.prank(keeper);
        try vault.rebalanceMany(_actors) returns (uint256) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            tradesExecuted += _countEvents(logs, IVestroiaVault.Rebalanced.selector, address(0));
            _addRoundingSteps(logs, true);
            for (uint256 i; i < ACTORS; ++i) {
                Trade memory t = _decodeTrade(logs, _actors[i]);
                if (t.found && t.amountIn != planned[i]) {
                    ++premiseViolations;
                    _violation("keeper step filled a trade in part");
                }
            }
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].topics[0] != IVestroiaVault.RebalanceDeferred.selector) continue;
                ++tradesDeferred;
                if (abi.decode(logs[i].data, (IVestroiaVault.DeferReason)) == IVestroiaVault.DeferReason.ZeroOutput) {
                    continue;
                }
                ++premiseViolations;
                _violation("keeper step deferred for execution cost");
            }
        } catch {
            ++rebalanceReverts;
            _violation("keeper rebalanceMany reverted");
        }
    }

    // =============================================================================================
    // Market and clock
    // =============================================================================================

    /// @notice Open mode: an arbitrageur moves the spot price by up to maxMoveBps either way (one
    ///         move in two stays within a tenth of that, so the TWAP bound lets keepers trade).
    function movePrice(uint256 seed) external {
        ++callsMovePrice;
        uint256 spot = pool.spotPrice();
        uint256 maxMove = (seed >> 1) % 2 == 0 ? _settings.maxMoveBps : _settings.maxMoveBps / 10;
        uint256 change = Math.mulDiv(spot, _bound(seed >> 2, 0, maxMove), BPS);
        uint256 target =
            seed % 2 == 0 ? Math.min(spot + change, _settings.priceHigh) : Math.max(spot - change, _settings.priceLow);
        _moveSpotTo(target);
    }

    /// @notice Open mode: 1 to 15 blocks pass.
    function advance(uint256 blocks) external {
        ++callsAdvance;
        _roll(_bound(blocks, 1, MAX_BLOCKS));
    }

    /// @notice Tokens sent straight to the vault: they must never join any position or total.
    function donate(uint256 amount, bool riskAsset) external {
        ++callsDonate;
        if (riskAsset) {
            amount = _bound(amount, 1, 1e24);
            risk.mint(address(vault), amount);
            donatedRisk += amount;
        } else {
            amount = _bound(amount, 1, 1e12);
            safe.mint(address(vault), amount);
            donatedSafe += amount;
        }
    }

    // =============================================================================================
    // Views for the invariants
    // =============================================================================================

    function actors() external view returns (address[] memory) {
        return _actors;
    }

    function expectedOf(address account) external view returns (Expected memory) {
        return _expected[account];
    }

    function logSummary() external view {
        console.log("VaultHandler call summary (last run)");
        console.log("  open", callsOpen, "deposit", callsDeposit);
        console.log("  withdraw", callsWithdraw, "withdrawInKind", callsWithdrawInKind);
        console.log("  lockGains", callsLockGains, "rebalance", callsRebalance);
        console.log("  rebalanceMany", callsRebalanceMany, "keeperStep", callsKeeperStep);
        console.log("  movePrice", callsMovePrice, "advance", callsAdvance);
        console.log("  donate", callsDonate, "skipped (no eligible actor)", skipped);
        console.log("  full withdrawals", fullWithdrawals, "open positions", vault.accountCount());
        console.log("  trades executed", tradesExecuted, "deferred", tradesDeferred);
    }

    // =============================================================================================
    // Internals
    // =============================================================================================

    /// @dev Runs an owner action as `actor`; any revert is a violation (inputs are always valid),
    ///      and so is any change to another account's position.
    function _ownerCall(address actor, bytes memory data, string memory label) private returns (bool ok) {
        bytes32[] memory before = _hashes();
        vm.recordLogs();
        vm.prank(actor);
        (ok,) = address(vault).call(data);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        if (!ok) {
            ++ownerActionReverts;
            _violation(string.concat(label, " reverted"));
            return false;
        }
        tradesExecuted += _countEvents(logs, IVestroiaVault.Rebalanced.selector, address(0));
        tradesDeferred += _countEvents(logs, IVestroiaVault.RebalanceDeferred.selector, address(0));
        _addRoundingSteps(logs, false);
        _checkOthersUnchanged(before, actor, string.concat(label, " changed another position"));
    }

    function _afterReduce(address actor, uint16 shareBps) private {
        if (shareBps == BPS) {
            ++fullWithdrawals;
            delete _expected[actor];
            roundingSteps[actor] = 0;
            IVestroiaVault.Position memory empty;
            if (keccak256(abi.encode(vault.positionOf(actor))) != keccak256(abi.encode(empty))) {
                ++formulaViolations;
                _violation("full withdrawal left a position behind");
            }
            return;
        }
        Expected storage e = _expected[actor];
        e.floor -= e.floor * shareBps / BPS;
        e.principal -= e.principal * shareBps / BPS;
        ++roundingSteps[actor];
        _checkFormulas(actor, "reduce");
    }

    function _checkFormulas(address actor, string memory label) private {
        IVestroiaVault.Position memory p = vault.positionOf(actor);
        Expected storage e = _expected[actor];
        if (
            p.floor != e.floor || p.principal != e.principal || p.floorBps != e.floorBps
                || p.multiplierWad != e.multiplierWad
        ) {
            ++formulaViolations;
            _violation(string.concat(label, ": floor or principal off its formula"));
        }
    }

    function _readBefore(address account) private view returns (Before memory b) {
        b.position = vault.positionOf(account);
        b.exists = b.position.multiplierWad != 0;
        b.twap = pool.twapPrice(twapWindow);
        if (!b.exists) return b;
        b.status = vault.statusOf(account);
        b.needs = vault.needsRebalance(account);
        if (b.status.action == IVestroiaVault.Action.None) return b;
        (b.fill, b.minOut, b.reason) = _expectedFill(b.status, b.twap);
    }

    /// @dev What the vault should trade for `status`: the planned amount halved until the pool's
    ///      quote meets the TWAP bound (at most six halvings), stopping at a zero quote.
    function _expectedFill(IVestroiaVault.Status memory status, uint256 twap)
        private
        view
        returns (uint256 amountIn, uint256 minOut, IVestroiaVault.DeferReason reason)
    {
        reason = IVestroiaVault.DeferReason.ExecutionBelowTwapBound;
        if (twap == 0) return (0, 0, reason);
        bool selling = status.action == IVestroiaVault.Action.SellRisk;
        amountIn = status.amountIn;
        for (uint256 k; k <= 6 && amountIn != 0; ++k) {
            uint256 quote = pool.quoteExactIn(selling ? address(risk) : address(safe), amountIn);
            if (quote == 0) {
                if (k == 0) reason = IVestroiaVault.DeferReason.ZeroOutput;
                break;
            }
            uint256 atTwap =
                selling ? CppiMath.toSafe(amountIn, twap, priceScale) : CppiMath.toRisk(amountIn, twap, priceScale);
            minOut = atTwap * (BPS - vault.maxDeviationBps()) / BPS;
            if (quote >= minOut) return (amountIn, minOut, reason);
            amountIn >>= 1;
        }
        return (0, 0, reason);
    }

    /// @dev Everything a keeper rebalance can be held to, given the state just before it.
    function _checkRebalance(address account, Before memory b, bool executed, Vm.Log[] memory logs) private {
        uint256 vaultEvents = _countEvents(logs, bytes32(0), address(0));
        bytes32 hashAfter = keccak256(abi.encode(vault.positionOf(account)));
        bool unchanged = hashAfter == keccak256(abi.encode(b.position));

        if (!b.exists || b.status.action == IVestroiaVault.Action.None) {
            if (executed || vaultEvents != 0 || !unchanged) _postCondition("nothing due, yet something happened");
            return;
        }
        if (executed != b.needs) _postCondition("rebalance disagrees with needsRebalance");
        if (!executed) {
            ++tradesDeferred;
            bool emitted = vaultEvents == 1 && logs.length > 0
                && _countEvents(logs, IVestroiaVault.RebalanceDeferred.selector, account) == 1
                && abi.decode(_eventData(logs, IVestroiaVault.RebalanceDeferred.selector), (IVestroiaVault.DeferReason))
                    == b.reason;
            if (!emitted || !unchanged) _postCondition("deferral without its event, or with a change");
            return;
        }
        ++tradesExecuted;
        if (_countEvents(logs, IVestroiaVault.Rebalanced.selector, account) != 0) ++roundingSteps[account];
        _checkExecuted(account, b, _decodeTrade(logs, account), logs);
    }

    function _checkExecuted(address account, Before memory b, Trade memory t, Vm.Log[] memory logs) private {
        IVestroiaVault.Position memory p = vault.positionOf(account);
        bool selling = b.status.action == IVestroiaVault.Action.SellRisk;
        if (!t.found || t.action != b.status.action || t.amountIn != b.fill || t.priceWad != b.twap) {
            return _postCondition("Rebalanced event does not match the planned trade");
        }
        if (t.amountOut < b.minOut) _postCondition("filled below the TWAP bound");

        // Balances move by exactly the trade; nothing else in the position changes.
        uint256 safeExpected = selling ? b.position.safeBalance + t.amountOut : b.position.safeBalance - t.amountIn;
        uint256 riskExpected = selling ? b.position.riskBalance - t.amountIn : b.position.riskBalance + t.amountOut;
        if (
            p.safeBalance != safeExpected || p.riskBalance != riskExpected || p.floor != b.position.floor
                || p.principal != b.position.principal || p.multiplierWad != b.position.multiplierWad
                || p.floorBps != b.position.floorBps || p.lastRebalanceBlock != block.number
        ) _postCondition("position after the trade");

        // The event reports the stored position valued at the decision price.
        uint256 exposure = CppiMath.toSafe(p.riskBalance, b.twap, priceScale);
        if (t.exposure != exposure || t.value != p.safeBalance + exposure || t.floor != p.floor) {
            _postCondition("Rebalanced event figures");
        }

        // A whole sale leaves the exposure at or below the target it was planned for; a partial one
        // leaves the position outside its band, so it stays due.
        if (selling && t.amountIn == b.status.amountIn && t.exposure > b.status.targetExposure) {
            _postCondition("sale left exposure above target");
        }

        // Value lost at the TWAP is at most maxDeviationBps of the traded value plus 2 raw units:
        // a sale loses toSafe(amountIn) + 1 - amountOut (the floored valuation of what is left
        // can drop one more unit) and amountOut >= minOut > toSafe(amountIn) (1 - dev) - 1; a
        // purchase loses amountIn - toSafe(amountOut), and toSafe(minOut) > amountIn (1 - dev)
        // - 2 price / scale - 1, with price / scale < 1e-12 here.
        uint256 traded = selling ? CppiMath.toSafe(t.amountIn, b.twap, priceScale) : t.amountIn;
        if (b.status.value > t.value) {
            uint256 loss = b.status.value - t.value;
            if (loss * BPS > traded * vault.maxDeviationBps() + 2 * BPS) _postCondition("value lost beyond the bound");
        }

        // FloorBreached is emitted exactly when the trade starts below the floor.
        bool breachReported = _countEvents(logs, IVestroiaVault.FloorBreached.selector, account) == 1;
        if (breachReported != (b.status.value < b.position.floor)) _postCondition("FloorBreached mismatch");
    }

    function _decodeTrade(Vm.Log[] memory logs, address account) private view returns (Trade memory t) {
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory log_ = logs[i];
            if (log_.emitter != address(vault) || log_.topics[0] != IVestroiaVault.Rebalanced.selector) continue;
            if (log_.topics[1] != bytes32(uint256(uint160(account)))) continue;
            t.found = true;
            (t.action, t.amountIn, t.amountOut, t.priceWad, t.value, t.exposure, t.floor) =
                abi.decode(log_.data, (IVestroiaVault.Action, uint256, uint256, uint256, uint256, uint256, uint256));
            return t;
        }
    }

    /// @dev Floor mode bookkeeping: one step per executed trade, plus (keeper steps) one per open
    ///      position for the decision made on floored values.
    function _addRoundingSteps(Vm.Log[] memory logs, bool keeperStep_) private {
        if (_settings.fallBoundWad == 0) return;
        for (uint256 i; i < ACTORS; ++i) {
            address actor = _actors[i];
            roundingSteps[actor] += _countEvents(logs, IVestroiaVault.Rebalanced.selector, actor);
            if (keeperStep_ && _expected[actor].open) ++roundingSteps[actor];
        }
    }

    /// @dev Vault events in `logs` with `topic0` (any when zero) for `account` (any when zero).
    function _countEvents(Vm.Log[] memory logs, bytes32 topic0, address account) private view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(vault)) continue;
            if (topic0 != bytes32(0) && logs[i].topics[0] != topic0) continue;
            if (account != address(0) && logs[i].topics[1] != bytes32(uint256(uint160(account)))) continue;
            ++n;
        }
    }

    function _eventData(Vm.Log[] memory logs, bytes32 topic0) private view returns (bytes memory) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(vault) && logs[i].topics[0] == topic0) return logs[i].data;
        }
        return "";
    }

    function _hashes() private view returns (bytes32[] memory hashes) {
        hashes = new bytes32[](ACTORS);
        for (uint256 i; i < ACTORS; ++i) {
            hashes[i] = keccak256(abi.encode(vault.positionOf(_actors[i])));
        }
    }

    function _checkOthersUnchanged(bytes32[] memory before, address actor, string memory message) private {
        for (uint256 i; i < ACTORS; ++i) {
            if (_actors[i] == actor) continue;
            if (keccak256(abi.encode(vault.positionOf(_actors[i]))) != before[i]) {
                ++isolationViolations;
                _violation(message);
            }
        }
    }

    /// @dev An actor with (`withPosition`) or without a position, starting from the seeded index.
    function _pickActor(uint256 seed, bool withPosition) private view returns (address) {
        for (uint256 i; i < ACTORS; ++i) {
            address actor = _actors[(seed % ACTORS + i) % ACTORS];
            if (_expected[actor].open == withPosition) return actor;
        }
        return address(0);
    }

    function _share(uint256 seed) private pure returns (uint16) {
        // One withdrawal in four closes the position.
        // forge-lint: disable-next-line(unsafe-typecast)
        return seed % 4 == 0 ? uint16(BPS) : uint16(_bound(seed >> 2, 1, BPS - 1));
    }

    function _fund(address actor, uint256 amount) private {
        safe.mint(actor, amount);
        vm.prank(actor);
        safe.approve(address(vault), type(uint256).max);
    }

    function _roll(uint256 blocks) private {
        vm.roll(block.number + blocks);
        vm.warp(block.timestamp + blocks);
    }

    /// @dev Swap until the spot price reaches `target`, with the smallest input that gets there
    ///      (bisection on the pool's own quote, as PoolFixture._moveSpotTo).
    function _moveSpotTo(uint256 target) private {
        uint256 spot = pool.spotPrice();
        if (target == spot) return;
        bool sellRisk = target < spot;
        (uint256 reserveRisk, uint256 reserveSafe) = pool.getReserves();
        uint256 low;
        uint256 high = (sellRisk ? reserveRisk : reserveSafe) * 1000;
        if (!_reaches(sellRisk, high, reserveRisk, reserveSafe, target)) return;
        while (high - low > 1) {
            uint256 mid = (low + high) >> 1;
            if (_reaches(sellRisk, mid, reserveRisk, reserveSafe, target)) high = mid;
            else low = mid;
        }
        TestToken tokenIn = sellRisk ? risk : safe;
        // A move too small for any swap to pay out is below the pool's resolution: leave the price.
        if (pool.quoteExactIn(address(tokenIn), high) == 0) return;
        tokenIn.mint(address(this), high);
        pool.swapExactIn(address(tokenIn), high, 0, address(this));
    }

    function _reaches(bool sellRisk, uint256 amountIn, uint256 reserveRisk, uint256 reserveSafe, uint256 target)
        private
        view
        returns (bool)
    {
        if (amountIn == 0) return false;
        uint256 amountOut = pool.quoteExactIn(sellRisk ? address(risk) : address(safe), amountIn);
        uint256 price = sellRisk
            ? Math.mulDiv(reserveSafe - amountOut, priceScale, reserveRisk + amountIn)
            : Math.mulDiv(reserveSafe + amountIn, priceScale, reserveRisk - amountOut);
        return sellRisk ? price <= target : price >= target;
    }

    function _skip() private {
        ++skipped;
    }

    function _postCondition(string memory message) private {
        ++postConditionViolations;
        _violation(message);
    }

    function _violation(string memory message) private {
        if (bytes(earliestViolation).length == 0) earliestViolation = message;
    }
}
