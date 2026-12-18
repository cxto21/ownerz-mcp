# Payments (moved)

The treasury-wallet payment model is retired: no personal treasury address
is published or paid. Top-ups go to the Ownerz Checkout escrow contract on
Starknet Sepolia (pending deployment; payments disabled until configured),
with the beneficiary held server-side only.

See [payments-checkout.md](payments-checkout.md) for the intent commitment,
`PaymentReceived` verification, escrow release/refund rules, and the
operator checklist.
