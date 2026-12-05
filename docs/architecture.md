# Vestroia architecture

Vestroia is a non-custodial principal-protection vault on Monad. A user deposits a dollar token and
picks a floor (for example 90% of the deposit). The contract keeps the position's exposure to the
risk asset at `multiplier * (value - floor)`, selling as the price falls and buying back as it
rises. Monitoring happens every block; trades happen only when a position drifts outside its band.

This document is the source of truth for the mechanism, the interfaces and the repository layout.
The Solidity interfaces in `contracts/src/interfaces/` are normative: implementations and off-chain
code must match them exactly.

## Repository layout

```
contracts/                Foundry project
  src/
    VestroiaVault.sol       the vault: positions, rebalancing, withdrawals
    Bootstrap.sol           one-transaction deployment and wiring of a full test system
    interfaces/             ISpotMarket, IVestroiaVault, IConstantProductPool, ITestToken
    libraries/CppiMath.sol  pure CPPI arithmetic
    market/ConstantProductPool.sol   x*y=k pool with a per-block TWAP (the testnet venue)
    tokens/TestToken.sol    mintable test ERC-20 with a capped faucet
  test/                   unit/, fuzz/, invariant/, integration/, utils/
  script/                 Deploy.s.sol
  deployments/            <chainId>.json written by the deploy script
packages/core/            shared TypeScript: chain config, ABIs, addresses, exact pool/CPPI math, tx sender
services/keeper/          watches every block and calls rebalanceMany when positions are due
services/replayer/        replays a historical price path into the pool with real swaps
analysis/                 market data, backtest, scenario files for the replayer
scripts/                  local orchestration (anvil + deploy + services + end-to-end run)
web/                      frontend (added later)
docs/                     this file and other project docs
```

## Mechanism

For one position, with `P` the valuation price (a TWAP, see below):

```
exposure  E  = riskBalance * P
value     V  = safeBalance + E
cushion   C  = max(V - floor, 0)
target    E* = min(multiplier * C, V)
```

A rebalance is due when `E* == 0 and E > 0` (cushion gone: sell everything) or when
`|E - E*| >= rebalanceBand * V`.

- If `E > E*`, sell risk asset worth `E - E*` (all of it when `E* == 0`).
- If `E < E*`, spend `min(E* - E, safeBalance)` of the safe asset on the risk asset.

The floor is `floorBps * deposits` and only changes on deposit (up), withdrawal (down, pro rata) and
`lockGains()` (up to `floorBps * V`, never down).

Why the floor holds: after a rebalance `E = multiplier * C`, so a price drop of `r` before the next
rebalance costs `multiplier * C * r`. The cushion survives as long as `r < 1 / multiplier`. With a
4x multiplier the price must fall more than 25% between two rebalances to breach the floor.

### Price and execution guards

- **Valuation uses a TWAP, never the spot price.** `market.twapPrice(twapWindow)` averages the
  start-of-block price over the last `twapWindow` blocks. A trade inside the current block cannot
  move it, so nobody can push the spot price and trigger a forced sale in the same block.
- **Execution is bounded against the TWAP.** Before swapping, the vault quotes the market. If the
  output is below `amountIn at TWAP * (1 - maxDeviationBps)`, the rebalance is deferred
  (`RebalanceDeferred`) and retried in a later block. `maxDeviationBps` must cover the pool fee,
  price impact and the spot/TWAP gap during a fast move.
- **Withdrawals never depend on those guards.** `withdraw` sells at the market with the caller's
  own `minSafeOut`; `withdrawInKind` does not trade at all.

### Accounting

One position per account; balances are tracked per position and never pooled, so one position's
loss cannot touch another's floor. `totalSafe` and `totalRisk` mirror the sums of the position
balances and must never exceed the vault's token balances.

The vault has no owner, no pause and no upgrade path. Its configuration is immutable.

## Contracts

### ConstantProductPool (ISpotMarket)

- Reserves `x` (risk) and `y` (safe) tracked internally (donations are ignored), fee `feeBps` on
  the input, output `y * dx * (1 - fee) / (x + dx * (1 - fee))`.
- Liquidity shares are the pool's own ERC-20. The first provider sets the price; a minimum amount
  of shares is locked forever to block share-inflation attacks.
