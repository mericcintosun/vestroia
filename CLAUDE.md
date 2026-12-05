# Vestroia: working notes for coding agents

Vestroia is a non-custodial principal-protection vault on Monad. A depositor picks a floor (a
share of their deposit) and a multiplier; the vault keeps `multiplier x (value - floor)` in the risk
asset and the rest in the safe asset, and anyone may call `rebalance` when a position has drifted
from that target (CPPI). `docs/architecture.md` is the specification; read it before changing a
contract.

## Layout

| Path | What it is |
| --- | --- |
| `contracts/` | Foundry project. `src/VestroiaVault.sol` (the vault), `src/libraries/CppiMath.sol` (the rule), `src/market/ConstantProductPool.sol` (pool with a per-block TWAP), `src/tokens/TestToken.sol`, `src/deploy/Bootstrap.sol` (one-transaction deployment), `script/Deploy.s.sol`, `deployments/<chainId>.json` |
| `packages/core/` | Shared TypeScript: ABIs generated from `contracts/out`, chain and deployment loading, env reader, logger, the transaction sender, and TypeScript mirrors of the CPPI and pool math |
| `services/keeper/` | Calls `rebalanceMany` for positions that are due and executable |
| `services/replayer/` | Moves the pool price along a recorded scenario (testnet has no MON market of its own) |
| `services/ops/` | `doctor` (environment check), `open`, `close`, `watch` (measures positions against their floors) |
| `analysis/` | Real MON/USDT data, the backtest, and the scenario files the replayer plays |
| `web/` | Next.js app, one page: three steps and a chart the visitor drives, then the vault and its positions live, and opening and managing a position from a browser wallet. `scripts/sync.mjs` copies the ABIs, the testnet deployment and the backtest summary into `src/generated/`; `scripts/check-reads.ts` compares the page's reads with the chain; `scripts/e2e-wallet.mjs` drives the wallet flows through the page on testnet (sends transactions, run by hand) |
| `brand/` | The generated originals (`source/`: mascot and illustration sheets, hero film, banner, logo sheet) and `build.mjs`, which cuts them into the web app's assets (`web/src/assets/brand`, `web/public/brand`); needs ffmpeg |
| `scripts/` | `demo-local.sh`, `demo-testnet.sh`, `summarize-run.mjs` (the summary a run ends with), `verify-testnet.sh`, `local-env.sh`, `probe-rpc-limits.mjs` (which public endpoints share a rate limit; read only), `render-charts.mjs` (the README's charts, drawn from `analysis/results`) |
| `docs/` | `architecture.md` (specification), `STATUS.md` (what works, what was measured), `BACKTEST.md`, `PITCH.md` (the script of the talk; `PITCH.tr.md` is its Turkish original), `DEMO.md` (the script of the demo video), `assets/` (the README's screenshots and charts) |

## Commands

```bash
pnpm install                 # once
pnpm deps:contracts          # once: forge-std and OpenZeppelin into contracts/lib (git-ignored)
pnpm check                   # forge fmt --check, forge lint, typecheck, every test
pnpm test:contracts          # forge test (unit, fuzz, invariant, integration, limits, gas, attack)
pnpm abi:sync                # after any contract interface change: forge build first
pnpm demo:local              # whole system on anvil: deploy, open, replay, report (KEEPER=off to compare)
pnpm doctor                  # checks RPC, deployment, roles, key balances for the chain in .env
pnpm demo:testnet            # the same run against the Monad testnet deployment (costs test MON)
pnpm backtest                # regenerates analysis/results from the committed data
pnpm dev:web                 # the web app on localhost:3000, reading the testnet deployment
```

Node 24 runs the TypeScript sources directly (type stripping): there is no build step, and
imports carry the `.ts` extension. Only erasable TypeScript syntax is allowed (no enums, no
parameter properties).

## Rules that are easy to break

- **No mock data anywhere a person will see it.** Every number in the UI and the docs comes from
  the chain or from `analysis/results`. Test doubles live only under `contracts/test/utils`.
  The page's "Try it" chart is the one calculation: it applies the rule to the visitor's own
  inputs (`web/src/lib/simulate.ts`), with the vault's band and limits read from the chain, and it
  says on the page that it is not a measurement. Do not add example figures next to it.
- **Claims.** The floor is a target that holds while the price falls less than the documented
  bound between two rebalances. Never write that it is guaranteed, that the product is free of
  risk, or that it is the first of its kind; the UI and the README follow the same rule.
- **Secrets.** `.env` is git-ignored and holds single-use testnet keys. Print addresses, never
  keys. `scripts/local-env.sh` holds anvil's public development keys and nothing else.
- **Monad charges the gas limit, not the gas used.** Limits are the RPC's estimate plus 10%
  (`*_GAS_BUFFER_BPS`), and never below a measured floor for the two calls that race with other
  trades (`KEEPER_MIN_GAS_*`, `REPLAY_MIN_SWAP_GAS`): an estimate describes one state, and a
  transaction that runs out of gas still pays its whole limit. A receipt's `gasUsed` equals the limit, so measure gas with
  `eth_estimateGas`, not from receipts.
- **Public RPC endpoints are rate-limited per caller, and two of the three share one limit.**
  `testnet-rpc.monad.xyz` and `rpc-testnet.monadinfra.com` count a caller's requests together
  (20 per second, measured); Ankr's limit is separate. In `demo-testnet.sh` the keeper has the
  first limit to itself, and the replayer, the watcher and the web app (`web/src/lib/chain.ts`)
  use Ankr: do not put a second service on either Monad endpoint. The ops tools aggregate reads
  through Multicall3; transactions are sent with `eth_sendRawTransactionSync`, so there is no
  receipt polling.
- **viem caches the block number for four seconds by default.** `createReadClient` turns the
  cache off; do not create clients any other way.
- **The vault configuration is immutable and the vault has no owner.** A parameter change means a
  new deployment and a new `deployments/<chainId>.json`.
- **A test's expectation is never loosened to make it pass.** If a measured value disagrees with
  a derived bound, the bound or the contract is wrong: find out which.
- **Language.** Everything is English: code, comments, commit messages, `docs/`, the README, the UI
  and the `doctor` output. The one exception is `docs/PITCH.tr.md`, the Turkish original of the
  talk's script.
- **Commits.** One logical change per commit, conventional prefixes (`feat`, `fix`, `test`,
  `docs`, `chore`) with a scope. Run `pnpm check` first.

## Deployments

`contracts/deployments/10143.json` is the Monad testnet instance (verified on MonadVision and
Monadscan). `31337.json` is written by local runs and is git-ignored. To deploy again: set the
keys in `.env`, then from `contracts/` run
`forge script script/Deploy.s.sol --rpc-url <url> --broadcast --gas-estimate-multiplier 110`,
then `scripts/verify-testnet.sh` and `pnpm abi:sync` if an interface changed.

The web app is on Vercel (project `vestroia`, https://vestroia.vercel.app). It is deployed by
hand from the `web/` folder, which builds on its own: `cd web && vercel deploy --prod`. There is
no Git integration, so a push does not deploy. After a redeployment of the contracts or a new
backtest, run `pnpm --filter @vestroia/web sync` first.
