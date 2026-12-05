// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Vm, VmSafe } from "forge-std/Vm.sol";

import { PoolFixture } from "../utils/PoolFixture.sol";

/// @notice Gas of the vault's entry points against the real pool and real tokens, plus the number of
///         distinct storage slots and accounts each call touches, to ESTIMATE the cost on Monad.
///
/// @dev METHOD. The number logged as `gas` is the gas of one whole transaction (21,000 intrinsic gas
///      plus calldata plus execution, before refunds), measured in a real transaction: each test
///      carries the inline Forge setting that turns isolation on (see the line above each test), so every top-level call
///      from the test is run as its own transaction (`forge test --isolate` does the same for a whole
///      run). In a transaction every account and slot starts cold AND every storage slot keeps its
///      value from before the transaction as the "original" value that SSTORE pricing needs.
///      `vm.lastCallGas()` is read right after the call; in an isolated run it includes the intrinsic
///      gas. (`vm.cool` was tried at the start and rejected: it makes accounts and slots cold again but not
///      the SSTORE "original value", so writes to slots touched earlier in the same test were priced
///      as dirty slots and the result was about 23,000 gas too low for a rebalance.) Refunds (storage
///      cleared by a full withdrawal) are logged separately, not netted.
///
///      MONAD ESTIMATE. Monad prices a cold access higher than Ethereum: a cold storage slot costs
///      8,100 (Ethereum 2,100) and a cold account 10,100 (Ethereum 2,600). Forge cannot simulate that,
///      so the distinct slots and accounts of each call are counted from the state diff
///      (`vm.startStateDiffRecording`) and the estimate is
///        estimate = ethereum gas + slots * (8,100 - 2,100) + coldAccounts * (10,100 - 2,600).
///      Assumptions, all of which make this an ESTIMATE and not a measurement: (a) every distinct slot
///      is charged one cold access and every further access is warm, as on Ethereum; (b) the vault
///      (the transaction's target) and the sender are warm from the start and not counted as cold
///      accounts; (c) only the cold-access price changes, every other opcode costs what it costs on
///      Ethereum (including the SSTORE amounts); (d) Monad charges the gas LIMIT, not the gas used, so
///      the estimate is what a caller pays with a tight gas limit. Nothing here is asserted.
contract VaultGasTest is PoolFixture {
    uint256 internal constant ETH_COLD_SLOAD = 2100;
    uint256 internal constant MONAD_COLD_SLOAD = 8100;
    uint256 internal constant ETH_COLD_ACCOUNT = 2600;
    uint256 internal constant MONAD_COLD_ACCOUNT = 10_100;

    struct Measure {
        uint256 gas; // transaction gas before refunds, cold start
        uint256 refund; // refund counter at the end
        uint256 slots; // distinct (account, slot) pairs read or written
        uint256 slotsWritten; // distinct (account, slot) pairs written
        uint256 coldAccounts; // distinct accounts called, minus the vault (the transaction target)
        uint256 monadEstimate;
    }

    uint256 private _epoch;
    mapping(bytes32 key => uint256 epoch) private _seenSlot;
    mapping(bytes32 key => uint256 epoch) private _seenWritten;

    // ------------------------------------------------------------- measuring

    /// @dev `vm.lastCallGas()` read without the typed struct: the installed forge returns the five
    ///      leading fields (limit, used, memory, refunded, remaining) and the struct in the vendored
    ///      forge-std has a sixth, which would make a typed call fail to decode.
    function _lastCallGas() internal view returns (uint256 used, int256 refunded) {
        (bool ok, bytes memory ret) = address(vm).staticcall(abi.encodeWithSignature("lastCallGas()"));
        require(ok, "VaultGas: lastCallGas unavailable");
        (, uint64 total,, int64 refund,) = abi.decode(ret, (uint64, uint64, uint64, int64, uint64));
        return (total, int256(refund));
    }

    /// @dev Calls the vault as `from` with `data` and measures it (see the contract comment).
    function _measure(string memory name, address from, bytes memory data) internal returns (Measure memory m) {
        vm.startStateDiffRecording();
        vm.prank(from);
        (bool ok,) = address(vault).call(data);
        (uint256 used, int256 refunded) = _lastCallGas();
        Vm.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        require(ok, "VaultGas: measured call reverted");

        // An isolated transaction includes the intrinsic gas, so it can never be below 21,000.
        require(used >= 21_000, "VaultGas: not isolated");
        m.gas = used;
        // forge-lint: disable-next-line(unsafe-typecast)
        m.refund = refunded > 0 ? uint256(refunded) : 0; // positive, checked by the condition
        _count(accesses, m);
        m.monadEstimate = m.gas + m.slots * (MONAD_COLD_SLOAD - ETH_COLD_SLOAD) + m.coldAccounts
            * (MONAD_COLD_ACCOUNT - ETH_COLD_ACCOUNT);
        _log(name, m);
    }

    function _count(Vm.AccountAccess[] memory accesses, Measure memory m) private {
        ++_epoch;
        address[8] memory accounts;
        uint256 accountCount;
        for (uint256 i; i < accesses.length; ++i) {
            Vm.AccountAccess memory a = accesses[i];
            bool isCall = a.kind == VmSafe.AccountAccessKind.Call || a.kind == VmSafe.AccountAccessKind.StaticCall;
            if (isCall && a.account != address(vault) && !_contains(accounts, accountCount, a.account)) {
                accounts[accountCount++] = a.account;
            }
            for (uint256 j; j < a.storageAccesses.length; ++j) {
                Vm.StorageAccess memory s = a.storageAccesses[j];
                bytes32 key = keccak256(abi.encode(s.account, s.slot));
                if (_seenSlot[key] != _epoch) {
                    _seenSlot[key] = _epoch;
                    ++m.slots;
                }
                if (s.isWrite && _seenWritten[key] != _epoch) {
                    _seenWritten[key] = _epoch;
                    ++m.slotsWritten;
                }
            }
        }
        m.coldAccounts = accountCount;
    }

    function _contains(address[8] memory list, uint256 n, address who) private pure returns (bool) {
        for (uint256 i; i < n; ++i) {
            if (list[i] == who) return true;
        }
        return false;
    }

    function _log(string memory name, Measure memory m) internal {
        emit log_string(string.concat(
                "GAS | ",
                name,
                " | gas ",
                vm.toString(m.gas),
                " | refund ",
                vm.toString(m.refund),
                " | slots ",
                vm.toString(m.slots),
                " (written ",
                vm.toString(m.slotsWritten),
                ") | cold accounts ",
                vm.toString(m.coldAccounts),
                " | Monad estimate ",
                vm.toString(m.monadEstimate)
            ));
    }

    // ----------------------------------------------------------------- state

    /// @dev One other account already has a position and a block has passed since the last pool
    ///      trade, so the measured call is a typical one (non-empty account set, new pool observation).
    function _typicalState() internal {
        _open(bob, 100 * USD);
        _advance(1);
    }

    function _book(uint256 n) internal returns (address[] memory accounts) {
        accounts = new address[](n);
        for (uint256 i; i < n; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            accounts[i] = address(uint160(0x10000 + i)); // small test index, cannot truncate
            _open(accounts[i], 100 * USD);
        }
    }

    // ----------------------------------------------------------------- tests

    /// forge-config: default.isolate = true
    function test_Gas_Open() public {
        _typicalState();
        _fund(alice, 100 * USD);
        _measure(
            "open (new position for the account, includes the opening purchase)",
            alice,
            abi.encodeCall(vault.open, (100 * USD, FLOOR_90, MULT_4X))
        );
    }

    /// forge-config: default.isolate = true
    function test_Gas_Deposit() public {
        _typicalState();
        _open(alice, 100 * USD);
        _fund(alice, 100 * USD);
        _advance(1);
        _measure("deposit (includes the rebalance purchase)", alice, abi.encodeCall(vault.deposit, (100 * USD)));
    }

    /// forge-config: default.isolate = true
    function test_Gas_WithdrawHalf() public {
        _typicalState();
        _open(alice, 100 * USD);
        _advance(1);
        _measure("withdraw 50% (sells the risk half)", alice, abi.encodeCall(vault.withdraw, (5000, 0)));
    }

    /// forge-config: default.isolate = true
    function test_Gas_WithdrawAll() public {
        _typicalState();
        _open(alice, 100 * USD);
        _advance(1);
        _measure("withdraw 100% (closes the position)", alice, abi.encodeCall(vault.withdraw, (10_000, 0)));
    }

    /// forge-config: default.isolate = true
    function test_Gas_RebalanceSell() public {
        _typicalState();
        _open(alice, 100 * USD);
        _setPrice(_shifted(P0, -800));
        Measure memory m = _measure("rebalance (a sale)", keeper, abi.encodeCall(vault.rebalance, (alice)));
        assertGt(m.gas, 0);
    }

    /// forge-config: default.isolate = true
    function test_Gas_RebalanceBuy() public {
        _typicalState();
        _open(alice, 100 * USD);
        _setPrice(_shifted(P0, 1000));
        assertTrue(vault.needsRebalance(alice), "a purchase is due after the rally");
        Measure memory m = _measure("rebalance (a purchase)", keeper, abi.encodeCall(vault.rebalance, (alice)));
        assertGt(m.gas, 0);
    }

    /// forge-config: default.isolate = true
    function test_Gas_RebalanceMany1() public {
        _rebalanceMany(1);
    }

    /// forge-config: default.isolate = true
    function test_Gas_RebalanceMany10() public {
        _rebalanceMany(10);
    }

    /// forge-config: default.isolate = true
    function test_Gas_RebalanceMany50() public {
        _rebalanceMany(50);
    }

    /// @dev `n` accounts, all with a sale due after a fall of 8%.
    function _rebalanceMany(uint256 n) internal {
        address[] memory accounts = _book(n);
        _setPrice(_shifted(P0, -800));
        assertEq(vault.accountsPending(0, n).length, n, "all due");
        Measure memory m = _measure(
            string.concat("rebalanceMany with ", vm.toString(n), " due accounts (sales)"),
            keeper,
            abi.encodeCall(vault.rebalanceMany, (accounts))
        );
        emit log_named_decimal_uint("  gas per account (Ethereum, cold)", m.gas * 1e6 / n, 6);
        emit log_named_decimal_uint("  gas per account (Monad estimate)", m.monadEstimate * 1e6 / n, 6);
        assertEq(vault.accountsPending(0, n).length, 0, "all executed");
    }
}
