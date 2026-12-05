// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";

import { Deploy } from "../../script/Deploy.s.sol";
import { Bootstrap } from "../../src/deploy/Bootstrap.sol";
import { ISpotMarket } from "../../src/interfaces/ISpotMarket.sol";
import { ITestToken } from "../../src/interfaces/ITestToken.sol";
import { IVestroiaVault } from "../../src/interfaces/IVestroiaVault.sol";
import { ConstantProductPool } from "../../src/market/ConstantProductPool.sol";
import { TestToken } from "../../src/tokens/TestToken.sol";
import { VestroiaVault } from "../../src/VestroiaVault.sol";

contract BootstrapTest is Test {
    uint256 private constant USD = 1e6;
    uint256 private constant RISK = 1e18;
    uint256 private constant P0 = 0.02e18;

    address private admin = makeAddr("admin");
    address private operator = makeAddr("operator");
    address private alice = makeAddr("alice");

    Bootstrap private bootstrap;
    TestToken private safe;
    TestToken private risk;
    ConstantProductPool private pool;
    VestroiaVault private vault;

    function setUp() public {
        bootstrap = new Bootstrap(_params());
        safe = bootstrap.safeAsset();
        risk = bootstrap.riskAsset();
        pool = bootstrap.pool();
        vault = bootstrap.vault();
    }

    function _params() private view returns (Bootstrap.Params memory) {
        return Bootstrap.Params({
            admin: admin,
            operator: operator,
            poolFeeBps: 30,
            initialPriceWad: P0,
            seedSafe: 1_000_000 * USD,
            safeFaucetAmount: 1000 * USD,
            safeFaucetCooldown: 1 hours,
            vault: IVestroiaVault.Config({
                market: ISpotMarket(address(0xBEEF)), // ignored: Bootstrap wires the pool it deploys
                twapWindow: 10,
                rebalanceBandBps: 500,
                maxDeviationBps: 200,
                minFloorBps: 5000,
                maxFloorBps: 9900,
                minMultiplierWad: 1e18,
                maxMultiplierWad: 6e18,
                minDeposit: 1e6
            })
        });
    }

    function test_Tokens_AreTheTestAssets() public view {
        assertEq(safe.symbol(), "tUSD");
        assertEq(safe.decimals(), 6);
        assertEq(safe.faucetAmount(), 1000 * USD);
        assertEq(safe.faucetCooldown(), 1 hours);
        assertEq(risk.symbol(), "tMON");
        assertEq(risk.decimals(), 18);
        assertEq(risk.faucetAmount(), 0);
    }

    function test_Roles_AdminOwnsTokens_OperatorMints_BootstrapKeepsNothing() public view {
        assertEq(safe.owner(), admin);
        assertEq(risk.owner(), admin);
        assertTrue(safe.isMinter(operator));
        assertTrue(risk.isMinter(operator));
        assertFalse(safe.isMinter(address(bootstrap)));
        assertFalse(risk.isMinter(address(bootstrap)));
        assertFalse(safe.isMinter(admin));

        assertEq(safe.balanceOf(address(bootstrap)), 0);
        assertEq(risk.balanceOf(address(bootstrap)), 0);
        assertEq(pool.balanceOf(address(bootstrap)), 0);
        assertEq(bootstrap.admin(), admin);
        assertEq(bootstrap.operator(), operator);
        assertEq(bootstrap.deployedAtBlock(), block.number);
    }

    function test_Bootstrap_CannotMintAfterSetup() public {
        vm.prank(address(bootstrap));
        vm.expectRevert(ITestToken.NotMinter.selector);
        safe.mint(alice, 1);
    }

    function test_Pool_IsSeededAtTheStartingPrice_AndItsSharesAreLocked() public view {
        (uint128 reserveRisk, uint128 reserveSafe) = pool.getReserves();
        assertEq(reserveSafe, 1_000_000 * USD);
        assertEq(reserveRisk, 50_000_000 * RISK);
        assertEq(pool.spotPrice(), P0);
        assertEq(pool.feeBps(), 30);
        // Every share, the pool's own minimum included, sits at an address nobody controls.
        assertEq(pool.balanceOf(address(0xdead)), pool.totalSupply());
    }

    function test_Vault_IsWiredToThePoolWithTheGivenConfig() public view {
        assertEq(address(vault.market()), address(pool));
        assertEq(vault.safeAsset(), address(safe));
        assertEq(vault.riskAsset(), address(risk));
        assertEq(vault.priceScale(), 1e30);
        assertEq(vault.twapWindow(), 10);
        assertEq(vault.rebalanceBandBps(), 500);
        assertEq(vault.maxDeviationBps(), 200);
        assertEq(vault.minFloorBps(), 5000);
        assertEq(vault.maxFloorBps(), 9900);
        assertEq(vault.minMultiplierWad(), 1e18);
        assertEq(vault.maxMultiplierWad(), 6e18);
        assertEq(vault.minDeposit(), 1e6);
    }

    function test_FreshInstance_ServesAUserEndToEnd() public {
        vm.startPrank(alice);
        safe.faucet();
        safe.approve(address(vault), type(uint256).max);
        vault.open(100 * USD, 9000, 4e18);
        vm.stopPrank();

        IVestroiaVault.Status memory status = vault.statusOf(alice);
        assertEq(status.floor, 90 * USD);
        assertApproxEqRel(status.exposure, 40 * USD, 0.01e18);
        assertEq(safe.balanceOf(alice), 900 * USD);
    }

    function test_Constructor_RevertsOnZeroAddresses() public {
        Bootstrap.Params memory params = _params();
        params.admin = address(0);
        vm.expectRevert(Bootstrap.ZeroAddress.selector);
        new Bootstrap(params);

        params = _params();
        params.operator = address(0);
        vm.expectRevert(Bootstrap.ZeroAddress.selector);
        new Bootstrap(params);
    }

    function test_Constructor_RevertsOnAnEmptySeed() public {
        Bootstrap.Params memory params = _params();
        params.seedSafe = 0;
        vm.expectRevert(Bootstrap.InvalidSeed.selector);
        new Bootstrap(params);

        params = _params();
        params.initialPriceWad = 0;
        vm.expectRevert(Bootstrap.InvalidSeed.selector);
        new Bootstrap(params);
    }

    function test_DeployScript_BuildsAWorkingInstanceWithDefaults() public {
        Bootstrap deployed = new Deploy().run();

        assertEq(deployed.pool().spotPrice(), P0);
        assertEq(deployed.pool().feeBps(), 30);
        assertEq(deployed.vault().rebalanceBandBps(), 500);
        assertEq(address(deployed.vault().market()), address(deployed.pool()));
        assertEq(deployed.safeAsset().owner(), deployed.admin());
        assertTrue(deployed.riskAsset().isMinter(deployed.operator()));
    }
}
