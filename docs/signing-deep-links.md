# Signing deep links for MCP agents

Ownerz is non-custodial: an agent never signs for the user. When an
action needs the user's own wallet, the agent creates a signing deep
link and sends the user the `sign_url`. The user opens it, checks
network and exact amount, and signs in their own wallet. The agent
polls status until `completed` or `expired`.

## Which actions get a sign_url

Only on-chain wallet actions:

| Action | Tool | Target |
| --- | --- | --- |
| `topup` | top-up | home top-up, credits prefilled |
| `payment_link_pay` | `payment_links` | `/pay/<id>` |
| `paid_file_unlock_pay` | `paid_file_unlock` | `/unlock/<id>` |
| `soulbound_claim` | `soulbound_badges` | `/claim/<id>` |
| `token_gate_clear` | `private_channels` | full channel link pasted on the sign page |
| `privacy_bridge` | `privacy_bridge` | bridge popup, amount prefilled |

Audit baseline: 13 tools need no signature, 23 need only a
session/API key, and 7 on-chain actions (the six above plus top-up)
need a wallet signature. Session/API-key and no-sign tools must not
create signing links; the server rejects them.

## Flow

1. Agent (MCP `create_sign_url`, or HTTP `POST /api/sign-intents`)
   sends `action`, plus `target_id` for existing objects or `amount`
   for top-up/bridge. Network comes from the credential, never from
   the request body.
2. Response: `sign_url`, `sign_intent_id`, network, amount label,
   `expires_at` (15 minutes), and poll instructions.
3. User opens `sign_url`: action, network (mainnet is labeled real
   money), and amount are shown before continuing to the existing
   pay/claim/bridge page, which re-quotes and re-checks everything
   before the wallet signs. For `token_gate_clear`, the agent must
   also send the full private channel link with its `#k=` fragment,
   separately: the sign URL cannot carry the channel secret, and a
   bare `/channel/<id>` address cannot join or show the gate. The
   sign page asks the user to paste that full link, validates it is
   the same channel, and only then opens it; inside, **Clear token
   gate** is the button that prompts the wallet. Clearance needs the
   shielded threshold plus the shielded pool fee; public balance
   does not count.
4. Agent polls MCP `get_sign_intent_status` or
   `GET /api/sign-intents/<id>`: `pending`, `completed`, or `expired`.
5. Completion is recorded once via
   `POST /api/sign-intents/<id>/complete` with an optional
   `result_ref` (transaction hash or id). Replay is rejected.

## Safety

- The URL carries only an unguessable intent id. No secret, signature,
  viewing key, private key, or trusted amount travels in it.
- Tool, action, network, amount label, and target path are stored
  server-side; the target page never trusts URL parameters for money.
- Intents expire in 15 minutes and complete exactly once. An expired
  link needs a fresh `create_sign_url`; never re-sign an old one.
- At most 20 pending intents per account.
- Wallet signatures remain classical, not PQC. Say so per layer.
