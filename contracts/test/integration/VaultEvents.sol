// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Vm } from "forge-std/Vm.sol";

import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";

/// @notice Decoding of the vault events the integration, crash-replay, limit and gas tests read from
///         `vm.getRecordedLogs()`. Fields are read by name, never by position in a struct.
library VaultEvents {
    struct Trade {
        address account;
        IVestroiaVault.Action action;
        uint256 amountIn;
        uint256 amountOut;
        uint256 priceWad;
        uint256 value;
        uint256 exposure;
        uint256 floor;
    }

    /// @notice Every `Rebalanced` event in `logs`, in emission order.
    function trades(Vm.Log[] memory logs) internal pure returns (Trade[] memory out) {
        uint256 n = count(logs, IVestroiaVault.Rebalanced.selector);
        out = new Trade[](n);
        uint256 k;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != IVestroiaVault.Rebalanced.selector) continue;
            Trade memory t;
            t.account = address(uint160(uint256(logs[i].topics[1])));
            (t.action, t.amountIn, t.amountOut, t.priceWad, t.value, t.exposure, t.floor) =
                abi.decode(logs[i].data, (IVestroiaVault.Action, uint256, uint256, uint256, uint256, uint256, uint256));
            out[k++] = t;
        }
    }

    /// @notice Number of events with topic `selector`.
    function count(Vm.Log[] memory logs, bytes32 selector) internal pure returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length != 0 && logs[i].topics[0] == selector) ++n;
        }
    }

    /// @notice The reason carried by the earliest `RebalanceDeferred` event (reverts if there is none).
    function deferReason(Vm.Log[] memory logs) internal pure returns (IVestroiaVault.DeferReason) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IVestroiaVault.RebalanceDeferred.selector) {
                return abi.decode(logs[i].data, (IVestroiaVault.DeferReason));
            }
        }
        revert("VaultEvents: no RebalanceDeferred");
    }
}
