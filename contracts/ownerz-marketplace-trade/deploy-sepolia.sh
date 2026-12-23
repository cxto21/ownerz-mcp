#!/usr/bin/env bash
# Ownerz marketplace + trade escrows and STRK20 helpers — Starknet
# Sepolia deployment. Sepolia testnet only: the network is hardcoded
# and this script must never be pointed at mainnet. Mainnet requires
# the per-rail owner approval plus legal/audit gates in
# docs/mainnet-rails-checklist.md.
set -euo pipefail

export PATH="$HOME/.local/share/scarb-2.22.0/bin:$HOME/.local/share/snfoundry-0.65.0/bin:$HOME/.local/share/usc-2.12.0/bin:$PATH"
cd "$(dirname "$0")"
# Pinned toolchain only, fail closed.
for tool in scarb snforge sncast; do
  case "$(command -v "$tool" || true)" in
    "$HOME"/.local/share/*) ;;
    *) echo "Pinned $tool not found under ~/.local/share; aborting." >&2; exit 1 ;;
  esac
done
# Non-idempotent by design: every run declares/deploys NEW contracts.
echo "WARNING: this deploys new contracts every run (not idempotent)."

ACCOUNT="ownerz-sepolia-deployer"
DEPLOYER="0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148"
# Official STRK20 Sepolia privacy pool (strk20.starknet.io/docs/contract-addresses)
POOL="0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91"
# Circle native USDC on Starknet Sepolia (developers.circle.com)
USDC="0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343"
# STRK on Starknet Sepolia
STRK="0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d"
MARKET_HELPER_WINDOW=1209600 # 14 days
# Per-order / per-portion caps: 100,000 tokens in atomic units (u256 low high).
USDC_CAP_LOW=100000000000      # 100k USDC (6 decimals)
STRK_CAP_LOW=100000000000000000000000 # 100k STRK (18 decimals)

echo "Deployer: $DEPLOYER (Sepolia only)"
echo "Fund it first with Sepolia STRK for declare/deploy/wiring gas."
read -r -p "Type DEPLOY to continue: " CONFIRM
[ "$CONFIRM" = "DEPLOY" ] || { echo "Aborted."; exit 1; }

scarb build
snforge test

declare_contract() {
  local name="$1"
  local class
  class=$(sncast --account "$ACCOUNT" declare \
    --contract-name "$name" --network sepolia | tee /dev/stderr \
    | grep -oiE 'class hash: 0x[0-9a-f]+' | awk '{print $3}')
  [[ "$class" =~ ^0x[0-9a-fA-F]{1,64}$ ]] || { echo "Declare $name failed." >&2; exit 1; }
  echo "$class"
}

deploy_contract() {
  local class="$1"; shift
  local address
  address=$(sncast --account "$ACCOUNT" deploy \
    --class-hash "$class" --constructor-calldata "$@" \
    --network sepolia | tee /dev/stderr \
    | grep -oiE 'contract address: 0x[0-9a-f]+' | awk '{print $3}')
  [[ "$address" =~ ^0x[0-9a-fA-F]{1,64}$ ]] || { echo "Deploy $class failed." >&2; exit 1; }
  echo "$address"
}

invoke() {
  local contract="$1" function="$2"; shift 2
  sncast --account "$ACCOUNT" invoke \
    --contract-address "$contract" --function "$function" \
    --calldata "$@" --network sepolia
}

# 1. Declare all four contracts.
MARKET_ESCROW_CLASS=$(declare_contract OwnerzMarketplaceEscrow)
MARKET_HELPER_CLASS=$(declare_contract OwnerzMarketplaceHelper)
TRADE_ESCROW_CLASS=$(declare_contract OwnerzTradeEscrow)
TRADE_HELPER_CLASS=$(declare_contract OwnerzTradeHelper)
echo "Marketplace escrow class: $MARKET_ESCROW_CLASS"
echo "Marketplace helper class: $MARKET_HELPER_CLASS"
echo "Trade escrow class:       $TRADE_ESCROW_CLASS"
echo "Trade helper class:       $TRADE_HELPER_CLASS"

# 2. Deploy marketplace escrow: (owner, arbiter, fee_recipient).
#    Sepolia lab shortcut: deployer holds all three roles. Split keys
#    (multisig preferred) before any mainnet discussion.
MARKET_ESCROW=$(deploy_contract "$MARKET_ESCROW_CLASS" "$DEPLOYER" "$DEPLOYER" "$DEPLOYER")
echo "Marketplace escrow: $MARKET_ESCROW"

# 3. Deploy marketplace helper: (owner, pool, escrow, window).
MARKET_HELPER=$(deploy_contract "$MARKET_HELPER_CLASS" \
  "$DEPLOYER" "$POOL" "$MARKET_ESCROW" "$MARKET_HELPER_WINDOW")
echo "Marketplace helper: $MARKET_HELPER"

# 4. Wire marketplace: helper, token allowlist, per-token policies.
#    1/2/3 = USDC file/tool/founding, 11/12/13 = STRK equivalents.
invoke "$MARKET_ESCROW" set_helper "$MARKET_HELPER"
invoke "$MARKET_ESCROW" set_token_allowed "$USDC" 1
invoke "$MARKET_ESCROW" set_token_allowed "$STRK" 1
invoke "$MARKET_ESCROW" set_policy 1 210 172800 "$USDC_CAP_LOW" 0 1
invoke "$MARKET_ESCROW" set_policy 2 2000 604800 "$USDC_CAP_LOW" 0 1
invoke "$MARKET_ESCROW" set_policy 3 1500 604800 "$USDC_CAP_LOW" 0 1
invoke "$MARKET_ESCROW" set_policy 11 210 172800 "$STRK_CAP_LOW" 0 1
invoke "$MARKET_ESCROW" set_policy 12 2000 604800 "$STRK_CAP_LOW" 0 1
invoke "$MARKET_ESCROW" set_policy 13 1500 604800 "$STRK_CAP_LOW" 0 1

# 5. Deploy trade escrow: (owner, pool); trade helper: (owner, pool, escrow).
TRADE_ESCROW=$(deploy_contract "$TRADE_ESCROW_CLASS" "$DEPLOYER" "$POOL")
echo "Trade escrow: $TRADE_ESCROW"
TRADE_HELPER=$(deploy_contract "$TRADE_HELPER_CLASS" "$DEPLOYER" "$POOL" "$TRADE_ESCROW")
echo "Trade helper: $TRADE_HELPER"

# 6. Wire trade: helper + per-portion token caps (100k tokens).
invoke "$TRADE_ESCROW" set_helper "$TRADE_HELPER"
invoke "$TRADE_ESCROW" set_token_max_amount "$STRK" "$STRK_CAP_LOW" 0
invoke "$TRADE_ESCROW" set_token_max_amount "$USDC" "$USDC_CAP_LOW" 0

cat <<EOF

Done (Sepolia only, unaudited, not wired into the backend):
  MARKETPLACE_ESCROW=$MARKET_ESCROW
  MARKETPLACE_HELPER=$MARKET_HELPER
  TRADE_ESCROW=$TRADE_ESCROW
  TRADE_HELPER=$TRADE_HELPER
Record class hashes, addresses, tx hashes, and costs in
SEPOLIA_DEPLOYMENT.md, then verify reads (owner/arbiter/helper/
fee_recipient/paused, policies, token caps) before any use.
EOF
