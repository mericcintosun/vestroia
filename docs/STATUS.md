# Status

What works, what was measured and how, and what is not done. Written on 2026-12-05, the day the
project was built. Every number below comes from a command in this repository; the command is
named next to it.

## What works

| Part | State |
| --- | --- |
| Contracts | Deployed on Monad testnet (chain 10143) in one transaction through `Bootstrap`; all five verified on MonadVision and Monadscan. Addresses: `contracts/deployments/10143.json`. |
| Keeper | Follows blocks over WebSocket, sends `rebalanceMany` for positions that are due and executable. |
| Replayer | Moves the pool price along a recorded scenario with exact swaps. |
| Ops tools | `doctor`, `open`, `close`, `watch`. |
| End-to-end scripts | `pnpm demo:local` (anvil at 0.3 s blocks) and `pnpm demo:testnet`. |
| Backtest | `pnpm backtest` regenerates `analysis/results` from the committed data. |
| Web app | `pnpm dev:web`: one page, in English. "How it works" (three steps), "Try it" (a chart the visitor drives with a floor, a multiplier and a price fall: a calculation of the rule, labelled as such), "Live" (every position, event feed, history chart), "Open a position" (open and manage a position from a browser wallet), and a collapsed "Details" section with the vault's and the pool's numbers and the backtest table. Deployed at https://vestroia.vercel.app; the deployed page was recorded through a whole testnet replay (blocks 85517006 to 85517235, keeper on: 16 rebalances in 14 transactions, none failed, every position above its floor) with no page error and no refused request. |

## The scenario

`analysis/scenarios/unlock-crash-8h.json`: MON/USDT on Bybit, 2026-11-24 06:59 to 14:59 UTC, one
price per minute, 0.01376 to 0.01005 (-26.96%). The replayer plays it 480 times faster, one price
update per second, so eight hours pass in about one minute. Each run opens three positions of
100 tUSD with a floor of 90 at 2x, 4x and 6x, and the watcher samples every position once per
block, at the vault's valuation price (TWAP) and at the pool's spot price.

"Hold" is what the starting value would be worth if it had been kept entirely in the risk asset.

## Monad testnet

`pnpm demo:testnet` on the instance in `contracts/deployments/10143.json`. "Lowest / floor" is the
lowest value the watcher saw, at the TWAP or at spot, as a share of the floor; "below" counts the
per-block samples whose spot value was under the floor.

### 2x, 3x and 4x (the default)

Keeper on, blocks 85496484 to 85496716, spot price 0.013762 to 0.010049 (-26.97%).

| Multiplier | End | Lowest / floor | Below |
| --- | --- | --- | --- |
| 2x | 94.93 | 105.48% | 0 |
| 3x | 93.00 | 103.34% | 0 |
| 4x | 91.56 | 101.73% | 0 |
| Hold | 72.97 | | |

The keeper made 16 rebalances in 14 transactions and none failed. A rebalance was included 2.63
blocks after it became due on average, 4 at most. Two were deferred by the vault because the price
had moved again before inclusion. The replayer moved the price with 60 swaps.

### 2x, 4x and 6x: keeper on and off, and the highest multiplier

`MULTIPLIERS="2 4 6" pnpm demo:testnet`, then the same with `KEEPER=off`. Keeper on: blocks
85491124 to 85491357. Keeper off: blocks 85488465 to 85488698.

| Multiplier | Keeper on: end | Lowest / floor | Below | Keeper off: end | Lowest / floor | Below |
| --- | --- | --- | --- | --- | --- | --- |
| 2x | 94.94 | 105.49% | 0 | 94.56 | 105.05% | 0 |
| 4x | 91.74 | 101.93% | 0 | 89.12 | 98.99% | 23 |
| 6x | 89.47 | 99.41% | 27 | 83.68 | 92.93% | 37 |

Keeper on: 23 rebalances in 18 transactions, none failed, included 2.57 blocks after becoming due
on average (3 at most). Hold ended at 72.97 in both runs.

**The 6x position ended 0.59% under its floor with the keeper running.** The per-block samples of
that run show why. From block 85491315 to block 85491340, about 8 seconds, the pool's spot price
stayed further below the TWAP than a sale may be (2%, less the pool fee of 0.30%), so the vault's
execution guard let no sale through, and in that time the price fell from 0.01215 to 0.01005
(-17.3%). The 6x bound is 15.87%
between two rebalances before any cost. The vault emitted `FloorBreached` and moved the position
entirely to the safe asset at 89.47. This is the limit `docs/architecture.md` describes under "A
fast fall outruns the execution guard", and the replay reaches it because it plays 8 hours in one
minute: in the market the same fall took about an hour, more than ten thousand blocks.

