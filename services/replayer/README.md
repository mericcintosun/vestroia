# @vestroia/replayer

Plays a historical price scenario into the pool with real swaps. At each tick it computes the exact swap that moves the pool's spot price to the scenario's price, and sends it, the way an arbitrageur would in a live market.

## Run

```
node services/replayer/src/main.ts [--scenario path] [--speed n] [--tick-ms n] [--from seconds] [--to seconds] [--no-reset] [--dry-run]
pnpm replayer -- --dry-run --scenario services/replayer/test/fixtures/synthetic-fixture-scenario.json --speed 60
```

Flags override `SCENARIO_FILE`, `REPLAY_SPEED` and `REPLAY_TICK_MS`. Relative scenario paths are tried against the working directory, then the repo root. `--from` and `--to` are offsets in scenario seconds from the scenario's `startTime`.

`--dry-run` sends nothing and needs no chain, deployment or keys: it simulates an in-memory 18/6-decimal pool (30 bps fee, 10M risk tokens, starting 5% off the first price) with the exact pool math, on a virtual clock so the whole scenario prints instantly.

## Behaviour

1. Load and validate the scenario (prices parsed as exact decimals).
2. Read pool `feeBps`, `priceScale`, token decimals. Top the operator up to the inventory targets by minting (only if it is a minter; otherwise fail with a clear message) and approve the pool for both tokens.
3. Reset (unless `--no-reset`): swap to the price in force at the start, then wait `REPLAY_SETTLE_BLOCKS` blocks so the TWAP converges.
4. Every tick: scenario time = `startTime + elapsed * speed`; target = latest real print at or before it (step function). Reserves are re-read right before each swap; the tick is skipped when the spot is within `REPLAY_MIN_MOVE_BPS` of the target. One swap at a time; ticks missed during a slow swap are dropped and the next one targets the newest price.
5. One JSON line per tick (scenario time, target, spot before and after from the `Sync` event, amount, token, tx hash, block, fee), and a summary at the end or on SIGINT.

Output goes to stdout and, outside `--dry-run`, `logs/replayer-<chainId>.jsonl`.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `CHAIN_ID`, `RPC_URL` | required / chain default | network (dry run defaults the chain id to 31337) |
| `OPERATOR_PRIVATE_KEY` | required (not in dry run) | operator account key |
| `SCENARIO_FILE` | required unless `--scenario` | scenario JSON |
| `REPLAY_SPEED` | 480 | scenario seconds per wall second (up to 3 decimals) |
| `REPLAY_TICK_MS` | 1000 | wall milliseconds between ticks |
| `REPLAY_FROM`, `REPLAY_TO` | empty | same as `--from`, `--to` |
| `REPLAY_MIN_RISK_INVENTORY` | 1000000000 | whole risk tokens the operator should hold |
| `REPLAY_MIN_SAFE_INVENTORY` | 100000000 | whole safe tokens the operator should hold |
| `REPLAY_MIN_MOVE_BPS` | 2 | skip a tick when spot is within this many bps of target |
| `REPLAY_SETTLE_BLOCKS` | 12 | blocks to wait after the reset swap |
| `REPLAY_GAS_BUFFER_BPS` | 2000 | buffer on gas estimates |

The chain must keep producing blocks on its own for the settle wait (for anvil, start it with `--block-time`).

## Test

```
pnpm --filter @vestroia/replayer test
pnpm --filter @vestroia/replayer typecheck
```
