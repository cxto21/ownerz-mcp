#!/usr/bin/env bash
# Ownerz Checkout + STRK20 helper — Starknet Sepolia deployment.
# Run ONLY after the deployer account below is funded with Sepolia STRK.
# Sepolia testnet only. Never point this at mainnet.
set -euo pipefail

export PATH="$HOME/.local/share/scarb-2.22.0/bin:$HOME/.local/share/snfoundry-0.65.0/bin:$HOME/.local/share/usc-2.12.0/bin:$PATH"
cd "$(dirname "$0")"

ACCOUNT="ownerz-sepolia-deployer"
DEPLOYER="0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148"
# Official STRK20 Sepolia privacy pool (strk20.starknet.io/docs/contract-addresses)
POOL="0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91"
# Circle native USDC on Starknet Sepolia (developers.circle.com)
USDC="0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343"
EXPIRY_WINDOW_SECS=604800 # 7 days

echo "Deployer: $DEPLOYER (Sepolia)"
echo "Fund it first: >= 1 STRK Sepolia (gas) + 10 USDC Sepolia (test top-ups)"
read -r -p "Type DEPLOY to continue: " CONFIRM
[ "$CONFIRM" = "DEPLOY" ] || { echo "Aborted."; exit 1; }

scarb build

# 1. Deploy the deployer account itself (no-op error if already deployed).
sncast account deploy --name "$ACCOUNT" --network sepolia || \
  echo "Account deploy skipped/failed — continuing if it is already deployed."

# 2. Declare both contracts.
CHECKOUT_CLASS=$(sncast --account "$ACCOUNT" declare \
  --contract-name OwnerzCheckout --network sepolia | grep -oiE 'class hash: 0x[0-9a-f]+' | awk '{print $3}')
HELPER_CLASS=$(sncast --account "$ACCOUNT" declare \
  --contract-name OwnerzStrk20Helper --network sepolia | grep -oiE 'class hash: 0x[0-9a-f]+' | awk '{print $3}')
echo "Checkout class: $CHECKOUT_CLASS"
echo "Helper class:   $HELPER_CLASS"

# 3. Deploy escrow: constructor(owner, operator). Lab: deployer holds both
#    roles; split owner/operator keys before any mainnet discussion.
CHECKOUT=$(sncast --account "$ACCOUNT" deploy \
  --class-hash "$CHECKOUT_CLASS" \
  --constructor-calldata "$DEPLOYER" "$DEPLOYER" \
  --network sepolia | grep -oiE 'contract address: 0x[0-9a-f]+' | awk '{print $3}')
echo "Checkout contract: $CHECKOUT"

# 4. Deploy helper: constructor(owner, pool, checkout, expiry_window_secs).
HELPER=$(sncast --account "$ACCOUNT" deploy \
  --class-hash "$HELPER_CLASS" \
  --constructor-calldata "$DEPLOYER" "$POOL" "$CHECKOUT" "$EXPIRY_WINDOW_SECS" \
  --network sepolia | grep -oiE 'contract address: 0x[0-9a-f]+' | awk '{print $3}')
echo "STRK20 helper: $HELPER"

# 5. Authorize the helper in the escrow (enables the private path).
sncast --account "$ACCOUNT" invoke \
  --contract-address "$CHECKOUT" \
  --function set_helper --calldata "$HELPER" \
  --network sepolia

cat <<EOF

Done. Next: configure the Worker (via Composio Cloudflare naiam-global,
preserving D1/KV/secrets) and redeploy:
  CHECKOUT_CONTRACT_ADDRESS=$CHECKOUT
  STRK20_HELPER_ADDRESS=$HELPER   (if/when the Worker reads it)
  USDC_ADDRESS=$USDC
  BENEFICIARY_ADDRESS=<Ethan treasury, server-side secret only, never public>
Then verify /health, /pricing, /status show checkout configured,
create a 500-credit intent and pay exactly 5 USDC Sepolia to the
checkout contract with the intent hash. Mainnet stays disabled.
EOF