Of three keeper-on testnet runs with a 6x position, one ended above the floor (90.38, lowest
100.42% of the floor, on the first instance of the contracts, since replaced) and two below it
(89.52 and 89.47). In the 89.52 run the replay also lost a price update to an out-of-gas
transaction, which made the price move 10.45% in one block; that fault is fixed (see the findings
below) and the 89.47 run had none of it: 61 price updates, no failed transaction.

## Local chain (anvil, 0.3 s blocks)

`pnpm demo:local` and `KEEPER=off pnpm demo:local`; the 6x row comes from the same two commands
with `MULTIPLIERS="2 4 6"`. No sample was below the floor with the keeper on.

| Multiplier | Keeper on: end | Lowest / floor | Keeper off: end | Lowest / floor | Keeper off: below |
| --- | --- | --- | --- | --- | --- |
| 2x | 95.01 | 105.57% | 94.56 | 105.07% | 0 |
| 3x | 93.35 | 103.73% | 91.84 | 102.04% | 0 |
| 4x | 91.94 | 102.15% | 89.12 | 99.02% | 21 |
| 6x | 90.24 | 100.27% | 83.68 | 92.98% | 37 |

Keeper on, 2x/3x/4x: 20 rebalances in 15 transactions. On the local chain a rebalance is included
one block after it becomes due (2.6 blocks on testnet), and there the 6x position kept its floor,
by 0.27%. Hold ended at 72.9.

## What was measured about Monad

- Block time on testnet: 301 ms over 2,000 blocks (`pnpm doctor`).
- Base fee 100 gwei; the fee is charged on the gas limit, and a receipt's `gasUsed` equals the
  limit, so gas is measured with `eth_estimateGas`.
- `eth_sendRawTransactionSync` answered with the receipt in about 190 ms.
- Public RPC endpoints refuse more than 20 requests per second; thirteen parallel reads from one
  tool were enough to fail, which is why reads are aggregated through Multicall3.
- Two of the three public endpoints share that limit (`node scripts/probe-rpc-limits.mjs`, read
  only). Of 40 simultaneous requests to `rpc-testnet.monadinfra.com` 27 were refused, and during
  that burst `testnet-rpc.monad.xyz` refused 8 of 10 requests sent 100 ms apart; with the roles
  swapped, 24 of 40 and 10 of 10. A caller that kept asking 20 times per second after a burst had
  32 of its next 40 requests refused. Ankr's endpoint answered every request during both bursts,
  accepted 39 of 40 simultaneous requests of its own, and its burst did not touch the other two.
- An estimate is for the state it ran on. A swap that is the first of its block needs about
  139,000 gas (it writes a TWAP observation), a later one about 122,000; a `rebalanceMany` whose
  account was not due yet when it was estimated needs 92,000 instead of 221,000. Both produced
  out-of-gas failures until the keeper and the replayer got gas limit floors.
- Cost of one replay: operator 0.95 MON for 60 price updates, keeper 0.39 MON for 14 transactions.
  The deployment transaction cost 1.07 MON.

### Gas

`forge test --match-path "test/gas/*" -vv`. Whole transactions with cold storage. The Monad column
adds Monad's surcharges for cold access to the measured gas (6,000 per cold storage slot and 7,500
per cold account); the keeper's real limits come from the RPC's `eth_estimateGas`.

| Call | Gas (Ethereum pricing) | Monad estimate |
| --- | --- | --- |
| `open` (with the opening purchase) | 235,220 | 395,720 |
| `deposit` (with the purchase) | 140,206 | 288,706 |
| `rebalance`, a sale | 130,896 | 255,396 |
| `rebalance`, a purchase | 130,331 | 254,831 |
| `rebalanceMany`, 1 account | 131,571 | 256,071 |
| `rebalanceMany`, 10 accounts | 636,562 (63,656 each) | 977,062 (97,706 each) |
| `rebalanceMany`, 50 accounts | 2,883,359 (57,667 each) | 4,183,859 (83,677 each) |
| `withdraw` 100% | 112,936 | 255,436 |
| `withdraw` 50% | 126,003 | 250,503 |

At the testnet's 102 gwei, rebalancing one position in a batch of 50 costs about 0.0085 MON.

## Tests

`pnpm check` runs all of them.

