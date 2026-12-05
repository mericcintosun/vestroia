# Vestroia architecture

Vestroia is a non-custodial principal-protection vault on Monad. A user deposits a dollar token and
picks a floor (for example 90% of the deposit) and a multiplier. The contract keeps the position's
exposure to the risk asset at `multiplier * (value - floor)`, selling as the price falls and buying
back as it rises (constant proportion portfolio insurance, CPPI). Positions are checked every block;
a trade happens only when a position has drifted outside its band.

This document is the specification of the mechanism, the interfaces and the repository layout. The
Solidity interfaces in `contracts/src/interfaces/` are normative: implementations and off-chain code
must match them exactly. What was measured, and where, is in `docs/STATUS.md`.

## Repository layout

```
contracts/                Foundry project
  src/
    VestroiaVault.sol       the vault: positions, rebalancing, withdrawals, history
    libraries/CppiMath.sol  the rule, as pure arithmetic
    market/ConstantProductPool.sol   x*y=k pool with a per-block TWAP (the testnet venue)
    tokens/TestToken.sol    mintable test ERC-20 with a rate-limited faucet
    deploy/Bootstrap.sol    one-transaction deployment and wiring of a whole instance
    interfaces/             ISpotMarket, IVestroiaVault, IConstantProductPool, ITestToken
  test/                   unit/, fuzz/, invariant/, integration/, limits/, gas/, attack/, utils/
  script/Deploy.s.sol     deploys through Bootstrap and writes deployments/<chainId>.json
  deployments/            10143.json is the Monad testnet instance
packages/core/            shared TypeScript: chains, ABIs, deployment loading, env, logger,
                          transaction sender, exact mirrors of the CPPI and pool math
services/keeper/          calls rebalanceMany for positions that are due and executable
services/replayer/        moves the pool price along a recorded scenario with real swaps
services/ops/             doctor, open, close, watch (measures positions against their floors)
analysis/                 real MON/USDT data, the backtest, scenario files for the replayer
scripts/                  demo-local.sh, demo-testnet.sh, verify-testnet.sh
web/                      the web app
docs/                     this file, STATUS.md, BACKTEST.md, WALLET.md, PITCH.md
```

## Mechanism

For one position, with `P` the valuation price (a TWAP, see below):

```
exposure  E  = riskBalance * P
value     V  = safeBalance + E
cushion   C  = max(V - floor, 0)
target    E* = min(multiplier * C, V)
```

A rebalance is due when `E* == 0 and E > 0` (the cushion is gone: sell everything) or when the
exposure is at least one band away from its target, measured against the target:

```
|E - E*| * 10_000 >= rebalanceBandBps * E*
```

- If `E > E*`, the vault sells risk asset worth `E - E*` (all of it when `E* == 0`).
- If `E < E*`, it spends `min(E* - E, safeBalance)` of the safe asset on the risk asset.

The band is relative to the target on purpose. It keeps `E < (1 + band) * multiplier * C` for every
position that is inside its band, however small its cushion has become; a band measured against the
position's value would let the exposure exceed what a nearly exhausted cushion can bear.

**Filling a trade.** The vault quotes the market for the whole planned amount. If the output is at
least the input valued at the TWAP, less `maxDeviationBps`, the whole amount is traded. If not, the
vault tries half of it, then a quarter, down to 1/64, and trades the largest part that meets the
same bound. A position that is still outside its band afterwards stays due, so a trade that is too
large for the market's depth is worked off over consecutive blocks instead of waiting for depth
that may never come. When no part fits (the spot price itself is further from the TWAP than the
bound allows, or the TWAP is zero), nothing is traded and `RebalanceDeferred` is emitted.

**The floor** is `floorBps * deposits`. It changes only on:

- `deposit`: up by `floorBps * amount`;
- `withdraw` and `withdrawInKind`: down pro rata with the share withdrawn;
- `lockGains`: up to `floorBps` of the position's current value, less what the trade it triggers
  costs. The trade is planned against the candidate floor; the floor is then settled at the highest
  level at which the position, as it stands after that trade, is not over-exposed. It never goes
  down, and after the call the value is at or above the floor.

