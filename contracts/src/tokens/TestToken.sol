// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { ERC20Permit } from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { ITestToken } from "../interfaces/ITestToken.sol";

/// @title TestToken
/// @notice A valueless ERC-20 with permit for testnets. Minters named by the owner mint freely;
///         anyone can call faucet() for a fixed amount once per cooldown.
/// @dev The owner is not a minter unless it names itself one.
contract TestToken is ERC20, ERC20Permit, Ownable, ITestToken {
    uint8 private immutable _tokenDecimals;

    /// @notice Amount one faucet() call mints; 0 disables the faucet.
    uint256 public immutable faucetAmount;
    /// @notice Seconds a caller must wait between faucet() calls.
    uint256 public immutable faucetCooldown;

    /// @notice Whether `account` may call mint().
    mapping(address account => bool allowed) public isMinter;
    /// @notice Timestamp from which `account` may call faucet() again (0 = now).
    mapping(address account => uint256 timestamp) public nextFaucetAt;

    /// @param name_ ERC-20 name, also the EIP-712 domain name used by permit.
    /// @param symbol_ ERC-20 symbol.
    /// @param decimals_ Value decimals() returns.
    /// @param initialOwner Account allowed to name minters.
    /// @param faucetAmount_ Amount one faucet() call mints; 0 disables the faucet.
    /// @param faucetCooldown_ Seconds between two faucet() calls from the same account.
    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        address initialOwner,
        uint256 faucetAmount_,
        uint256 faucetCooldown_
    ) ERC20(name_, symbol_) ERC20Permit(name_) Ownable(initialOwner) {
        _tokenDecimals = decimals_;
        faucetAmount = faucetAmount_;
        faucetCooldown = faucetCooldown_;
    }

    /// @notice Mint `amount` to `to`. Minters only.
    /// @param to Receiver of the new tokens.
    /// @param amount Amount to mint, in raw units.
    function mint(address to, uint256 amount) external {
        if (!isMinter[msg.sender]) revert NotMinter();
        _mint(to, amount);
    }

    /// @notice Grant or revoke the minter role. Owner only.
    /// @param account Account whose role changes.
    /// @param allowed True to grant, false to revoke.
    function setMinter(address account, bool allowed) external onlyOwner {
        isMinter[account] = allowed;
        emit MinterSet(account, allowed);
    }

    /// @notice Mint faucetAmount() to the caller, at most once per faucetCooldown() seconds.
    /// @dev The next allowed time saturates, so a cooldown of type(uint256).max means "once ever"
    ///      instead of making every call overflow.
    function faucet() external {
        uint256 amount = faucetAmount;
        if (amount == 0) revert FaucetDisabled();
        uint256 availableAt = nextFaucetAt[msg.sender];
        // A cooldown measured in seconds is the intended behaviour; drift of a few seconds is harmless.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < availableAt) revert FaucetCooldown(availableAt);

        nextFaucetAt[msg.sender] = Math.saturatingAdd(block.timestamp, faucetCooldown);
        _mint(msg.sender, amount);
        emit FaucetUsed(msg.sender, amount);
    }

    /// @notice Number of decimals used to display amounts, as configured at deployment.
    /// @return The configured decimals.
    function decimals() public view override(ERC20, IERC20Metadata) returns (uint8) {
        return _tokenDecimals;
    }
}
