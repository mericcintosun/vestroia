#!/usr/bin/env bash
# Runs the whole system on a local anvil chain and prints what was measured:
# deploy -> set the pool to the scenario's first price -> open one position per multiplier ->
# replay the recorded prices with the keeper on (or off) -> report every position against its floor.
#
#   scripts/demo-local.sh                      # keeper on, 2x/3x/4x, the 8 hour unlock crash at 480x
#   KEEPER=off scripts/demo-local.sh           # the same market with nobody rebalancing
#   MULTIPLIERS="2 4 6" scripts/demo-local.sh  # with the highest multiplier the vault allows
#   SPEED=120 MULTIPLIERS="3 4 5" scripts/demo-local.sh
#
# Settings (environment): SCENARIO, SPEED, TICK_MS, BLOCK_TIME, KEEPER (on|off), MULTIPLIERS,
# AMOUNT, FLOOR_BPS, LABEL, PORT, TAIL_SECONDS, KEEP_CHAIN=1 (leave anvil running afterwards).
# Deployment parameters (TWAP_WINDOW, MAX_DEVIATION_BPS, POOL_FEE_BPS, ...) pass through to
# contracts/script/Deploy.s.sol.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SCENARIO="${SCENARIO:-analysis/scenarios/unlock-crash-8h.json}"
SPEED="${SPEED:-480}"
TICK_MS="${TICK_MS:-1000}"
BLOCK_TIME="${BLOCK_TIME:-0.3}"
KEEPER="${KEEPER:-on}"
MULTIPLIERS="${MULTIPLIERS:-2 3 4}"
AMOUNT="${AMOUNT:-100}"
FLOOR_BPS="${FLOOR_BPS:-9000}"
PORT="${PORT:-8545}"
TAIL_SECONDS="${TAIL_SECONDS:-5}"
LABEL="${LABEL:-local-keeper-$KEEPER}"

export LOCAL_RPC_URL="http://127.0.0.1:$PORT"
# shellcheck source=scripts/local-env.sh
. scripts/local-env.sh
export KEEPER_GAS_BUFFER_BPS="${KEEPER_GAS_BUFFER_BPS:-1000}"
export REPLAY_GAS_BUFFER_BPS="${REPLAY_GAS_BUFFER_BPS:-1000}"

mkdir -p logs
ANVIL_PID=""
KEEPER_PID=""
WATCH_PID=""
cleanup() {
  [ -n "$WATCH_PID" ] && kill -TERM "$WATCH_PID" 2>/dev/null || true
  [ -n "$KEEPER_PID" ] && kill -TERM "$KEEPER_PID" 2>/dev/null || true
  if [ -n "$ANVIL_PID" ] && [ "${KEEP_CHAIN:-0}" != "1" ]; then kill -TERM "$ANVIL_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }

if cast block-number --rpc-url "$RPC_URL" >/dev/null 2>&1; then
  echo "something already answers on $RPC_URL; stop it or choose another PORT" >&2
  exit 1
fi

step "local chain: anvil, $BLOCK_TIME s blocks, port $PORT"
anvil --block-time "$BLOCK_TIME" --port "$PORT" > logs/anvil.log 2>&1 &
ANVIL_PID=$!
for _ in $(seq 1 50); do
  cast block-number --rpc-url "$RPC_URL" >/dev/null 2>&1 && break
  sleep 0.1
done
cast block-number --rpc-url "$RPC_URL" >/dev/null

step "deploy"
START_PRICE="$(node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(s.points[0][1])' "$SCENARIO")"
# Seed the pool at the scenario's first price so the market starts at full depth.
export INITIAL_PRICE_WAD="${INITIAL_PRICE_WAD:-$(cast to-wei "$START_PRICE" ether)}"
(cd contracts && forge script script/Deploy.s.sol --rpc-url "$RPC_URL" --broadcast > "$ROOT/logs/deploy-local.log" 2>&1) || { tail -30 logs/deploy-local.log >&2; exit 1; }
grep -E '^  (vault|pool|safeAsset|riskAsset|operator) ' logs/deploy-local.log

step "market: pool to the scenario's first price ($START_PRICE)"
node services/replayer/src/main.ts --scenario "$SCENARIO" --reset-only > logs/replayer-reset.out 2>&1 || { tail -5 logs/replayer-reset.out >&2; exit 1; }

step "positions: $AMOUNT each, floor $FLOOR_BPS bps, multipliers $MULTIPLIERS"
index=1
for multiplier in $MULTIPLIERS; do
  if [ "$index" -eq 1 ]; then key_env=USER_PRIVATE_KEY; else key_env="USER${index}_PRIVATE_KEY"; fi
  node services/ops/src/open.ts --amount "$AMOUNT" --floor-bps "$FLOOR_BPS" --multiplier "$multiplier" --key-env "$key_env" > "logs/open-$index.out" 2>&1 || { tail -5 "logs/open-$index.out" >&2; exit 1; }
  index=$((index + 1))
done
echo "$((index - 1)) positions open"

rm -f "logs/keeper-$CHAIN_ID.jsonl" "logs/replayer-$CHAIN_ID.jsonl"
if [ "$KEEPER" = "on" ]; then
  step "keeper: on"
  node services/keeper/src/main.ts > logs/keeper.out 2>&1 &
  KEEPER_PID=$!
else
  step "keeper: off (nobody rebalances)"
fi
node services/ops/src/watch.ts --label "$LABEL" --interval-ms 100 --quiet > logs/watch.out 2>&1 &
WATCH_PID=$!
sleep 1

step "replay: $SCENARIO at ${SPEED}x, one price update every $TICK_MS ms"
node services/replayer/src/main.ts --scenario "$SCENARIO" --no-reset --speed "$SPEED" --tick-ms "$TICK_MS" > logs/replayer.out 2>&1 || { tail -5 logs/replayer.out >&2; exit 1; }
sleep "$TAIL_SECONDS"

kill -TERM "$WATCH_PID" && wait "$WATCH_PID" 2>/dev/null || true
WATCH_PID=""
if [ -n "$KEEPER_PID" ]; then
  kill -TERM "$KEEPER_PID" && wait "$KEEPER_PID" 2>/dev/null || true
  KEEPER_PID=""
fi

step "result"
cat logs/watch.out
node scripts/summarize-run.mjs logs/replayer.out $([ "$KEEPER" = "on" ] && echo logs/keeper.out)