### How large a fall the floor survives

After a rebalance `E = multiplier * C`. A fall of `r` in the price before the next rebalance costs
`E * r`; the cushion absorbs it while `r` stays below a bound that depends on the multiplier `m`,
the band `b`, and the cost `f` of each sale (pool fee plus price impact; the vault accepts at most
`maxDeviationBps`).

Without trading costs the bound is `1 / ((1 + b) * m)`. Costs lower it, and along a path of several
falls they lower it further than for a single fall, because each sale is sized from the cushion
before its own cost and so leaves the position slightly more leveraged than the target. The bound
that holds along any path (derivation and tightness tests: `contracts/test/fuzz/CppiBounds.sol` and
`VestroiaVault.fuzz.t.sol`):

```
u = 1 + f*m          w = 1 + f*(m - 1)
Q = max( m*(1 + b),  m*(1 - f)/(1 - f*m),  m*(w + sqrt(f*(m - 1)*(1 - f))) / (u*w - f*m) )
r_max = (u*Q - f*Q^2 - m) / (Q * (w*Q - m))
```

With the deployed band of 5%:

| Multiplier | No cost | Cost 0.30% (the pool fee) | Cost 2% (the most the vault accepts) |
| --- | --- | --- | --- |
| 2x | 47.62% | 44.53% | 36.00% |
| 3x | 31.75% | 28.28% | 20.80% |
| 4x | 23.81% | 20.41% | 13.88% |
| 5x | 19.05% | 15.80% | 10.00% |
| 6x | 15.87% | 12.79% | 7.57% |

The span that matters is the time the vault needs to see a fall and act on it: the TWAP window
(10 blocks) plus the keeper's latency (measured at 2.5 blocks on average on testnet), about
4 seconds. In
the recorded MON/USDT trades of 23 to 25 November 2026, which include the largest one-day fall in
the data, the worst fall over 1 second was 2.28% and over 12 seconds 4.05%
(`analysis/results/backtest.md`, gap table). Over one hour it was 18.19% and over one day 27.36%:
the rule needs frequent, cheap checks, which is what a 0.3 second block time provides.

### Price and execution guards

- **Valuation uses a TWAP, never the spot price.** `market.twapPrice(twapWindow)` averages the
  start-of-block price over the last `twapWindow` blocks. Nothing done inside the current block
  can move it, so nobody can push the spot price and force a sale in the same block.
- **Execution is bounded against the TWAP.** Every part of a trade that is executed returns at
  least its input valued at the TWAP, less `maxDeviationBps`. That bound has to cover the pool fee,
  the price impact and the gap between spot and TWAP during a fast move.
- **Withdrawals never depend on those guards.** `withdraw` sells at the market with only the
  caller's own `minSafeOut` as protection; `withdrawInKind` does not trade at all and works even if
  the market is unusable.

### Accounting

One position per account. Balances are tracked per position and never pooled, so one position's
loss cannot touch another's floor, and there are no shares to price. `totalSafe` and `totalRisk`
mirror the sums of the position balances and never exceed the vault's token balances.

The vault has no owner, no pause and no upgrade path. Its configuration is immutable: a parameter
change means a new deployment.

### History

Each position has a ring of 512 checkpoints, one storage slot each: timestamp, block number,
valuation price, value, and the share of the value held in the risk asset. A checkpoint is written
when a position is opened, added to, has its gains locked, and after every executed rebalance.
`historyOf(account, maxCount)` returns the most recent ones, oldest first, so a chart needs neither
an indexer nor a log scan. Nothing in the vault reads the ring back.

## Contracts

### ConstantProductPool (ISpotMarket)

