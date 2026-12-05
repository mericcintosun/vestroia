// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ISpotMarket } from "./ISpotMarket.sol";

/// @title IVestroiaVault
/// @notice A non-custodial principal-protection vault. Each account holds one position made of a
///         safe asset and a risk asset. The contract keeps the risk exposure at
///         `multiplier * (value - floor)` (constant proportion portfolio insurance), selling as the
///         price falls so the position value stays above its floor, and buying back as it rises.
///         Anyone may trigger a rebalance; nobody can move a position's funds except its owner.
interface IVestroiaVault {
    // ---------------------------------------------------------------- types

    /// @notice Deployment-time configuration. Immutable for the life of the vault: there is no
    ///         owner, no pause and no upgrade path.
    struct Config {
        ISpotMarket market; // venue used for pricing and swaps
        uint32 twapWindow; // blocks averaged for the valuation price
        uint16 rebalanceBandBps; // rebalance when |exposure - target| >= band * target
        uint16 maxDeviationBps; // max execution shortfall against the TWAP (fee + impact + drift)
        uint16 minFloorBps; // lowest floor a position may choose
        uint16 maxFloorBps; // highest floor a position may choose
        uint64 minMultiplierWad; // lowest multiplier a position may choose (1e18 = 1x)
        uint64 maxMultiplierWad; // highest multiplier a position may choose
        uint128 minDeposit; // smallest deposit, in safe-asset units
    }

    /// @notice One account's position. All amounts are raw token units.
    struct Position {
        uint128 safeBalance; // safe asset held for this position
        uint128 riskBalance; // risk asset held for this position
        uint128 floor; // protected value, in safe-asset units
        uint128 principal; // deposits minus pro-rata withdrawals, in safe-asset units (informational)
        uint64 multiplierWad; // exposure multiplier (1e18 = 1x)
        uint16 floorBps; // floor as a share of deposits, in basis points
        uint64 lastRebalanceBlock; // block of the last executed rebalance (0 = never)
        uint32 checkpointCount; // history points written since the position was opened
    }

    /// @notice What rebalance() would do for a position right now.
    enum Action {
        None,
        SellRisk,
        BuyRisk
    }

    /// @notice Why a rebalance that was due did not execute.
    enum DeferReason {
        ExecutionBelowTwapBound, // market quote is worse than the TWAP bound (manipulation or fast move)
        ZeroOutput // trade is too small to produce any output
    }

    /// @notice A position valued at the TWAP, plus the trade rebalance() would make.
    struct Status {
        uint256 priceWad; // TWAP used for the valuation
        uint256 value; // safeBalance + riskBalance valued at priceWad, in safe-asset units
        uint256 floor; // protected value
        uint256 cushion; // max(value - floor, 0)
        uint256 exposure; // riskBalance valued at priceWad
        uint256 targetExposure; // min(multiplier * cushion, value)
        Action action; // trade direction rebalance() would take now (None = inside the band)
        uint256 amountIn; // amount of the input token that trade would use (0 when None)
        bool floorBreached; // value < floor: the price gapped by more than 1/multiplier between rebalances
    }

    /// @notice One point of a position's on-chain history, packed into a single storage slot.
    ///         Written when a position is opened, added to, has its gains locked, and after every
    ///         executed rebalance, so a chart needs neither an indexer nor a log scan.
    /// @dev Display data only: nothing in the vault reads it back. `priceWad` and `value` saturate
    ///      at their type's maximum instead of reverting.
    struct Checkpoint {
        uint32 timestamp; // block timestamp, seconds
        uint40 blockNumber;
        uint80 priceWad; // valuation price (TWAP) of the transaction that wrote the point
        uint88 value; // position value at that price, in safe-asset units
        uint16 exposureBps; // share of the value held in the risk asset
    }

    // --------------------------------------------------------------- events

    event Opened(address indexed account, uint256 amount, uint16 floorBps, uint64 multiplierWad, uint256 floor);
    event Deposited(address indexed account, uint256 amount, uint256 floor);
    event Withdrawn(address indexed account, uint16 shareBps, uint256 safeOut, uint256 riskSold, uint256 floor);
    event WithdrawnInKind(address indexed account, uint16 shareBps, uint256 safeOut, uint256 riskOut, uint256 floor);
    event GainsLocked(address indexed account, uint256 previousFloor, uint256 floor);

    /// @param action Direction of the executed trade (never None).
    /// @param amountIn Amount of the input token sold (risk asset for SellRisk, safe asset for BuyRisk).
    /// @param amountOut Amount of the output token received.
    /// @param priceWad TWAP the decision was made at.
    /// @param value Position value after the trade, at `priceWad`, in safe-asset units.
    /// @param exposure Risk-asset value after the trade, at `priceWad`, in safe-asset units.
    /// @param floor The position's floor.
    event Rebalanced(
        address indexed account,
        Action action,
        uint256 amountIn,
        uint256 amountOut,
        uint256 priceWad,
        uint256 value,
        uint256 exposure,
        uint256 floor
    );
    event RebalanceDeferred(address indexed account, DeferReason reason);

