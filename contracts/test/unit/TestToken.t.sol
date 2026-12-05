// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";

import { ITestToken } from "../../src/interfaces/ITestToken.sol";
import { TestToken } from "../../src/tokens/TestToken.sol";

contract TestTokenTest is Test {
    uint256 internal constant FAUCET_AMOUNT = 1000e6;
    uint256 internal constant FAUCET_COOLDOWN = 1 days;

    TestToken internal token;
    address internal owner = makeAddr("owner");
    address internal minter = makeAddr("minter");
    address internal alice = makeAddr("alice");

    function setUp() public {
        vm.warp(1_700_000_000);
        token = new TestToken("Test USD", "tUSD", 6, owner, FAUCET_AMOUNT, FAUCET_COOLDOWN);
    }

    function test_Constructor_SetsMetadata() public view {
        assertEq(token.name(), "Test USD");
        assertEq(token.symbol(), "tUSD");
        assertEq(token.decimals(), 6);
        assertEq(token.owner(), owner);
        assertEq(token.faucetAmount(), FAUCET_AMOUNT);
        assertEq(token.faucetCooldown(), FAUCET_COOLDOWN);
        assertEq(token.totalSupply(), 0);
    }

    function test_Decimals_ReturnsConfiguredValue() public {
        assertEq(new TestToken("A", "A", 0, owner, 0, 0).decimals(), 0);
        assertEq(new TestToken("B", "B", 8, owner, 0, 0).decimals(), 8);
        assertEq(new TestToken("C", "C", 18, owner, 0, 0).decimals(), 18);
        assertEq(new TestToken("D", "D", 24, owner, 0, 0).decimals(), 24);
    }

    function test_Constructor_RevertsOnZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new TestToken("Test USD", "tUSD", 6, address(0), FAUCET_AMOUNT, FAUCET_COOLDOWN);
    }

    function test_Mint_RevertsForNonMinter() public {
        vm.prank(alice);
        vm.expectRevert(ITestToken.NotMinter.selector);
        token.mint(alice, 1);
    }

    function test_Mint_OwnerIsNotImplicitlyMinter() public {
        assertFalse(token.isMinter(owner));
        vm.prank(owner);
        vm.expectRevert(ITestToken.NotMinter.selector);
        token.mint(owner, 1);
    }

    function test_Mint_MinterMints() public {
        vm.prank(owner);
        token.setMinter(minter, true);
        vm.prank(minter);
        token.mint(alice, 123e6);
        assertEq(token.balanceOf(alice), 123e6);
        assertEq(token.totalSupply(), 123e6);
    }

    function test_SetMinter_EmitsAndToggles() public {
        vm.expectEmit(true, false, false, true, address(token));
        emit ITestToken.MinterSet(minter, true);
        vm.prank(owner);
        token.setMinter(minter, true);
        assertTrue(token.isMinter(minter));

        vm.expectEmit(true, false, false, true, address(token));
        emit ITestToken.MinterSet(minter, false);
        vm.prank(owner);
        token.setMinter(minter, false);
        assertFalse(token.isMinter(minter));

        vm.prank(minter);
        vm.expectRevert(ITestToken.NotMinter.selector);
        token.mint(alice, 1);
    }

    function test_SetMinter_RevertsForNonOwner() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        token.setMinter(alice, true);
    }

    function test_SetMinter_MinterCannotNameMinters() public {
        vm.prank(owner);
        token.setMinter(minter, true);
        vm.prank(minter);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, minter));
        token.setMinter(alice, true);
    }

    function test_SetMinter_FollowsOwnershipTransfer() public {
        address newOwner = makeAddr("newOwner");
        vm.prank(owner);
        token.transferOwnership(newOwner);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        token.setMinter(minter, true);
        vm.prank(newOwner);
        token.setMinter(minter, true);
        assertTrue(token.isMinter(minter));
    }

    function test_Faucet_MintsAmountAndSetsCooldown() public {
        assertEq(token.nextFaucetAt(alice), 0);
        vm.expectEmit(true, false, false, true, address(token));
        emit ITestToken.FaucetUsed(alice, FAUCET_AMOUNT);
        vm.prank(alice);
        token.faucet();
        assertEq(token.balanceOf(alice), FAUCET_AMOUNT);
        assertEq(token.nextFaucetAt(alice), block.timestamp + FAUCET_COOLDOWN);
    }

    function test_Faucet_RevertsDuringCooldown() public {
        vm.prank(alice);
        token.faucet();
        uint256 availableAt = block.timestamp + FAUCET_COOLDOWN;

        vm.warp(availableAt - 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ITestToken.FaucetCooldown.selector, availableAt));
        token.faucet();
    }

    function test_Faucet_AllowedAgainAtCooldownEnd() public {
        vm.prank(alice);
        token.faucet();
        vm.warp(block.timestamp + FAUCET_COOLDOWN);
        vm.prank(alice);
        token.faucet();
        assertEq(token.balanceOf(alice), 2 * FAUCET_AMOUNT);
        assertEq(token.nextFaucetAt(alice), block.timestamp + FAUCET_COOLDOWN);
    }

    function test_Faucet_CooldownIsPerAccount() public {
        vm.prank(alice);
        token.faucet();
        address bob = makeAddr("bob");
        vm.prank(bob);
        token.faucet();
        assertEq(token.balanceOf(bob), FAUCET_AMOUNT);
    }

    function test_Faucet_RevertsWhenDisabled() public {
        TestToken disabled = new TestToken("Test MON", "tMON", 18, owner, 0, 1 days);
        vm.prank(alice);
        vm.expectRevert(ITestToken.FaucetDisabled.selector);
        disabled.faucet();
    }

    function test_Faucet_ZeroCooldownAllowsRepeatedCalls() public {
        TestToken noCooldown = new TestToken("T", "T", 18, owner, 5e18, 0);
        vm.startPrank(alice);
        noCooldown.faucet();
        noCooldown.faucet();
        vm.stopPrank();
        assertEq(noCooldown.balanceOf(alice), 10e18);
    }

    function test_Faucet_MaxCooldownSaturates() public {
        TestToken once = new TestToken("T", "T", 18, owner, 5e18, type(uint256).max);
        vm.prank(alice);
        once.faucet();
        assertEq(once.nextFaucetAt(alice), type(uint256).max);
        vm.warp(block.timestamp + 3650 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ITestToken.FaucetCooldown.selector, type(uint256).max));
        once.faucet();
    }

    function test_Permit_SetsAllowanceFromSignature() public {
        (address holder, uint256 holderKey) = makeAddrAndKey("holder");
        address spender = makeAddr("spender");
        uint256 value = 500e6;
        uint256 deadline = block.timestamp + 1 hours;
        uint256 nonce = token.nonces(holder);

        bytes32 permitTypehash =
            keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
        bytes32 structHash = keccak256(abi.encode(permitTypehash, holder, spender, value, nonce, deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(holderKey, digest);

        token.permit(holder, spender, value, deadline, v, r, s);
        assertEq(token.allowance(holder, spender), value);
        assertEq(token.nonces(holder), nonce + 1);

        // The same signature cannot be replayed.
        vm.expectRevert();
        token.permit(holder, spender, value, deadline, v, r, s);
    }

    function test_Permit_DomainUsesTokenName() public view {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("Test USD")),
                keccak256(bytes("1")),
                block.chainid,
                address(token)
            )
        );
        assertEq(token.DOMAIN_SEPARATOR(), expected);
    }
}