- Reserves `x` (risk) and `y` (safe) are tracked internally (donations are ignored); the fee
  `feeBps` is taken on the input; output `y * dx * (1 - fee) / (x + dx * (1 - fee))`.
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
whether they traded instead of reverting on positions that are inside their band, so one position
never undoes a batch. `needsRebalance` and `accountsPending` are true only for a position that is
due and of which the market would fill at least a part now, so a keeper does not pay for no-ops.
Every state-changing entry point is guarded against re-entry.

### Bootstrap

A contract whose constructor deploys both test tokens, the pool and the vault, seeds the pool at a
starting price, names the operator as the tokens' minter and hands token ownership to the admin.
One transaction makes the instance exist completely or not at all. Afterwards Bootstrap holds no
role and no funds, and the seed liquidity's shares sit at an address nobody controls, so the market
cannot be withdrawn.

## Off-chain services

- **Keeper.** Follows new blocks (WebSocket subscription where the endpoint has one), reads
  `accountsPending`, and sends one `rebalanceMany` transaction when anything is due. Records, per
  rebalance, the block it became due, the block it was included in, and the fee.
- **Replayer.** Reads a scenario file (timestamped prices from real market data) and, at each tick,
  computes the exact swap that moves the pool's spot price to the next price, then sends it. It
  plays the role arbitrageurs play in a live market: the data is real, the market is a test market.
- **Ops tools.** `doctor` checks the environment, `open` and `close` manage a position from a key
  in `.env`, `watch` samples every position once per block and reports the lowest value each one
  reached against its floor, at the TWAP and at spot.

All are plain Node.js 24 processes (TypeScript, viem) configured by environment variables and
`contracts/deployments/<chainId>.json`.

### Monad specifics the services are built around

- **The gas limit is what is charged**, not the gas used, and cold storage and account access cost
  more than on Ethereum. Limits are the RPC's own estimate plus 10%; gas is measured with
  `eth_estimateGas`, because a receipt's `gasUsed` equals the limit.
- **An estimate describes one state, and the state moves.** Whether a position trades, and whether
  a swap is the first of its block (and so writes a TWAP observation), is decided at inclusion. An
  estimate taken a block earlier can be for a cheaper path, and a transaction that runs out of gas
  pays its whole limit and changes nothing. `rebalanceMany` and the replayer's swap are therefore
  never sent below a floor measured on testnet (`KEEPER_MIN_GAS_BASE` 150,000 plus
  `KEEPER_MIN_GAS_PER_ACCOUNT` 90,000 per account; `REPLAY_MIN_SWAP_GAS` 155,000).
- **Transactions are sent with `eth_sendRawTransactionSync`**, which answers with the receipt, so
  nothing polls for receipts. A lost answer is handled by re-submitting the same signed bytes.
- **Public RPC endpoints are rate-limited per caller, and there are fewer limits than endpoints.**
  `testnet-rpc.monad.xyz` and `rpc-testnet.monadinfra.com` allow 20 requests per second and count
  one caller's requests together: a burst on either makes the other answer 429, and both keep
  refusing while the caller keeps asking. Ankr's endpoint has its own limit (300 requests per 10
  seconds). The keeper, whose delay decides whether a floor holds, therefore has the first limit
  to itself; the replayer, the watcher and the web app share Ankr's. Reads are aggregated through
  Multicall3, and fee data and the position count are cached for a few seconds.
- **viem caches the block number for four seconds by default**, which is thirteen Monad blocks.
  Every client is created with that cache off.

## Data and backtest

`analysis/` holds MON/USDT candles and trade ticks downloaded from a public exchange API, stored
with their source and time range, and simulates the same rule at several check intervals with the
pool fee included. It also writes the scenario files the replayer plays. See `docs/BACKTEST.md`.

## Parameters of the testnet instance

| Parameter | Value | Note |
| --- | --- | --- |
| floor | 50% to 99%, chosen per position | |
| multiplier | 1x to 6x, chosen per position | |
| rebalance band | 5% of the target exposure | wider band: fewer trades, less fee drag |
| TWAP window | 10 blocks | about 3 s on Monad |
| max deviation | 2% | fee + impact + spot/TWAP gap |
| minimum deposit | 1 tUSD | |
| pool fee | 0.30% | |
| pool seed | 1,000,000 tUSD and the matching tMON | shares locked |
| safe asset | tUSD, 6 decimals | faucet: 1,000 per address per hour |
| risk asset | tMON, 18 decimals | no faucet |

