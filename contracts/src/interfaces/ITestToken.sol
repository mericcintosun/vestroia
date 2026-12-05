// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @title ITestToken
/// @notice A valueless ERC-20 for testnets: minters mint freely, everyone else can use a capped,
///         rate-limited faucet.
interface ITestToken is IERC20Metadata {
    event MinterSet(address indexed account, bool allowed);
    event FaucetUsed(address indexed account, uint256 amount);

    error NotMinter();
    error FaucetDisabled();
    error FaucetCooldown(uint256 availableAt);

    /// @notice Mint `amount` to `to`. Minters only.
    function mint(address to, uint256 amount) external;

    /// @notice Grant or revoke the minter role. Owner only.
    function setMinter(address account, bool allowed) external;

    function isMinter(address account) external view returns (bool);

    /// @notice Mint faucetAmount() to the caller, at most once per faucetCooldown() seconds.
    function faucet() external;

    /// @notice Amount one faucet() call mints; 0 disables the faucet.
    function faucetAmount() external view returns (uint256);

    /// @notice Seconds a caller must wait between faucet() calls.
    function faucetCooldown() external view returns (uint256);

    /// @notice Timestamp from which `account` may call faucet() again (0 = now).
    function nextFaucetAt(address account) external view returns (uint256);
}
