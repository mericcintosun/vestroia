<p align="center">
  <img src="brand/banner.jpg" alt="Vestroia: three columns standing above a floor line" width="100%">
</p>

<h1 align="center">Vestroia</h1>

<p align="center">
  <b>Put a floor under your crypto.</b><br>
  A non-custodial principal-protection (CPPI) vault on Monad, with every position checked every block.
</p>

<p align="center">
  <a href="https://vestroia.vercel.app"><img alt="Live demo" src="https://img.shields.io/badge/live%20demo-vestroia.vercel.app-836EF9"></a>
  <a href="contracts/deployments/10143.json"><img alt="Monad testnet, chain 10143" src="https://img.shields.io/badge/Monad%20testnet-chain%2010143-6E54FF"></a>
  <a href="#tests"><img alt="Tests: 296 Solidity and 113 TypeScript" src="https://img.shields.io/badge/tests-296%20Solidity%20%2B%20113%20TypeScript-2DD4BF"></a>
  <img alt="Solidity 0.8.28 and Foundry" src="https://img.shields.io/badge/Solidity-0.8.28%20%C2%B7%20Foundry-363636">
  <img alt="TypeScript on Node 24" src="https://img.shields.io/badge/TypeScript-Node%2024-3178C6">
</p>

<p align="center">
  <a href="https://vestroia.vercel.app">Live app</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#what-was-measured">What was measured</a> ·
  <a href="#deployed-contracts">Contracts</a> ·
  <a href="#where-to-look">Where to look</a>
</p>

<p align="center">
  <a href="docs/assets/vestroia-demo.mp4"><b>▶ Watch the one-minute demo</b></a><br>
  <sub>Recorded on the deployed page during a replay on Monad testnet. Script and the measured run: <a href="docs/DEMO.md">docs/DEMO.md</a></sub>
</p>

Built in one day at Monad Blitz Antalya (2026-12-05). Deployed and verified on Monad testnet; the
tokens (tUSD and tMON) are valueless test tokens.

## What it is

You deposit dollars and choose how much of them you want to keep: a floor, for example 90 of 100.
The vault holds part of your deposit in a risky asset (MON) and the rest in a dollar token, and it
sells MON as the price falls and buys it back as the price rises. Your money stays in your own
position: the vault has no owner, no pause switch and no upgrade path, and anyone may trigger a
rebalance.

**The rule (CPPI):** keep `multiplier × (value − floor)` in the risk asset and the rest in the safe
asset.

**Worked example** (the arithmetic of the rule, not a measurement). Deposit 100, floor 90,
multiplier 4:

| Step | Cushion `value − floor` | Target in MON `4 × cushion` | In dollars |
| --- | --- | --- | --- |
| Open | 100 − 90 = 10 | 40 | 60 |
| MON falls 10%: the 40 is now 36, value 96 | 96 − 90 = 6 | 24, so the vault sells 12 | 72 |
| Cushion reaches 0 | 0 | 0, so the vault sells everything | the whole value |

