#!/usr/bin/env bash
# Runs a recorded scenario against the Monad testnet deployment and prints what was measured:
# close leftover positions -> set the pool to the scenario's first price -> open one position per
# multiplier -> replay the recorded prices with the keeper on (or off) -> report every position
# against its floor.
#
#   scripts/demo-testnet.sh                    # keeper on, 2x/3x/4x, the 8 hour crash at 480x
#   KEEPER=off scripts/demo-testnet.sh         # the same market with nobody rebalancing
#   MULTIPLIERS="2 4 6" scripts/demo-testnet.sh  # with the highest multiplier: at this speed the
#                                              # last leg of the crash exceeds the 6x bound
#   PHASE=prepare scripts/demo-testnet.sh      # only the setup: close, reset the price, open
#   PHASE=replay scripts/demo-testnet.sh       # only the market move, on the positions that are open
#
# The two phases exist for a live presentation: prepare before going on stage (about a minute),
# then start the replay when the audience is watching.
#
# Nothing is deployed here: the script uses contracts/deployments/10143.json and the keys in
# .env (OPERATOR, KEEPER, and USER, USER2, USER3... one per multiplier). Every transaction
# costs test MON; `node services/ops/src/doctor.ts` shows what each key can still afford.
# Settings (environment): PHASE (all|prepare|replay), SCENARIO, SPEED, TICK_MS, KEEPER (on|off),
# MULTIPLIERS, AMOUNT, FLOOR_BPS, LABEL, TAIL_SECONDS, and one RPC endpoint per service (below).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SCENARIO="${SCENARIO:-analysis/scenarios/unlock-crash-8h.json}"
SPEED="${SPEED:-480}"
TICK_MS="${TICK_MS:-1000}"
KEEPER="${KEEPER:-on}"
PHASE="${PHASE:-all}"
case "$PHASE" in all | prepare | replay) ;; *) echo "PHASE must be all, prepare or replay" >&2; exit 2 ;; esac
MULTIPLIERS="${MULTIPLIERS:-2 3 4}"
AMOUNT="${AMOUNT:-100}"
FLOOR_BPS="${FLOOR_BPS:-9000}"
TAIL_SECONDS="${TAIL_SECONDS:-6}"
LABEL="${LABEL:-testnet-keeper-$KEEPER}"

# Two rate limits, not three. testnet-rpc.monad.xyz and rpc-testnet.monadinfra.com count one
# caller's requests together (20 per second; measured: a burst on either makes the other answer
# 429: scripts/probe-rpc-limits.mjs), and once over the limit they refuse until the caller slows
# down. Ankr's limit is separate (300 per 10 seconds) and takes a burst of 40 almost whole. So the
# keeper, whose delay decides whether a floor holds, has the first limit to itself, and the
# replayer, the watcher and the web app (web/src/lib/chain.ts) share Ankr's. With both senders on
# the first limit, a run cost each of them one refused transaction.
KEEPER_RPC_URL="${KEEPER_RPC_URL:-https://testnet-rpc.monad.xyz}"
KEEPER_WS_URL="${KEEPER_WS_URL:-wss://testnet-rpc.monad.xyz}"
REPLAYER_RPC_URL="${REPLAYER_RPC_URL:-https://rpc.ankr.com/monad_testnet}"
WATCH_RPC_URL="${WATCH_RPC_URL:-https://rpc.ankr.com/monad_testnet}"

export CHAIN_ID=10143
mkdir -p logs
KEEPER_PID=""
WATCH_PID=""
cleanup() {
  [ -n "$WATCH_PID" ] && kill -TERM "$WATCH_PID" 2>/dev/null || true
  [ -n "$KEEPER_PID" ] && kill -TERM "$KEEPER_PID" 2>/dev/null || true
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }
key_env() { if [ "$1" -eq 1 ]; then echo USER_PRIVATE_KEY; else echo "USER${1}_PRIVATE_KEY"; fi; }

if [ "$PHASE" != "replay" ]; then
  step "doctor"
  node services/ops/src/doctor.ts > logs/doctor-testnet.out 2>&1 || { cat logs/doctor-testnet.out >&2; exit 1; }
  tail -1 logs/doctor-testnet.out

  step "positions left from an earlier run are closed"
  index=1
  for _ in $MULTIPLIERS; do
    node services/ops/src/close.ts --key-env "$(key_env "$index")" > "logs/close-$index.out" 2>&1 || { tail -5 "logs/close-$index.out" >&2; exit 1; }
    index=$((index + 1))
  done

  step "market: pool to the scenario's first price"
  RPC_URL="$REPLAYER_RPC_URL" node services/replayer/src/main.ts --scenario "$SCENARIO" --reset-only > logs/replayer-reset.out 2>&1 || { tail -5 logs/replayer-reset.out >&2; exit 1; }

  step "positions: $AMOUNT each, floor $FLOOR_BPS bps, multipliers $MULTIPLIERS"
  index=1
  for multiplier in $MULTIPLIERS; do
    node services/ops/src/open.ts --amount "$AMOUNT" --floor-bps "$FLOOR_BPS" --multiplier "$multiplier" --key-env "$(key_env "$index")" > "logs/open-$index.out" 2>&1 || { tail -5 "logs/open-$index.out" >&2; exit 1; }
    index=$((index + 1))
  done
  echo "$((index - 1)) positions open"
fi
if [ "$PHASE" = "prepare" ]; then
  printf '\nready: start the market move with PHASE=replay %s\n' "$0"
  exit 0
fi

rm -f "logs/keeper-$CHAIN_ID.jsonl" "logs/replayer-$CHAIN_ID.jsonl"
if [ "$KEEPER" = "on" ]; then
  step "keeper: on"
  RPC_URL="$KEEPER_RPC_URL" WS_URL="$KEEPER_WS_URL" node services/keeper/src/main.ts > logs/keeper.out 2>&1 &
  KEEPER_PID=$!
else
  step "keeper: off (nobody rebalances)"
fi
RPC_URL="$WATCH_RPC_URL" node services/ops/src/watch.ts --label "$LABEL" --interval-ms 300 --quiet > logs/watch.out 2>&1 &
WATCH_PID=$!
sleep 2

step "replay: $SCENARIO at ${SPEED}x, one price update every $TICK_MS ms"
RPC_URL="$REPLAYER_RPC_URL" node services/replayer/src/main.ts --scenario "$SCENARIO" --no-reset --speed "$SPEED" --tick-ms "$TICK_MS" > logs/replayer.out 2>&1 || { tail -5 logs/replayer.out >&2; exit 1; }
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