| Suite | Tests | What it covers |
| --- | --- | --- |
| `contracts/test/unit` | 171 | Every function of the vault, the pool, the token, the math library and Bootstrap; regressions for the review findings |
| `contracts/test/fuzz` | 23 | The rule and the vault over random inputs; the floor bound and its tightness |
| `contracts/test/invariant` | 22 | Accounting, isolation between positions and the floor, over random sequences of calls on the real pool |
| `contracts/test/integration` | 23 | Vault and pool together, the crash replayed in Solidity, partial fills |
| `contracts/test/limits` | 9 | Where the floor stops holding, measured |
| `contracts/test/gas` | 9 | The gas table above |
| `contracts/test/attack` | 39 | Sandwich, TWAP manipulation, re-entry, griefing, with measured outcomes |
| TypeScript | 113 | Math mirrors against the contracts' vectors, the transaction sender, keeper, replayer, ops tools, backtest, web |

Contracts: 296 tests in 28 suites. `FOUNDRY_PROFILE=deep forge test` runs the fuzz suites with
10,000 runs and the invariant suites with 256 runs of depth 128.

The page's wallet flows are exercised on testnet by `pnpm --filter @vestroia/web e2e:wallet`,
which is not part of `pnpm check` because it sends transactions. It drives the real page in a
headless browser, with a scripted provider signing in place of a browser wallet: connect, close
the open position, faucet, approve, open, rebalance, lock gains, approve, deposit, withdraw half,
withdraw the rest in kind. Run on 2026-12-05 with the second demo account: 10 of 10 transactions
succeeded (blocks 85508017 to 85508120) and the page logged no error. An earlier run of the same
steps with the third demo account also sent 10 transactions, all successful (blocks 85505802 to
85505902).

## Review findings and what was done about them

Found by the project's own fuzz, invariant, limit and attack suites and by code review on the day.

| Finding | Resolution |
| --- | --- |
| The survival bound `1 / ((1 + band) * multiplier)` holds only without trading costs; along a path with costs it is lower | Derived the cost-inclusive path bound, tested it for tightness, corrected the documentation and the NatSpec |
| A due sale too large for the pool inside the 2% bound was deferred whole, so a large position was never de-risked | The vault now fills the largest part that meets the bound (halving down to 1/64) and finishes over the next blocks |
| `lockGains` set the new floor without counting the cost of the sale it triggers; at a 99% floor the value could end under the floor it had just set | The floor is settled after the trade, at the highest level the position supports |
| A TWAP of zero made every path that plans a purchase revert (division by zero) | Treated as "no price": nothing is traded, nothing reverts |
| `accountsPending(start, count)` overflowed for a huge `count` | Range is clamped without the addition |
| viem cached the block number for four seconds, so the watcher saw 16 samples in 66 s | Cache turned off in the one place clients are created |
| The watcher counted every failed read silently | It reports the last error and exits non-zero when it measured nothing |
| The keeper and the replayer took their gas limit from one estimate; when another trade landed first the call took a costlier path and ran out of gas (1 of 17 keeper transactions and 3 of 54 swaps in one run), and a lost price update doubled the next price step | Gas limit floors measured on testnet for `rebalanceMany` and for the swap, and the replayer tries a failed price update a second time. The two runs after the change: 32 keeper transactions and 121 swaps, none failed |
| At 480x the last leg of the crash falls faster than the execution guard lets the vault sell, and a 6x position ended 0.6% under its floor | Measured per block and documented as a limit; the demo's default positions are 2x, 3x and 4x, which kept their floors in every run |
| The keeper, the replayer and the web app were spread over `testnet-rpc.monad.xyz` and `rpc-testnet.monadinfra.com` as if those were two rate limits; they are one (measured above). In two replays a send was refused with HTTP 429: one swap (blocks 85500969 to 85501203), then one swap and one `rebalanceMany` within 30 ms of each other (blocks 85504976 to 85505212). The tick's second attempt and the keeper's next pass repeated them, one and two price samples were skipped, and every position stayed above its floor | The keeper has that limit to itself; the replayer, the watcher and the web app use Ankr's separate limit. The run after the change (blocks 85507215 to 85507446): 61 ticks, 60 price updates, 18 keeper transactions, nothing refused and nothing failed; 2x, 3x and 4x ended at 94.94, 93.02 and 91.69, and a rebalance was included 3.56 blocks after it became due on average (6 at most) |

## Not done

- No independent security audit.
- The market is a test pool whose price is set by an operator replaying recorded data; no
  integration with a live venue yet (the vault trades with anything that implements
  `ISpotMarket`).
- No incentive for third-party keepers: the keeper pays its own gas.
- The wallet flow script was last run before the page's introduction sections were added (the
  components that send transactions were not changed): running it again moves the pool price,
  which was left alone because positions were prepared for a presentation.
- No test drives the web app with a real browser wallet (MetaMask, Rabby): the wallet flows are
  exercised with a scripted provider (see Tests), and that script is run by hand, not by
  `pnpm check`. The page's reads are checked against the chain with
  `pnpm --filter @vestroia/web check:reads`.
