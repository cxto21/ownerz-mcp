#!/usr/bin/env bash
# Release credited Ownerz Checkout escrow payments to the beneficiary.
# NETWORK=mainnet: escrow v2 authorize_release (operator) + execute_release.
# Operator-only on-chain (Sepolia lab: deployer account). Exactly-once is
# enforced by the contract: releasing a non-HELD intent reverts.
# Usage: BENEFICIARY=0x... ./scripts/release-escrow.sh <intent_hash> [...]
# The beneficiary address is server-side config; never commit or publish it.
#
# Beneficiary safety (hardening P0): the beneficiary is verified before
# any on-chain release and the release is recorded off-chain after.
# - If CONFIGURED_BENEFICIARY is set, BENEFICIARY must match it exactly
#   (normalized felt comparison) or the script refuses.
# - If OWNERZ_OPERATOR_TOKEN is set, each intent is verified against D1
#   through the operator endpoint (dry-run) before release: a beneficiary
#   that does not match the intent's recorded beneficiary refuses.
# - After a successful release, the tx hash is recorded via the operator
#   endpoint (released_at / release_tx_hash) when the token is set, so
#   payment-link lists show "released" instead of "release owed" forever.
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
# Normalized felt comparison: lowercase, strip leading zeros after 0x.
norm_felt() { local v="${1,,}"; v="${v#0x}"; v="$(echo "$v" | sed 's/^0*//')"; echo "0x${v:-0}"; }
if [ -n "${CONFIGURED_BENEFICIARY:-}" ]; then
  valid_felt "$CONFIGURED_BENEFICIARY" || { echo "CONFIGURED_BENEFICIARY is not a valid non-zero felt252 address" >&2; exit 1; }
  [ "$(norm_felt "$BENEFICIARY")" = "$(norm_felt "$CONFIGURED_BENEFICIARY")" ] || {
    echo "BENEFICIARY does not match CONFIGURED_BENEFICIARY; refusing to release" >&2; exit 1; }
fi
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${OWNERZ_OPERATOR_TOKEN:-}" ]; then
  for intent in "$@"; do
    echo "Verifying beneficiary against D1 for $intent"
    # Dry-run record: server checks beneficiary vs the intent row (and the
    # configured beneficiary for top-ups) and writes nothing. A mismatch
    # exits non-zero here, before any on-chain release.
    node "$SCRIPT_DIR/operator.mjs" record-release --intent-hash "$intent" \
      --beneficiary "$BENEFICIARY" --tx-hash "0x1" --dry-run >/dev/null || {
      echo "Beneficiary verification failed for $intent; refusing to release" >&2; exit 1; }
  done
else
  echo "WARNING: OWNERZ_OPERATOR_TOKEN unset; D1 beneficiary verification and release recording skipped" >&2
fi
[ -x "$SNCAST" ] || { echo "Pinned sncast not found at $SNCAST" >&2; exit 1; }
NETWORK="${NETWORK:-sepolia}"
ACCOUNT="${SNCAST_ACCOUNT:-ownerz-sepolia-deployer}"
for intent in "$@"; do
  echo "Releasing $intent on $NETWORK"
  if [ "$NETWORK" = "mainnet" ]; then
    # Escrow v2: operator authorizes, anyone executes; payout goes only
    # to the beneficiary bound at payment time, exactly once.
    "$SNCAST" --account "$ACCOUNT" invoke \
      --contract-address "$CHECKOUT" --function authorize_release \
      --calldata "$intent" --network mainnet
    output="$("$SNCAST" --account "$ACCOUNT" invoke \
      --contract-address "$CHECKOUT" --function execute_release \
      --calldata "$intent" --network mainnet)"
  else
    output="$("$SNCAST" --account "$ACCOUNT" invoke \
      --contract-address "$CHECKOUT" --function release \
      --calldata "$intent" "$BENEFICIARY" --network sepolia)"
  fi
  echo "$output"
  if [ -n "${OWNERZ_OPERATOR_TOKEN:-}" ]; then
    tx_hash="$(echo "$output" | grep -oiE '0x[0-9a-f]{64}' | head -n 1 || true)"
    if [ -n "$tx_hash" ]; then
      node "$SCRIPT_DIR/operator.mjs" record-release --intent-hash "$intent" \
        --beneficiary "$BENEFICIARY" --tx-hash "$tx_hash" || {
        echo "Release sent but recording failed for $intent; record it manually with scripts/operator.mjs record-release" >&2; exit 1; }
    else
      echo "Could not parse tx hash for $intent; record the release manually with scripts/operator.mjs record-release" >&2
      exit 1
    fi
  fi
done
