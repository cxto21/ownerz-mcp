# Buyer policy, fee snapshot, Butterfly reputation

- Buyer policy (`POST /api/buyer-policy/evaluate`, MCP
  `evaluate_buyer_policy`): fail-closed caps per purchase, per tool,
  per creator and per UTC day, plus allow/deny lists and a validity
  window. Evaluation is free and charges nothing; callers persist
  usage transactionally around the actual purchase.
- Marketplace orders expose an immutable `fee_snapshot` at order
  creation: `gross_atomic`, `fee_atomic`, `net_atomic`, `fee_bps`
  (210 = 2.1%), currency and percents. Sepolia CheckoutV3 enforces
  the split on-chain at `execute_split`; mainnet marketplace orders
  remain gated.
- Butterfly reputation (`POST /api/butterfly/reputation`, MCP
  `butterfly_reputation`) scores settled signed receipts supplied by
  the caller, who must verify signatures first. Anti-Sybil caps per
  buyer/tool/day, diversity and longevity requirements, refund and
  dispute penalties. Score 0-1000 with tier and confidence.
- Tool surfaces (catalog, OpenAPI `x-payment-info`, agent-card
  skills, ERC-8257 pricing, quote fields) project from the single
  tool manifest in `src/tool-projections.ts`; drift is a test
  failure. x402 is declared not live on every surface.
