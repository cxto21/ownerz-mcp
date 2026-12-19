#!/usr/bin/env bash
# Release credited Ownerz Checkout escrow payments to the beneficiary.
# Operator-only on-chain (Sepolia lab: deployer account). Exactly-once is
# enforced by the contract: releasing a non-HELD intent reverts.
# Usage: BENEFICIARY=0x... ./scripts/release-escrow.sh <intent_hash> [...]
# The beneficiary address is server-side config; never commit or publish it.
set -euo pipefail
export PATH="$HOME/.local/share/snfoundry-0.65.0/bin:$PATH"
CHECKOUT="${CHECKOUT:-0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d}"
: "${BENEFICIARY:?Set BENEFICIARY to the server-side beneficiary address}"
for intent in "$@"; do
  echo "Releasing $intent"
  sncast --account ownerz-sepolia-deployer invoke \
    --contract-address "$CHECKOUT" --function release \
    --calldata "$intent" "$BENEFICIARY" --network sepolia
done
