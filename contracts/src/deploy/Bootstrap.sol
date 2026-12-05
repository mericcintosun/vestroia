// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Math } from "@openzeppelin/contracts/utils/math/Math.sol";

import { ISpotMarket } from "../interfaces/ISpotMarket.sol";
import { IVestroiaVault } from "../interfaces/IVestroiaVault.sol";
import { ConstantProductPool } from "../market/ConstantProductPool.sol";
import { TestToken } from "../tokens/TestToken.sol";
import { VestroiaVault } from "../VestroiaVault.sol";

/// @title Bootstrap
/// @notice Deploys a complete testnet instance in one transaction: the two test tokens, the pool
///         with its seed liquidity, and the vault wired to that pool.
/// @dev One transaction keeps the instance atomic (it exists completely or not at all) and keeps
///      deployment cheap on a chain that charges for the gas limit of every transaction.
///      After construction this contract holds no role and no funds:
///      - the seed liquidity's shares are sent to an unreachable address, so the market cannot be
///        withdrawn;
///      - `admin` owns both test tokens (it can name minters) and `operator` is their only minter;
///      - the vault has no owner at all.
///      The tokens are valueless test assets: whoever can mint them can move the pool price. That
///      is the point of the operator, which replays recorded market prices on a testnet that has
///      no market of its own.
contract Bootstrap {
    /// @param admin Owner of both test tokens once setup is done.
    /// @param operator Minter of both test tokens: the account that moves the pool price.
    /// @param poolFeeBps Pool swap fee in basis points.
    /// @param initialPriceWad Pool starting price: whole safe tokens per whole risk token, 1e18.
    /// @param seedSafe Safe-asset side of the seed liquidity, in raw units; the risk side is
    ///        derived from the starting price.
    /// @param safeFaucetAmount Safe-asset amount one faucet() call mints (0 disables the faucet).
    /// @param safeFaucetCooldown Seconds between two faucet() calls from one account.
    /// @param vault Vault configuration; its `market` field is ignored and set to the new pool.
    struct Params {
        address admin;
        address operator;
        uint16 poolFeeBps;
        uint256 initialPriceWad;
        uint256 seedSafe;
        uint256 safeFaucetAmount;
        uint256 safeFaucetCooldown;
        IVestroiaVault.Config vault;
    }

    address private constant LOCKED_SHARES_HOLDER = address(0xdead);

    /// @notice The safe asset: a 6-decimal test dollar with a public faucet.
    TestToken public immutable safeAsset;
    /// @notice The risk asset: an 18-decimal test MON without a faucet.
    TestToken public immutable riskAsset;
    /// @notice The market the vault prices and trades against.
    ConstantProductPool public immutable pool;
    /// @notice The vault.
    VestroiaVault public immutable vault;
    /// @notice Owner of both test tokens.
    address public immutable admin;
    /// @notice Minter of both test tokens.
    address public immutable operator;
    /// @notice Block this instance was deployed in.
    uint256 public immutable deployedAtBlock;

    event Bootstrapped(
        address indexed vault,
        address indexed pool,
        address safeAsset,
        address riskAsset,
        address indexed admin,
        address operator
    );

    error ZeroAddress();
    error InvalidSeed();

    constructor(Params memory params) {
        if (params.admin == address(0) || params.operator == address(0)) revert ZeroAddress();
        if (params.initialPriceWad == 0 || params.seedSafe == 0) revert InvalidSeed();

        TestToken safe = new TestToken(
            "Vestroia Test USD", "tUSD", 6, address(this), params.safeFaucetAmount, params.safeFaucetCooldown
        );
        TestToken risk = new TestToken("Vestroia Test MON", "tMON", 18, address(this), 0, 0);
        ConstantProductPool pool_ = new ConstantProductPool(address(risk), address(safe), params.poolFeeBps);

        // Seed the market at the starting price. This contract mints for exactly this step.
        uint256 seedRisk = Math.mulDiv(params.seedSafe, pool_.priceScale(), params.initialPriceWad);
        if (seedRisk == 0) revert InvalidSeed();
        safe.setMinter(address(this), true);
        risk.setMinter(address(this), true);
        safe.mint(address(this), params.seedSafe);
        risk.mint(address(this), seedRisk);
        safe.approve(address(pool_), params.seedSafe);
        risk.approve(address(pool_), seedRisk);
        pool_.addLiquidity(seedRisk, params.seedSafe, 0, LOCKED_SHARES_HOLDER);
        safe.setMinter(address(this), false);
        risk.setMinter(address(this), false);

        IVestroiaVault.Config memory config = params.vault;
        config.market = ISpotMarket(address(pool_));
        VestroiaVault vault_ = new VestroiaVault(config);

        safe.setMinter(params.operator, true);
        risk.setMinter(params.operator, true);
        safe.transferOwnership(params.admin);
        risk.transferOwnership(params.admin);

        safeAsset = safe;
        riskAsset = risk;
        pool = pool_;
        vault = vault_;
        admin = params.admin;
        operator = params.operator;
        deployedAtBlock = block.number;
        emit Bootstrapped(address(vault_), address(pool_), address(safe), address(risk), params.admin, params.operator);
    }
}
