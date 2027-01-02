# Soulbound badges

Event attendance / credential badges claimable from a link.
Sepolia creation is open. Mainnet creation opens with
badge v2 and signed issuer terms in the staged rollout.
Existing badges keep claim and verify paths on both networks.
See `docs/deployment-truth.md`. Contract design and record:
`contracts/ownerz-soulbound/README.md`.

- Web: the **Soulbound badges** tool card in the `/app` catalog (create, QR, list inline in the tool workspace); `/badges` stays as a direct route, `/claim/<id>` (public claim page
  with wallet connect, one-per-wallet check, ownership verifier).
- HTTP: `POST/GET /api/soulbound-badges`, `GET /api/claim/<id>`,
  `POST /api/claim/<id>/verify`, `POST /api/claim/<id>/record`.
- MCP: `create_soulbound_badge`, `list_soulbound_badges`,
  `verify_soulbound_badge`. One MCP connection can therefore run tools,
  create payment links, and issue attendance badges.
- Caps: max 10,000 claims per badge, 20 active badges per account,
  claim window 1 hour to 365 days. Claimants pay their own gas; badge
  creation costs no credits in the lab.
- Public badge: claiming links wallet and event on-chain. Private
  STRK20 variant is a separate, later design (bearer pass, not strict
  soulbound) and is not claimed here.