The floor is a target, not a promise: it holds while the price falls less than a documented bound
between two rebalances (for 4x: 23.81% before costs, 13.88% at the highest trading cost the vault
accepts). A larger gap breaches it, and the contract reports that with a `FloorBreached` event. See
[Limits](#limits).

## Screenshots

<p align="center">
  <img src="docs/assets/demo-try.gif" alt="Dragging the price down in the Try it chart: holding falls, the vault position bends and stays above the floor line" width="800">
</p>

<p align="center">
  <img src="docs/assets/screenshot-hero.png" alt="The page's hero: Put a floor under your crypto" width="900">
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshot-try.png" alt="Try it: the vault's rule applied to a floor, a multiplier and a price fall the visitor chooses"></td>
    <td width="50%"><img src="docs/assets/screenshot-live.png" alt="Live: every open position on Monad testnet against its floor"></td>
  </tr>
  <tr>
    <td align="center"><b>Try it</b>: the rule applied to your own inputs</td>
    <td align="center"><b>Live</b>: every position on testnet, read once per second</td>
  </tr>
</table>

## Try it in a minute

<img src="web/src/assets/brand/taban-sit.png" alt="Taban, the Vestroia mascot" width="120" align="right">

Open **[vestroia.vercel.app](https://vestroia.vercel.app)**. No wallet is needed to look around.

1. **Try it.** Set a floor, a multiplier and a price fall, and watch how the vault would split and
   re-split the deposit. This is a calculation of the vault's rule, labelled as such on the page;
   the rebalance band and the limits it uses are read from the deployed contract.
2. **Live.** Every open position on Monad testnet, read once per second: its value against its
   floor, a history chart, and an events feed with a link to each transaction. During a replay the
   rows change as the keeper rebalances.
3. **Open a position** (needs a browser wallet on Monad testnet): deposit, withdraw, withdraw in
   kind, lock in gains. The page's faucet gives test tUSD.
4. **Details** (collapsed): the vault's and the pool's on-chain numbers and the backtest table.

## How it works

```mermaid
flowchart LR
  A["Deposit tUSD,<br/>pick floor and multiplier"] --> B["Split: m × cushion in tMON,<br/>the rest in tUSD"]
  B --> C["Price moves"]
  C --> D{"Outside the band?"}
  D -- "no" --> C
  D -- "yes" --> E["Keeper calls rebalance:<br/>sell on falls, buy on rises"]
  E --> C
  C --> F["Withdraw any time:<br/>in tUSD or in kind"]
```

For one position, with `P` the valuation price (a TWAP):

```
exposure  E  = riskBalance × P
value     V  = safeBalance + E
cushion   C  = max(V − floor, 0)
target    E* = min(multiplier × C, V)
```

- **When a rebalance is due.** When `|E − E*| ≥ 5% × E*` (the band is measured against the target,
  so a small cushion cannot carry outsized exposure), or when the cushion is gone and any exposure
  is left (sell everything). `rebalance` and `rebalanceMany` are permissionless; a keeper bot calls
  them for every position that is due.
- **TWAP guard.** Positions are valued at a 10-block time-weighted average price (about 3 s on
  Monad), which nothing inside the current block can move, so nobody can push the spot price and
  force a sale in the same transaction. Every executed trade must return at least its input valued
  at the TWAP less 2%. A trade too large for the pool inside that bound is filled in parts (down to
  1/64) over consecutive blocks.
- **Withdrawals never depend on those guards.** `withdraw` sells at the market with the caller's
  own minimum; `withdrawInKind` does not trade at all.
- **Isolation.** One position per account, balances tracked per position, no pooled shares: one
  position's loss cannot touch another's floor.

How large a fall the floor survives between two rebalances, with the deployed 5% band
([docs/architecture.md](docs/architecture.md#how-large-a-fall-the-floor-survives)):

| Multiplier | No cost | Cost 0.30% (the pool fee) | Cost 2% (the most the vault accepts) |
| --- | --- | --- | --- |
| 2x | 47.62% | 44.53% | 36.00% |
| 3x | 31.75% | 28.28% | 20.80% |
| 4x | 23.81% | 20.41% | 13.88% |
| 5x | 19.05% | 15.80% | 10.00% |
| 6x | 15.87% | 12.79% | 7.57% |

## What was measured

Testnet has no MON market of its own, so a replayer moves a test pool's price along recorded real
MON/USDT prices, and a backtest runs the same rule over a year of that data. Every number below
comes from a command in this repository; the command and the source file are named under each
table.

### Monad testnet: the crash of 2026-11-24, replayed

On 2026-11-24 MON fell 26.96% in eight hours (Bybit MONUSDT, one price per minute). The replayer
plays those eight hours 480 times faster, so they pass in about one minute on chain. Each position
starts at 100 tUSD with a floor of 90.

| Multiplier | End | Lowest value / floor | Per-block samples below the floor |
| --- | --- | --- | --- |
| 2x | 94.93 | 105.48% | 0 |
| 3x | 93.00 | 103.34% | 0 |
| 4x | 91.56 | 101.73% | 0 |
| Hold MON | 72.97 | | |

The keeper made 16 rebalances in 14 transactions and none failed; a rebalance was included 2.63
blocks after it became due on average (4 at most).
<sub>Source: `pnpm demo:testnet`, blocks 85496484 to 85496716; [docs/STATUS.md](docs/STATUS.md#monad-testnet).</sub>

### Keeper off, and the highest multiplier (6x)

The same replay with 2x, 4x and 6x positions, once with the keeper running and once without it.
These include the runs that ended under the floor.

| Multiplier | Keeper on: end | Lowest / floor | Below | Keeper off: end | Lowest / floor | Below |
| --- | --- | --- | --- | --- | --- | --- |
| 2x | 94.94 | 105.49% | 0 | 94.56 | 105.05% | 0 |
| 4x | 91.74 | 101.93% | 0 | 89.12 | 98.99% | 23 |
| 6x | 89.47 | 99.41% | 27 | 83.68 | 92.93% | 37 |

- **Without the keeper, 4x and 6x went under their floors.** The protection comes from applying
  the rule on time, not from the rule alone.
- **6x ended 0.59% under its floor with the keeper running.** In the compressed replay the last leg
  of the crash falls about 17% in 9 seconds. For about 8 seconds the pool's spot price stayed
  further below the TWAP than a sale may be, so the execution guard let no sale through. The 6x
  bound is 15.87% between two rebalances before any cost. The vault emitted `FloorBreached` and
  moved the position entirely to the safe asset. In the market the same fall took about an hour,
  more than ten thousand blocks.
- Of three keeper-on testnet runs with a 6x position, one ended above the floor (90.38, on an earlier instance of the
  contracts) and two below it (89.52 and 89.47). The default demo therefore uses 2x, 3x and 4x.

<sub>Source: `MULTIPLIERS="2 4 6" pnpm demo:testnet` and the same with `KEEPER=off`; blocks 85491124 to 85491357 and 85488465 to 85488698; [docs/STATUS.md](docs/STATUS.md#2x-4x-and-6x-keeper-on-and-off-and-the-highest-multiplier).</sub>

On a local chain (anvil, 0.3 s blocks) a rebalance is included one block after it becomes due, and
there the 6x position kept its floor by 0.27% (end 90.24); with the keeper off, 4x ended at 89.12
and 6x at 83.68. <sub>Source: `pnpm demo:local`, [docs/STATUS.md](docs/STATUS.md#local-chain-anvil-03-s-blocks).</sub>

### Backtest on real MON/USDT prices

Bybit spot MONUSDT: 541,020 one-minute candles (2025-11-24 to 2026-12-05) and 211,373 trade ticks
(2026-11-23 to 11-25). Start 100, floor 90, band 5%, pool fee 0.30% on every trade.

<p align="center">
  <img src="docs/assets/chart-final-vs-hold.svg" alt="Backtest: final value of 100 against holding MON, per window, at 2x and 4x" width="860">
</p>

Final value with the lowest value in brackets, checks every minute:

| Period | MON price | Hold | 2x | 3x | 4x | 5x |
| --- | --- | --- | --- | --- | --- | --- |
| Crash, 2026-11-12 to 11-26 | −33.61% | 66.19 | 93.88 (92.69) | 92.09 (91.24) | 90.88 (90.47) | 90.33 (90.17) |
| Eight hours of 2026-11-24 | −26.96% | 72.82 | 95.19 (95.18) | 93.67 (93.66) | 92.56 (92.55) | 91.74 (91.73) |
| Two days, 2026-11-23 to 11-25 | −24.44% | 75.33 | 95.40 (95.01) | 93.76 (93.38) | 92.47 (92.14) | 91.56 (91.32) |
| Sideways, 2026-01-30 to 02-13 | +1.13% | 100.82 | 99.10 (95.27) | 96.68 (93.26) | 94.43 (91.84) | 92.36 (90.85) |
| Rally, 2026-03-28 to 04-11 | +64.62% | 164.13 | 114.87 (99.42) | 123.77 (99.12) | 132.99 (98.67) | 141.31 (98.28) |
| Whole history, 2025-11-24 to 2026-12-05 | −68.61% | 31.30 | 90.16 (90.12) | 90.00 (90.00) | 90.00 (90.00) | 90.00 (90.00) |

**Protection has a price.** In the sideways period 4x ended at 94.43 while holding ended at 100.82;
in the rally 4x kept about half of the gain (132.99 against 164.13). Over the whole history every
cushion was used up and the positions sat at their floor.

<sub>Source: `analysis/results/summary.json` and `analysis/results/backtest.md` (`pnpm backtest`); [docs/BACKTEST.md](docs/BACKTEST.md).</sub>

### Why the check interval matters

<p align="center">
  <img src="docs/assets/chart-check-interval.svg" alt="Lowest value as a share of the floor by check interval and multiplier: hourly and daily checks went below the floor at high multipliers" width="860">
</p>

On the two days around the largest fall in the data, checked every hour 8x and 10x went below
their floor; checked every day, 5x did too. Checked every block (0.3 s) none did. The vault itself
allows multipliers up to 6x; 8x and 10x appear only to show where the rule stops holding.

<p align="center">
  <img src="docs/assets/chart-worst-fall.svg" alt="Worst fall of the MON price over a span: 1.64% in 0.3 s, 4.05% in 12 s, 18.19% in an hour, 27.36% in a day" width="860">
</p>

<sub>Source: `analysis/results/summary.json` (`runs` and `gapTable`); charts rendered by `node scripts/render-charts.mjs`.</sub>

## Architecture

```mermaid
flowchart LR
  subgraph chain["Monad testnet (chain 10143)"]
    V["VestroiaVault<br/>positions, rule, guards"]
    P["ConstantProductPool<br/>per-block TWAP"]
    T["tUSD and tMON<br/>test tokens"]
    V -- "trades, reads TWAP" --> P
    P --- T
  end
  K["Keeper"] -- "rebalanceMany" --> V
  R["Replayer"] -- "swaps along recorded prices" --> P
  O["Ops tools<br/>doctor, open, close, watch"] -- "reads, positions" --> V
  W["Web app"] -- "reads, wallet transactions" --> V
  A["analysis/<br/>MON/USDT data, backtest"] -- "scenario files" --> R
```

| Path | What it is |
| --- | --- |
| [`contracts/src/VestroiaVault.sol`](contracts/src/VestroiaVault.sol) | The vault: positions, rebalancing, withdrawals, per-position history |
| [`contracts/src/libraries/CppiMath.sol`](contracts/src/libraries/CppiMath.sol) | The rule, as pure arithmetic |
| [`contracts/src/market/ConstantProductPool.sol`](contracts/src/market/ConstantProductPool.sol) | x·y=k pool with a per-block TWAP (the testnet venue) |
| [`contracts/src/deploy/Bootstrap.sol`](contracts/src/deploy/Bootstrap.sol) | Deploys and wires a whole instance in one transaction |
| [`contracts/test/`](contracts/test) | Unit, fuzz, invariant, integration, limits, gas and attack suites |
| [`packages/core/`](packages/core) | Shared TypeScript: ABIs, chain and deployment loading, transaction sender, mirrors of the CPPI and pool math |
| [`services/keeper/`](services/keeper) | Calls `rebalanceMany` for positions that are due and executable |
| [`services/replayer/`](services/replayer) | Moves the pool price along a recorded scenario with real swaps |
| [`services/ops/`](services/ops) | `doctor`, `open`, `close`, `watch` (measures positions against their floors) |
| [`analysis/`](analysis) | Real MON/USDT data, the backtest, the scenario files the replayer plays |
| [`web/`](web) | Next.js app: try the rule, watch every position live, open and manage a position |
| [`scripts/`](scripts) | `demo-local.sh`, `demo-testnet.sh`, `verify-testnet.sh`, `render-charts.mjs` |
| [`docs/`](docs) | Specification, status, backtest, keys, talk |

## Built for Monad

- **Every block, every position.** The keeper follows new blocks and checks every position each
  block; block time on testnet measured 301 ms over 2,000 blocks. The backtest above shows why
  that matters: the worst fall in one 0.3 s block was 1.64%, in one hour 18.19%.
- **Monad charges the gas limit, not the gas used,** and a receipt's `gasUsed` equals the limit, so
  gas is measured with `eth_estimateGas`. Limits are the RPC's estimate plus 10%. Because an
  estimate describes one state and a transaction that runs out of gas still pays its whole limit,
  `rebalanceMany` and the replayer's swap are never sent below floors measured on testnet
  (150,000 plus 90,000 per account; 155,000 per swap). Before those floors, 1 of 17 keeper
  transactions and 3 of 54 swaps in one run ran out of gas; after them, 32 keeper transactions and
  121 swaps had no failure.
- **`eth_sendRawTransactionSync`** answers with the receipt (about 190 ms measured), so nothing
  polls for receipts.
- **Public RPC rate limits, measured.** `testnet-rpc.monad.xyz` and `rpc-testnet.monadinfra.com`
  allow 20 requests per second and count one caller's requests together; Ankr's limit is separate.
  The keeper, whose delay decides whether a floor holds, has the first limit to itself; the
  replayer, the watcher and the web app use Ankr. Reads are aggregated through Multicall3
  (`node scripts/probe-rpc-limits.mjs`, read only).
- **viem caches the block number for four seconds by default,** which is thirteen Monad blocks;
  every client is created with that cache off.
- **Cost.** At the testnet's 102 gwei, rebalancing one position in a batch of 50 costs about
  0.0085 MON. One full replay cost the operator 0.95 MON (60 price updates) and the keeper 0.39 MON
  (14 transactions).

<sub>Sources: [docs/STATUS.md](docs/STATUS.md#what-was-measured-about-monad), [docs/architecture.md](docs/architecture.md#monad-specifics-the-services-are-built-around).</sub>

## Run it yourself

Prerequisites: Node.js 24, pnpm 10, Foundry. Node runs the TypeScript sources directly; there is
no build step.

```bash
pnpm install
pnpm deps:contracts          # forge-std and OpenZeppelin into contracts/lib, once
pnpm check                   # forge fmt --check, forge lint, typecheck, every test
pnpm demo:local              # whole system on anvil: deploy, open, replay the crash, report
KEEPER=off pnpm demo:local   # the same market with the keeper off
pnpm backtest                # regenerates analysis/results from the committed data
node scripts/render-charts.mjs   # redraws the charts in docs/assets from those results
pnpm dev:web                 # the web app on localhost:3000, reading the testnet deployment
```

For Monad testnet, copy `.env.example` to `.env` and fill in single-use testnet keys, then:

```bash
pnpm doctor                  # checks RPC, deployment, roles and balances
pnpm demo:testnet            # the same replay on Monad testnet (spends test MON)
```

## Deployed contracts

Monad testnet, chain 10143, deployed at block 85487811 in one transaction through `Bootstrap`. All
five contracts are verified on MonadVision and Monadscan. The source of truth is
[`contracts/deployments/10143.json`](contracts/deployments/10143.json).

| Contract | Address |
| --- | --- |
| Vault (`VestroiaVault`) | [`0x15A66366eC4A72B091af0cfeA04e35774307fDB1`](https://testnet.monadvision.com/address/0x15A66366eC4A72B091af0cfeA04e35774307fDB1) |
| Pool (`ConstantProductPool`) | [`0x6729a2F9AfcDED9b70c1dEd100f5DF038184DF9d`](https://testnet.monadvision.com/address/0x6729a2F9AfcDED9b70c1dEd100f5DF038184DF9d) |
| tUSD (safe asset) | [`0xbc458E5F8eC517356F6Caa0B08f55ce9f114Ce82`](https://testnet.monadvision.com/address/0xbc458E5F8eC517356F6Caa0B08f55ce9f114Ce82) |
| tMON (risk asset) | [`0xf7C65587709f08C27E5bFE11BF3B7e881cF94bc5`](https://testnet.monadvision.com/address/0xf7C65587709f08C27E5bFE11BF3B7e881cF94bc5) |
| `Bootstrap` | [`0x890c998a05B512900ffC9F984cd41C4F6bff1851`](https://testnet.monadvision.com/address/0x890c998a05B512900ffC9F984cd41C4F6bff1851) |

Parameters of this instance (immutable): floor 50% to 99%, multiplier 1x to 6x, band 5% of the
target exposure, TWAP window 10 blocks, maximum deviation 2%, pool fee 0.30%. Which accounts hold
which role: [docs/WALLET.md](docs/WALLET.md).

## Limits

- **The floor is a target.** It holds while the price falls less than the documented bound between
  two rebalances; a larger gap breaches it, and the contract reports that with `FloorBreached`.
- **Protection has a cost.** In a sideways, volatile market the cushion shrinks, and each trade pays
  the pool fee. Once the cushion is gone the position sits in the safe asset.
- **A fast fall outruns the execution guard.** No sale executes while the spot price is more than
  2% below the TWAP. The recorded market never fell that fast in real time (1.64% in its worst
  block); the 480x replay does, and a 6x position ended 0.6% under its floor in two of three
  testnet runs.
- **Depth.** A trade larger than the pool can take inside the 2% bound is filled over several
  blocks, and the position holds more risk than its target meanwhile.
- **Testnet market.** The tokens are valueless test tokens, and the pool's price is set by an
  operator replaying recorded prices; there is no integration with a live venue yet (the vault
  trades with anything that implements `ISpotMarket`).
- **No independent security audit.**
- **No incentive for third-party keepers:** the keeper pays its own gas.
- **Wallet testing.** No test drives the web app with a real browser wallet; the wallet flows are
  exercised on testnet with a scripted provider (`web/scripts/e2e-wallet.mjs`), run by hand.

All limits and their reasons: [docs/architecture.md](docs/architecture.md#known-limits) and
[docs/STATUS.md](docs/STATUS.md#not-done).

## Tests

`pnpm check` runs all of them.

| Suite | Tests | What it covers |
| --- | --- | --- |
| `contracts/test/unit` | 171 | Every function of the vault, the pool, the token, the math library and Bootstrap |
| `contracts/test/fuzz` | 23 | The rule and the vault over random inputs; the floor bound and its tightness |
| `contracts/test/invariant` | 22 | Accounting, isolation between positions and the floor, over random call sequences |
| `contracts/test/integration` | 23 | Vault and pool together, the crash replayed in Solidity, partial fills |
| `contracts/test/limits` | 9 | Where the floor stops holding, measured |
| `contracts/test/gas` | 9 | Gas of every entry point |
| `contracts/test/attack` | 39 | Sandwich, TWAP manipulation, re-entry, griefing, with measured outcomes |
| TypeScript | 113 | Math mirrors against the contracts' vectors, transaction sender, keeper, replayer, ops tools, backtest, web |

Contracts: 296 tests in 28 suites. `FOUNDRY_PROFILE=deep forge test` runs the fuzz suites with
10,000 runs and the invariant suites with 256 runs of depth 128. The review findings of the day and
what was done about each are listed in [docs/STATUS.md](docs/STATUS.md#review-findings-and-what-was-done-about-them).

## Where to look

| Question | Where |
| --- | --- |
| Where is the rule? | [`contracts/src/libraries/CppiMath.sol`](contracts/src/libraries/CppiMath.sol), used by [`VestroiaVault.sol`](contracts/src/VestroiaVault.sol) |
| What is the specification? | [docs/architecture.md](docs/architecture.md) |
| How was the floor bound derived and checked? | [docs/architecture.md](docs/architecture.md#how-large-a-fall-the-floor-survives), `contracts/test/fuzz/CppiBounds.sol`, [`contracts/test/limits/`](contracts/test/limits) |
| How was the floor checked on chain? | `pnpm demo:testnet` (the watcher samples every position once per block); results in [docs/STATUS.md](docs/STATUS.md) |
| How is price manipulation handled? | TWAP and execution guard in `VestroiaVault.sol` and `ConstantProductPool.sol`; [`contracts/test/attack/`](contracts/test/attack) |
| How do I reproduce the backtest? | `pnpm backtest`, which rewrites [`analysis/results/`](analysis/results); method in [docs/BACKTEST.md](docs/BACKTEST.md) |
| How were the charts made? | `node scripts/render-charts.mjs` reads `analysis/results/summary.json` |
| Where does the replayed price come from? | `analysis/scenarios/unlock-crash-8h.json`, played by [`services/replayer/`](services/replayer) |
| Who calls `rebalance`? | [`services/keeper/`](services/keeper); anyone may call it |
| Does the page show what is on chain? | `pnpm --filter @vestroia/web check:reads` compares the page's reads with the chain |
| Which keys exist and what can they do? | [docs/WALLET.md](docs/WALLET.md) |
| What is not done? | [docs/STATUS.md](docs/STATUS.md#not-done) |

## Docs

| Document | What it covers |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | Specification: mechanism, floor bound, guards, contracts, services, known limits |
| [docs/STATUS.md](docs/STATUS.md) | What works, what was measured on testnet and locally, gas, tests, review findings |
| [docs/BACKTEST.md](docs/BACKTEST.md) | Backtest data, method and results |
| [analysis/results/backtest.md](analysis/results/backtest.md) | The full backtest report, every run |
| [docs/WALLET.md](docs/WALLET.md) | Accounts, roles and how keys are handled |
| [docs/PITCH.md](docs/PITCH.md) | The three-minute talk and Q&A preparation (English) |
| [docs/PITCH.tr.md](docs/PITCH.tr.md) | The same talk in Turkish |
| [docs/DEMO.md](docs/DEMO.md) | The demo video's script and the run it shows |