## Trust assumptions

- The vault trusts nobody: no owner, no privileged caller, immutable configuration.
- The vault does trust its market for prices. On testnet the market is this repository's pool and
  the test tokens are mintable by the operator, who therefore sets the price; that is the
  operator's job (replaying recorded prices on a network that has no MON market). A deployment
  with real assets needs a market whose price nobody can set, and the TWAP only resists
  manipulation that is expensive to sustain.
- The keeper is not trusted: anyone can call `rebalance`, a keeper cannot move funds, and the worst
  a missing keeper does is leave positions un-rebalanced (measured: `docs/STATUS.md`).

## Known limits

- **The floor is a target.** It holds while the price falls less than the bound above between two
  rebalances; a larger gap breaches it, and the contract reports that with `FloorBreached`.
- **Protection has a cost.** In a sideways, volatile market the cushion shrinks (the rule buys
  after rises and sells after falls) and each trade pays the pool fee. Once the cushion is gone
  the position sits in the safe asset until its owner withdraws or deposits again.
- **Depth.** A trade larger than the market can take inside the 2% bound is filled in parts over
  several blocks. During that time the position holds more risk than its target, and its own sales
  move a shallow market against it.
- **Sustained manipulation.** A TWAP resists single-block manipulation, not a price held away from
  the market for the whole window. Each executed part of a trade can lose at most the 2% bound to
  a sandwich; for the attacker this pays only when the trade is larger than about the pool fee
  times the reserve (`contracts/test/attack/`).
- **Withdrawals** are protected only by the caller's `minSafeOut`. A caller who passes 0 accepts
  any price; the web app always sets it.
- **A fast fall outruns the execution guard.** A sale cannot execute while the pool's spot price
  is more than `maxDeviationBps` below the TWAP, and the TWAP needs up to its window to follow a
  move. A fall that continues at more than about a third of a percent per block (1% per second)
  keeps the spot price ahead of the TWAP, so the position is not de-risked until the fall slows,
  and what it loses in that stretch counts against the bound above. The recorded market never fell
  that fast in real time (1.64% in its worst block, 4.05% in its worst 12 seconds). The 480x
  replay does: its last leg falls 17% in 9 seconds with no block in which a sale could execute.
  Positions at 2x, 3x and 4x kept their floors through it; a 6x position, whose bound is 15.87%,
  ended 0.6% under its floor in two of three testnet runs (`docs/STATUS.md`).
- **An idle pool's TWAP lags** a price that has just moved, by up to the window.
- **One rebalance can leave a position slightly outside its band** when the fee of the trade is a
  large share of a small cushion; the next block's check corrects it.
- Fee-on-transfer and rebasing tokens are not supported.

## Conventions

- Everything on disk is English, including the README, the web app and the `doctor` output; the
  one exception is `docs/PITCH.tr.md`, the Turkish version of the talk. Solidity `0.8.28`, EVM
  `cancun`, custom errors, NatSpec on every external function, OpenZeppelin for standard pieces,
  checks-effects-interactions and a reentrancy guard on every state-changing external function.
- Tests: `test/unit` (one behaviour per test, named `test_<Function>_<Behaviour>`), `test/fuzz`,
  `test/invariant`, `test/integration`, `test/limits` (where the floor stops holding, measured),
  `test/gas`, `test/attack`. A test's expectation is never loosened to make it pass.
- TypeScript runs on Node.js 24 with native type stripping (erasable syntax only, explicit `.ts`
  import extensions, `import type` for types). Amounts are `bigint`; no floating point in anything
  that produces a transaction.
- Never fabricate a measurement. A number in the README comes from a command in this repository.
