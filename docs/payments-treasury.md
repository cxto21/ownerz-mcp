# Payments and treasury configuration

Reference rate: **100 credits = 1 USDC = USD 1 reference; 1 credit = USD 0.01**.
Welcome 100 credits ($1.00) + trial 25 credits ($0.25) = 125 credits ($1.25).
Top-up packs: 500 credits / 5 USDC, 1,000 / 10 USDC, 5,000 / 50 USDC, custom from 100 credits.

## Where payments go

Current lab treasury: `0x074b…3cb0` (full public receiving address is shown in
`/health`, `/pricing`, `/status`, and every payment intent). Starknet top-up
payments go to `TREASURY_ADDRESS`, repeated in every payment intent before
the user pays. If it is empty, payments are disabled and no wallet receives
funds. Never invent or reuse an unrelated address.

The same Starknet address can receive on Sepolia testnet even if it is also
the founder mainnet address: network selection, not the address string,
determines where funds move. Ownerz currently enables **Sepolia testnet
top-ups only**. Mainnet payments remain disabled pending explicit founder
approval and legal review; do not send mainnet funds for Ownerz credits.

Recommended setup: a dedicated Starknet hot receiving treasury for intents,
periodic sweep to a cold wallet controlled by the founder, balance alerts,
and reconciliation by intent ID + exact amount + transaction hash.

ERC-8257 `creatorAddress` and x402 `payTo` are separate EVM addresses for
registry/distribution; they are not the Starknet treasury. Future marketplace
revenue splits (creator / Ownerz / referral) are not live and require separate
terms, escrow, tax, and refund design before activation.
