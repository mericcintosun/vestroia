#!/usr/bin/env bash
# Verifies every contract of a deployment on the Monad explorers through the verification API
# (one request per contract covers MonadVision, Socialscan and Monadscan).
#
#   scripts/verify-testnet.sh            # chain 10143, contracts/deployments/10143.json
#   CHAIN_ID=143 scripts/verify-testnet.sh
#
# Constructor arguments are rebuilt from the chain's own state, so nothing has to be kept from
# the deployment run. Responses are saved under logs/verify/.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHAIN_ID="${CHAIN_ID:-10143}"
RPC_URL="${VERIFY_RPC_URL:-https://testnet-rpc.monad.xyz}"
API="${VERIFY_API:-https://agents.devnads.com/v1/verify}"
COMPILER="v0.8.28+commit.7893614a"
DEPLOYMENT="$ROOT/contracts/deployments/$CHAIN_ID.json"
OUT="$ROOT/logs/verify"
mkdir -p "$OUT"

field() { jq -r ".$1" "$DEPLOYMENT"; }
BOOTSTRAP="$(field bootstrap)"; VAULT="$(field vault)"; POOL="$(field pool)"
SAFE="$(field safeAsset)"; RISK="$(field riskAsset)"; ADMIN="$(field admin)"; OPERATOR="$(field operator)"

call() { cast call --rpc-url "$RPC_URL" "$@"; }
# `cast call` prints numbers as "123 [1.23e2]"; keep the first word.
num() { call "$@" | awk '{print $1}'; }

CONFIG="($POOL,$(num "$VAULT" 'twapWindow()(uint32)'),$(num "$VAULT" 'rebalanceBandBps()(uint16)'),$(num "$VAULT" 'maxDeviationBps()(uint16)'),$(num "$VAULT" 'minFloorBps()(uint16)'),$(num "$VAULT" 'maxFloorBps()(uint16)'),$(num "$VAULT" 'minMultiplierWad()(uint64)'),$(num "$VAULT" 'maxMultiplierWad()(uint64)'),$(num "$VAULT" 'minDeposit()(uint128)'))"
CONFIG_TYPE='(address,uint32,uint16,uint16,uint16,uint16,uint64,uint64,uint128)'
POOL_FEE="$(num "$POOL" 'feeBps()(uint16)')"

token_args() {
  cast abi-encode 'constructor(string,string,uint8,address,uint256,uint256)' \
    "$(call "$1" 'name()(string)' | tr -d '"')" "$(call "$1" 'symbol()(string)' | tr -d '"')" "$(num "$1" 'decimals()(uint8)')" \
    "$BOOTSTRAP" "$(num "$1" 'faucetAmount()(uint256)')" "$(num "$1" 'faucetCooldown()(uint256)')"
}

# The Bootstrap's own arguments are the tail of its creation transaction, after the creation code.
bootstrap_args() {
  local run="$ROOT/contracts/broadcast/Deploy.s.sol/$CHAIN_ID/run-latest.json"
  local input code
  input="$(jq -r '.transactions[0].transaction.input' "$run")"
  code="$(jq -r '.bytecode.object' "$ROOT/contracts/out/Bootstrap.sol/Bootstrap.json")"
  [ "${input:0:${#code}}" = "$code" ] || { echo "the broadcast input does not start with the current Bootstrap creation code; rebuild at the deployed commit" >&2; exit 1; }
  echo "0x${input:${#code}}"
}

verify() { # name, address, source path, constructor args (0x-prefixed)
  local name="$1" address="$2" path="$3" args="$4"
  (cd "$ROOT/contracts" && forge verify-contract "$address" "$path:$name" --chain "$CHAIN_ID" --show-standard-json-input > "$OUT/$name.input.json")
  jq '.metadata' "$ROOT/contracts/out/$(basename "$path")/$name.json" > "$OUT/$name.metadata.json"
  jq -n --argjson chainId "$CHAIN_ID" --arg address "$address" --arg contractName "$path:$name" --arg compiler "$COMPILER" \
    --arg args "${args#0x}" --slurpfile input "$OUT/$name.input.json" --slurpfile metadata "$OUT/$name.metadata.json" \
    '{chainId: $chainId, contractAddress: $address, contractName: $contractName, compilerVersion: $compiler, standardJsonInput: $input[0], foundryMetadata: $metadata[0], constructorArgs: $args}' \
    > "$OUT/$name.request.json"
  printf '%-22s %s ' "$name" "$address"
  curl -sS -m 180 -X POST "$API" -H 'Content-Type: application/json' -d @"$OUT/$name.request.json" > "$OUT/$name-$address.response.json" || true
  jq -c '.' "$OUT/$name-$address.response.json" 2>/dev/null | cut -c1-400 || head -c 400 "$OUT/$name-$address.response.json"
  echo
}

(cd "$ROOT/contracts" && forge build >/dev/null)
verify VestroiaVault "$VAULT" src/VestroiaVault.sol "$(cast abi-encode "constructor($CONFIG_TYPE)" "$CONFIG")"
verify ConstantProductPool "$POOL" src/market/ConstantProductPool.sol "$(cast abi-encode 'constructor(address,address,uint16)' "$RISK" "$SAFE" "$POOL_FEE")"
verify TestToken "$SAFE" src/tokens/TestToken.sol "$(token_args "$SAFE")"
verify TestToken "$RISK" src/tokens/TestToken.sol "$(token_args "$RISK")"
verify Bootstrap "$BOOTSTRAP" src/deploy/Bootstrap.sol "$(bootstrap_args)"
