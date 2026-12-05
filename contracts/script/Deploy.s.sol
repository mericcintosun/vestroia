// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Script } from "forge-std/Script.sol";
import { VmSafe } from "forge-std/Vm.sol";
import { console2 } from "forge-std/console2.sol";

import { Bootstrap } from "../src/deploy/Bootstrap.sol";
import { ISpotMarket } from "../src/interfaces/ISpotMarket.sol";
import { IVestroiaVault } from "../src/interfaces/IVestroiaVault.sol";

/// @title Deploy
/// @notice Deploys one Vestroia instance (tokens, pool, vault) through Bootstrap and records the
///         addresses in `deployments/<chainId>.json`, the single source the services and the web
///         app read.
/// @dev Every parameter has a default and can be overridden from the environment:
///      ADMIN_ADDRESS, OPERATOR_ADDRESS (both default to the broadcasting account),
///      POOL_FEE_BPS, INITIAL_PRICE_WAD, SEED_SAFE, FAUCET_AMOUNT, FAUCET_COOLDOWN,
///      TWAP_WINDOW, REBALANCE_BAND_BPS, MAX_DEVIATION_BPS, MIN_FLOOR_BPS, MAX_FLOOR_BPS,
///      MIN_MULTIPLIER_WAD, MAX_MULTIPLIER_WAD, MIN_DEPOSIT.
///      The broadcasting key is read from DEPLOYER_PRIVATE_KEY when it is set, so it never has to
///      appear on a command line; without it the key comes from forge's own wallet options.
///      Usage: forge script script/Deploy.s.sol --rpc-url <url> --broadcast
contract Deploy is Script {
    function run() external returns (Bootstrap bootstrap) {
        uint256 deployerKey = vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        if (deployerKey == 0) vm.startBroadcast();
        else vm.startBroadcast(deployerKey);
        (, address broadcaster,) = vm.readCallers();
        Bootstrap.Params memory params = _params(broadcaster);
        bootstrap = new Bootstrap(params);
        vm.stopBroadcast();

        console2.log("bootstrap ", address(bootstrap));
        console2.log("vault     ", address(bootstrap.vault()));
        console2.log("pool      ", address(bootstrap.pool()));
        console2.log("safeAsset ", address(bootstrap.safeAsset()));
        console2.log("riskAsset ", address(bootstrap.riskAsset()));
        console2.log("admin     ", params.admin);
        console2.log("operator  ", params.operator);

        // A dry run must not leave a deployment file behind for contracts that do not exist.
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) _record(bootstrap, params);
    }

    function _params(address broadcaster) internal view returns (Bootstrap.Params memory) {
        return Bootstrap.Params({
            admin: vm.envOr("ADMIN_ADDRESS", broadcaster),
            operator: vm.envOr("OPERATOR_ADDRESS", broadcaster),
            poolFeeBps: uint16(vm.envOr("POOL_FEE_BPS", uint256(30))),
            initialPriceWad: vm.envOr("INITIAL_PRICE_WAD", uint256(0.02e18)),
            seedSafe: vm.envOr("SEED_SAFE", uint256(1_000_000e6)),
            safeFaucetAmount: vm.envOr("FAUCET_AMOUNT", uint256(1000e6)),
            safeFaucetCooldown: vm.envOr("FAUCET_COOLDOWN", uint256(1 hours)),
            vault: IVestroiaVault.Config({
                market: ISpotMarket(address(0)), // set by Bootstrap
                twapWindow: uint32(vm.envOr("TWAP_WINDOW", uint256(10))),
                rebalanceBandBps: uint16(vm.envOr("REBALANCE_BAND_BPS", uint256(500))),
                maxDeviationBps: uint16(vm.envOr("MAX_DEVIATION_BPS", uint256(200))),
                minFloorBps: uint16(vm.envOr("MIN_FLOOR_BPS", uint256(5000))),
                maxFloorBps: uint16(vm.envOr("MAX_FLOOR_BPS", uint256(9900))),
                minMultiplierWad: uint64(vm.envOr("MIN_MULTIPLIER_WAD", uint256(1e18))),
                maxMultiplierWad: uint64(vm.envOr("MAX_MULTIPLIER_WAD", uint256(6e18))),
                minDeposit: uint128(vm.envOr("MIN_DEPOSIT", uint256(1e6)))
            })
        });
    }

    function _record(Bootstrap bootstrap, Bootstrap.Params memory params) internal {
        string memory key = "deployment";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "deployedAtBlock", block.number);
        vm.serializeAddress(key, "bootstrap", address(bootstrap));
        vm.serializeAddress(key, "vault", address(bootstrap.vault()));
        vm.serializeAddress(key, "pool", address(bootstrap.pool()));
        vm.serializeAddress(key, "safeAsset", address(bootstrap.safeAsset()));
        vm.serializeAddress(key, "riskAsset", address(bootstrap.riskAsset()));
        vm.serializeAddress(key, "admin", params.admin);
        string memory json = vm.serializeAddress(key, "operator", params.operator);

        string memory path = string.concat("deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(json, path);
        console2.log("recorded  ", path);
    }
}
