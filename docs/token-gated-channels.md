# Token-gated private channels (live on Sepolia)

Creator-chosen at channel creation, immutable, bound into
`config_hash` v4:

- `token_gate_mode`: `off` (default), `read_write` (clearance to read
  and write), or `public_read_write` (link holders read; only cleared
  members write). "Public" means link holders: messages stay
  end-to-end encrypted with the fragment key, so truly public reading
  without the link is impossible by design.
- `token_gate_threshold_strk`: integer shielded STRK, e.g. `200000`.
- `token_gate_recheck_seconds`: `3600`, `86400`, or `604800`.

Enforcement is server-side: posting requires a live clearance in
both gated modes; listing messages requires one in `read_write`.
Challenges (`POST /api/channels/<id>/gate/challenge`) bind channel +
member seat + threshold for 15 minutes and return ready-to-sign
STRK20 Wallet API actions. Verification
(`POST /api/channels/<id>/gate/verify`) checks the transaction
receipt for the anonymizer's `GateCleared` event (challenge felt +
exact threshold) exactly once per transaction.

## How clearance works

STRK20 has no "prove my shielded balance >= X" primitive in the
browser Wallet API, and Ownerz never asks for a viewing key (it
would expose the user's whole private history). Clearance therefore
mobilises capital: exactly the threshold leaves the member's
shielded notes, passes through the Ownerz gate anonymizer, and
returns to a shielded note in one atomic transaction
(withdraw -> open note -> `privacy_invoke` -> full-amount open-note
deposit back). The channel page drives this with the member's own
Ready/Xverse wallet; the wallet is never shown to other members.

Gate anonymizer (Starknet Sepolia, unaudited lab contract):
`0x01a44f2a436f2a94f83804447fa99b8ea71d611948e6dfd6a0e948b551e0194e`
(class `0x04ddedde5f158e86796ff3e7636b330f33e15c0a3330fe9f0268747409af3990`,
source `contracts/ownerz-checkout/src/gate.cairo`). Pool and STRK
token are pinned immutably in the constructor; only the pool may
call `privacy_invoke`; each challenge clears exactly once; the held
balance must equal the threshold exactly, so stray idle funds block
clearance until the owner rescues them instead of silently
subsidising a proof.

## Honest limits

- This is a **bearer** proof, not subject-bound: borrowed capital
  satisfies the gate, and with immediate return the same capital can
  clear many seats sequentially. Subject binding needs the pool
  `ComputeAndInvoke` action, which the Wallet API does not expose
  today; locking capital for the clearance period would be a
  stake with contract custody, a different product.
- Each clearance is a pool transaction with the flat pool fee
  (2 STRK shielded on Sepolia, on top of the threshold), so
  per-message re-proof is economically absurd. Recheck is periodic.
- The threshold, timing, and anonymizer interaction are public on
  chain. A distinctive threshold (e.g. 200,000 STRK) narrows the
  anonymity set. Total shielded balance, notes, and wallet are not
  disclosed to Ownerz or to channel members.
- On Sepolia, acquiring 200,000 shielded STRK from faucets is
  unrealistic; use small thresholds for testnet trials.
- STRK20 viewing keys/signatures are classical, not PQC.
- Sepolia only. Mainnet requires explicit approval and legal review.
