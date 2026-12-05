# @vestroia/keeper

Long-running process that watches every block and calls `VestroiaVault.rebalanceMany` for positions that are due. It is permissionless: any funded account can run it.

## Run

```
node services/keeper/src/main.ts          # run until SIGINT/SIGTERM
node services/keeper/src/main.ts --once   # check one block, send if due, print, exit (exit code 1 if a send failed)
pnpm keeper                               # same as the first form, from the repo root
```

Reads `<repo>/.env` if it exists and `contracts/deployments/<CHAIN_ID>.json`.

## Behaviour

- New blocks come from `watchBlockNumber`: WebSocket when `WS_URL` is set, otherwise polling every 250 ms. Blocks that arrive while a check is running collapse into the latest one.
- Each check pages through `accountsPending(start, KEEPER_BATCH_SIZE)` over `accountCount()` and sends one `rebalanceMany` per page that has due accounts. Sends do not block later checks; accounts already in an unconfirmed transaction are not resent.
- The transaction sender is sequential with a local nonce. Gas is estimated per call plus `KEEPER_GAS_BUFFER_BPS` because Monad charges the gas limit. Startup logs the balance and warns below 10 MON.
- After each receipt it logs one JSON line per `Rebalanced`, `RebalanceDeferred` and `FloorBreached` event (account, action, amounts, price, value, exposure, floor, first-seen block, inclusion block, latency in blocks, gas limit, gas used, effective gas price, fee). The gas and fee fields describe the whole batch transaction.
- A summary line prints every 30 s and on shutdown: blocks checked, calls, rebalances, deferred, floor breaches, total fee, average and max latency in blocks. SIGINT/SIGTERM stops watching, waits for in-flight transactions, prints the summary and exits 0.
- Output goes to stdout and `logs/keeper-<chainId>.jsonl`.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `CHAIN_ID` | required | 31337 or 10143 |
| `RPC_URL` | chain default | HTTP endpoint |
| `WS_URL` | empty | WebSocket endpoint for block subscription |
| `KEEPER_PRIVATE_KEY` | required | keeper account key |
| `KEEPER_BATCH_SIZE` | 50 | accounts per `accountsPending` page and per `rebalanceMany` |
| `KEEPER_GAS_BUFFER_BPS` | 2000 | buffer on the gas estimate (20%) |

## Test

```
pnpm --filter @vestroia/keeper test
pnpm --filter @vestroia/keeper typecheck
```