    /// @notice Emitted by a rebalance that finds the position already below its floor.
    event FloorBreached(address indexed account, uint256 value, uint256 floor);

    // --------------------------------------------------------------- errors

    error InvalidConfig();
    error PositionExists();
    error NoPosition();
    error InvalidFloor();
    error InvalidMultiplier();
    error AmountTooSmall();
    error InvalidShare();
    error SlippageExceeded(uint256 amountOut, uint256 minAmountOut);

    // ------------------------------------------------------ position owner

    /// @notice Open the caller's position with `amount` of the safe asset and set its risk profile.
    ///         The first rebalance is attempted in the same transaction.
    /// @param floorBps Share of deposits to protect, in basis points (9_000 = 90%).
    /// @param multiplierWad Exposure multiplier (4e18 = 4x).
    function open(uint256 amount, uint16 floorBps, uint64 multiplierWad) external;

    /// @notice Add `amount` of the safe asset to the caller's position. The floor rises by
    ///         `amount * floorBps`.
    function deposit(uint256 amount) external;

    /// @notice Withdraw `shareBps` of the caller's position as safe asset, selling the matching
    ///         share of the risk asset at the market. 10_000 closes the position.
    /// @param minSafeOut Smallest total payout the caller accepts.
    function withdraw(uint16 shareBps, uint256 minSafeOut) external returns (uint256 safeOut);

    /// @notice Withdraw `shareBps` of the caller's position as both assets, without trading.
    ///         Works even if the market is unusable.
    function withdrawInKind(uint16 shareBps) external returns (uint256 safeOut, uint256 riskOut);

    /// @notice Raise the caller's floor to `floorBps` of the position's current value, if that is
    ///         higher than the current floor. Locks in gains; never lowers the floor.
    function lockGains() external returns (uint256 floor);

    // ---------------------------------------------------------- permissionless

    /// @notice Rebalance `account`'s position if it is outside its band. Callable by anyone.
    /// @return executed True if a trade was made.
    function rebalance(address account) external returns (bool executed);

    /// @notice Rebalance several positions in one transaction. Positions that do not need a trade
    ///         are skipped; one skipped position never reverts the batch.
    /// @return executed Number of positions that traded.
    function rebalanceMany(address[] calldata accounts) external returns (uint256 executed);

    // ---------------------------------------------------------------- views

    function positionOf(address account) external view returns (Position memory);

    /// @notice Value `account`'s position at the TWAP and report the trade rebalance() would make.
    function statusOf(address account) external view returns (Status memory);

    /// @notice True if rebalance(account) would execute a trade right now: the position is outside
    ///         its band and the market would fill the trade inside the TWAP bound. A position whose
    ///         rebalance would only be deferred reports false, so keepers do not pay for no-ops.
    function needsRebalance(address account) external view returns (bool);

    /// @notice Number of accounts with an open position.
    function accountCount() external view returns (uint256);

    /// @notice Account at `index` in the open-position set (order is not stable across closes).
    function accountAt(uint256 index) external view returns (address);

    /// @notice Keeper helper: the accounts at indexes [start, start + count) for which
    ///         needsRebalance() is true.
    function accountsPending(uint256 start, uint256 count) external view returns (address[] memory);

    /// @notice Number of checkpoints kept per position; older ones are overwritten.
    function historyCapacity() external view returns (uint256);

    /// @notice The most recent checkpoints of `account`, oldest first: at most `maxCount`, and at
    ///         most historyCapacity(). Empty for an account without a position.
    function historyOf(address account, uint256 maxCount) external view returns (Checkpoint[] memory);

    /// @notice Sum of all positions' safe-asset balances.
    function totalSafe() external view returns (uint256);

    /// @notice Sum of all positions' risk-asset balances.
    function totalRisk() external view returns (uint256);

    // --------------------------------------------------------------- config

    function market() external view returns (ISpotMarket);
    function riskAsset() external view returns (address);
    function safeAsset() external view returns (address);
    function priceScale() external view returns (uint256);
    function twapWindow() external view returns (uint32);
    function rebalanceBandBps() external view returns (uint16);
    function maxDeviationBps() external view returns (uint16);
    function minFloorBps() external view returns (uint16);
    function maxFloorBps() external view returns (uint16);
    function minMultiplierWad() external view returns (uint64);
    function maxMultiplierWad() external view returns (uint64);
    function minDeposit() external view returns (uint128);
}
