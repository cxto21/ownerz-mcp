#!/usr/bin/env bash
# Release credited Ownerz Checkout escrow payments to the beneficiary.
# Operator-only on-chain (Sepolia lab: deployer account). Exactly-once is
# enforced by the contract: releasing a non-HELD intent reverts.
# Usage: BENEFICIARY=0x... ./scripts/release-escrow.sh <intent_hash> [...]
# The beneficiary address is server-side config; never commit or publish it.
set -euo pipefail
# Pinned toolchain only: no PATH fallback to an unreviewed sncast.
# Checked after input validation so usage errors report as usage (exit 2)
# even on machines without the toolchain installed.
SNCAST="$HOME/.local/share/snfoundry-0.65.0/bin/sncast"
CHECKOUT="${CHECKOUT:-0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d}"
: "${BENEFICIARY:?Set BENEFICIARY to the server-side beneficiary address}"

# Bounded, validated inputs: felt252 hex (1-64 digits, non-zero), at most
# 50 intents per run, no duplicates (a duplicate would revert on-chain
# after the first release and mask which intents actually settled).
valid_felt() {
  [[ "$1" =~ ^0x[0-9a-fA-F]{1,64}$ ]] && [[ ! "$1" =~ ^0x0+$ ]]
}
valid_felt "$CHECKOUT" || { echo "CHECKOUT is not a valid non-zero felt252 address" >&2; exit 1; }
valid_felt "$BENEFICIARY" || { echo "BENEFICIARY is not a valid non-zero felt252 address" >&2; exit 1; }
[ "$#" -ge 1 ] || { echo "Usage: BENEFICIARY=0x... $0 <intent_hash> [...]" >&2; exit 2; }
[ "$#" -le 50 ] || { echo "At most 50 intents per run" >&2; exit 2; }
declare -A seen=()
for intent in "$@"; do
  valid_felt "$intent" || { echo "Invalid intent hash: $intent" >&2; exit 1; }
  [ -z "${seen[$intent]:-}" ] || { echo "Duplicate intent hash: $intent" >&2; exit 1; }
  seen[$intent]=1
done
[ -x "$SNCAST" ] || { echo "Pinned sncast not found at $SNCAST" >&2; exit 1; }
for intent in "$@"; do
  echo "Releasing $intent"
  "$SNCAST" --account ownerz-sepolia-deployer invoke \
    --contract-address "$CHECKOUT" --function release \
    --calldata "$intent" "$BENEFICIARY" --network sepolia
done
