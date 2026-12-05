#!/usr/bin/env bash
# Installs the two Solidity dependencies at the versions the contracts were built and verified
# with. contracts/lib is git-ignored, so a fresh clone runs this once before `forge build`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/contracts"

FORGE_STD="v1.17.0"
OPENZEPPELIN="v5.4.0"

install() {
  local name="$1" source="$2"
  if [ -d "lib/$name" ]; then
    echo "lib/$name is already there"
    return
  fi
  forge install --no-git "$source"
}

install forge-std "foundry-rs/forge-std@$FORGE_STD"
install openzeppelin-contracts "OpenZeppelin/openzeppelin-contracts@$OPENZEPPELIN"
