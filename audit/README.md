# Ownerz audit units

Source-available audit slices: read the core contract once, then one
unit. Contract and migration plan: `docs/audit-modularity.md`.
Declarations: `audit/units.json`. Closures and hashes are generated,
never hand-maintained.

```bash
node scripts/audit-bundle.mjs --list
node scripts/audit-bundle.mjs --tool chinchon_scorekeeper
node scripts/audit-bundle.mjs --tool pdf_to_text --format json
node scripts/audit-bundle.mjs --tool transcribe_video
node scripts/audit-bundle.mjs --tool private_channels --out /tmp/private-channels-audit.md
node scripts/audit-bundle.mjs --tool payment_links
npm run check:audit-boundaries
node scripts/audit-bundle.mjs --metrics
```

| Unit | Kind | Risk | Why it is in the first set |
| --- | --- | --- | --- |
| `chinchon_scorekeeper` | local-tool | low | Local game that must have near-zero server closure; currently declares phase-1 debt because `pageShell` lives in payment code. |
| `pdf_to_text` | hosted-tool | medium | The target shape for a hosted tool: small closure, one parser dependency. |
| `transcribe_video` | hosted-tool | high | Small closure, high risk: egress, provider plaintext, metered cost, core preflight debt. |
| `private_channels` | stateful-surface | critical | Ciphertext storage, member access, recovery, token gate, declared dependency on payment links. |
| `payment_links` | stateful-surface | critical | Money movement, escrow verification, wallet signatures; also owns the page shell debt. |

Adding a unit: declare entry files, tests, docs, migrations,
capabilities from the fixed vocabulary, data flow, trust boundary and
unit dependencies in `audit/units.json`, then run
`npm run check:audit-boundaries`. Undeclared cross-unit imports, local
tools reaching core/money, core importing a tool, and ui-shell
importing core/money/tools fail CI unless recorded as exact known debt
with rule, via, reason and phase.

Each unit also declares target deployment domain/isolation tier,
CI-enforced slice budget and a layer-by-layer PQC profile. See
`docs/audit-modularity.md` for the hybrid strategy and sign-off
invalidation rules.