- `spotPrice() = y * priceScale / x`, where `priceScale = 10 ** (18 + riskDecimals - safeDecimals)`.
- **Accumulator.** Before any reserve change, if the block is new, the pool adds
  `spotPrice * (block.number - lastObservedBlock)` to `priceCumulative` and stores one
  `Observation {blockNumber, priceCumulative}` in a ring buffer (at most one per block).
- `twapPrice(w)`: accrue the accumulator to the current block without writing, find the newest
  observation with `blockNumber <= block.number - w` (the oldest one if none qualifies), and return
  `(cumulativeNow - observation.priceCumulative) / (block.number - observation.blockNumber)`;
  return the spot price when no block has elapsed. `maxTwapWindow()` is the ring capacity minus one.

### TestToken

OpenZeppelin ERC-20 with permit, configurable decimals, an owner who names minters, and a public
`faucet()` that mints a fixed amount per address per cooldown (amount 0 disables it).

### VestroiaVault

See `IVestroiaVault`. `open`, `deposit` and `lockGains` attempt a rebalance in the same
transaction. `rebalance(account)` and `rebalanceMany(accounts)` are permissionless and return
whether they traded instead of reverting on positions that are inside their band.

### Bootstrap

A contract whose constructor deploys both test tokens, the pool and the vault, seeds the pool at an
initial price, names the scenario operator as a token minter and hands token ownership to an admin.
One transaction deploys the whole test system, from an EOA or through a Safe.

## Off-chain services

- **Keeper.** On every new block: one `accountsPending` call, then one `rebalanceMany` transaction
  if anything is due. Gas limits are estimated per call and kept tight, because Monad charges the
  gas limit, not the gas used. Records, per rebalance, the trigger block, inclusion block, gas
  limit, gas used and fee.
- **Replayer.** Reads a scenario file (timestamped prices) and, at each tick, computes the exact
  swap that moves the pool's spot price to the next price, then sends it. It plays the role of
  arbitrageurs in a live market. The data is real; the market is a test market.

Both services are plain Node.js (TypeScript, viem) processes configured by environment variables
and `contracts/deployments/<chainId>.json`.

## Data and backtest

`analysis/` downloads historical MON/USD candles from public exchange APIs, stores them with their
source and time range, and simulates the same rebalance rule at several check intervals with the
pool fee included. It also writes the scenario files the replayer plays.

## Default parameters

| Parameter | Default | Note |
| --- | --- | --- |
| floor | 90% | per position, 50% to 99% allowed |
| multiplier | 3x to 4x | per position, 1x to 6x allowed |
| rebalance band | 1.5% of position value | wider band = fewer trades, less fee drag |
| TWAP window | 10 blocks | about 3 s on Monad |
| max deviation | 2% | fee + impact + spot/TWAP gap |
| pool fee | 0.30% | |
| safe asset | tUSD, 6 decimals | faucet enabled |
| risk asset | tMON, 18 decimals | faucet disabled |

## Known limits

- The floor is a target, not a guarantee: a price gap larger than `1 / multiplier` between two
  rebalances breaches it. The contract reports this with `FloorBreached`.
- Protection has a cost. In a sideways, volatile market the cushion shrinks (the strategy buys
  after rises and sells after falls) and each trade pays the pool fee.
- Once the cushion is gone the position sits fully in the safe asset until the owner withdraws or
  deposits again.
- A TWAP resists single-block manipulation, not a price held for many blocks.
- Fee-on-transfer and rebasing tokens are not supported.

## Conventions

- Everything on disk is English. Solidity `0.8.28`, EVM `cancun`, custom errors, NatSpec on every
  external function, OpenZeppelin for standard pieces, checks-effects-interactions and a
  reentrancy guard on every state-changing external function.
- Tests: `test/unit` (one behaviour per test, named `test_<Function>_<Behaviour>`), `test/fuzz`,
  `test/invariant`, `test/integration`. `forge fmt` and `forge build` must pass with no warnings.
- TypeScript runs on Node.js 24 with native type stripping (erasable syntax only, explicit `.ts`
  import extensions, `import type` for types). Amounts are `bigint`; no floating point in anything
  that produces a transaction.
- Never fabricate a measurement. A number in the README comes from a command in this repository.
