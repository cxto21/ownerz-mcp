# Ownerz Private Agent — BYO Lumo, local first

Status: **catalog tool `private_agent`** with its own workspace subroute
`/agent` (sidebar entry; the old `/app?tool=private_agent` popup deep link
redirects there), remote Worker runtime, plus the bounded local agent in
`context-agent/` (`bin/ownerz-agent.mjs`). Past sessions are stored only
in the browser (localStorage, max 20, deletable on the page), never on
Ownerz servers; the Lumo session key is never stored anywhere.
The chat is a chat session (message history, composer, typing
state, visible tool chips, compact model/credit-cap selectors, and a
collapsed Connect Lumo wizard): sending a message builds the exact
local session command (`context-agent/bin/ownerz-agent.mjs --chat`,
history bounded to the last 20 messages in memory on the device, an
optional first turn carried as the conversation transcript), and the
user can paste the agent reply back into the thread. It links to
https://proton.me/lumo/api (add credits, API keys tab, key shown once;
eligible plan required), explains keeping the key on the device (Proton
Pass CLI `pass://` injection or `LUMO_API_KEY`), with a copy button on every session command. It never asks for the key: Proton's API docs say never to
put it in client-side code, and the Lumo API sends no CORS headers for
browser calls (checked 2026-12-21), so a browser-direct run is not
offered. Nothing here spends money or creates accounts: the user brings
their own Lumo API key.

## Browser chat runtime (2026-12-21 pivot)

Copying a local command is not a chat, so /agent is a real chat
session usable from the browser: `POST /api/private-agent/chat`
(authenticated, rate-limited, bounded body) runs the bounded Lumo loop
in the Worker with Ownerz tools preconnected (catalog search free;
allowlisted hosted tools quoted first under the user's credit cap;
trace returned and shown as chips). `GET /api/private-agent/status`
reports the mode honestly.

Two key modes: **session key** (default; user's own key in tab memory,
sent per message over TLS, never stored or logged, user pays Proton,
0 inference credits) and **Ownerz key** (gated on the `LUMO_API_KEY`
Worker secret, not set; setting it is a spend decision. When on,
inference reserves 15 credits Lite / 75 Max and settles on reported
usage at a declared 2x markup, refunding the difference). The local
agent below remains the zero-custody path.

### Session-key leak audit (2026-12-21)

A session key is a bearer credential, so every path it could escape
through is closed and tested (`tests/private-agent-key-leak.test.ts`):
exact-value plus bearer/field redaction (`src/secret-redaction.ts`) on
provider errors, model answers, tool arguments and results, error
responses, and structured Worker logs; a key pasted into chat text is
stripped before the prompt reaches Proton, any tool, or any stored job
result (jobs store input/output hashes and a 1-hour encrypted result,
receipts hashes only, export excludes keys, no analytics). In the
browser the key lives only in a closure, the DOM field clears once
captured, nothing goes to web storage or the URL, and switching tools,
closing the modal, or leaving the page wipes it — so other tools in
the same page (Ownerz Node, CDN imports, framed previews; responsive
frames no longer get `allow-same-origin`) cannot read it. Residual
risk, stated plainly: a browser extension or a compromised device can
read anything typed, and the key transits Worker memory per message;
the local agent remains the zero-custody path.

## The key-custody decision

A hosted "paste your Lumo key, we encrypt it with ML-KEM" flow was
rejected. If Ownerz can decrypt the envelope to call Lumo, Ownerz holds a
plaintext-equivalent secret and becomes its custodian; the envelope only
protects the database at rest, not the user from Ownerz. If only the user
can decrypt it, the server cannot run the agent at all. Either way the
honest product is the same: **the key never leaves the user's device**.

- The key is read from the local environment (`LUMO_API_KEY`), ideally
  injected by Proton Pass CLI (`pass://vault/item/field`), and sent only
  to `https://lumo-api.proton.me/v1` from the user's machine.
- Ownerz never receives, stores, or logs it. Errors never echo it.
- Lumo API access requires an eligible Proton plan (Lumo Ultra, Visionary,
  or a Lumo business plan) and prepaid credits; that billing relationship
  is between the user and Proton. Models: `lumo-lite`
  (USD 0.25 / 1M input, USD 1.00 / 1M output) and `lumo-max`
  (USD 1.50 / USD 5.00), OpenAI-compatible chat completions with tool
  calling. Verify prices before quoting them to anyone.

## What the MVP does

One precise task per run, with hard bounds enforced before any spend:

| Bound | Value |
| --- | --- |
| Task size | 8,000 characters |
| Steps | 6 max |
| Tool calls | 4 max |
| Output tokens per step | 1,024 |
| Skills | 8 files, 16 KiB each, 64 KiB total |
| Timeout per request | 60 s |

Tools are a fixed allowlist: local `context_search` / `context_pack` over
the user's Private Brain vault (free, on-device), and optionally hosted
Ownerz tools (`detect_pii`, `secret_scan`, `json_validate_repair`,
`redact_pii`, `summarize`). Paid tools are off by default; enabling them
requires `--allow-paid-tools` plus an explicit `--max-credits` cap, and
each call is quoted via `/api/quote` first and refused if it would exceed
the cap. No shell, no file writes, no arbitrary network, no subagents.

Tokenomics: the user pays Proton directly for Lumo tokens (a bounded run
is roughly 2k input + up to 6k output tokens worst case, about
USD 0.007 on Lite), so Ownerz carries no inference cost and cannot lose
money on inference. Ownerz earns only on the hosted tools the agent
chooses to run, already priced quote-before-charge, plus future hosted
skill storage (below). A local run with no paid tools costs Ownerz
nothing and is free; that is the acquisition wedge, not a leak.

## Verified against official Proton docs (2026-12-21)

| Question | Verified answer |
| --- | --- |
| API auth | `Authorization: Bearer <key>` on every request to `https://lumo-api.proton.me/v1/chat/completions`; keys belong to the account, shown once at creation on the API page in Lumo. Proton: "Never put API keys in client-side code. Use environment variables, and a server-side proxy in production." (developer.proton.me/lumo-api/reference/authentication) |
| Key creation | In Lumo, open the API page, add credits (Manage balance), API keys tab, create key, copy it before leaving. Proton suggests holding it in Proton Pass and injecting with `pass-cli run`. (proton.me/support/lumo-api-get-started) Connect link used in the popup: https://proton.me/lumo/api |
| Plans | Lumo Ultra, Lumo business plans (Professional, Workspace Premium), or Proton Visionary. Lumo Plus does not include the API. Prepaid token credits on top. |
| U2L encryption | Documented for **Lumo Code only**: it encrypts every request on the computer for Lumo's inference servers (user-to-Lumo; not end-to-end, the model reads the request; `--no-u2l` disables for debugging). No U2L is documented for the raw Lumo API, so Ownerz's local agent over the raw API claims TLS transport only, never U2L. |
| CORS / browser | The API returns no `Access-Control-Allow-Origin` for cross-origin browser calls (preflight checked 2026-12-21 from the Ownerz origin), consistent with Proton's no-client-side-keys rule. The web app therefore never asks for or sends the key. |
| Privacy mode masking | Lumo Code feature (`lumo --privacy`, `LUMO_PRIVACY=1`, `/privacy on`): masks emails, phones, cards, IBANs, SSNs, IPs, and common credentials on the computer before any request, including U2L ones. Not a raw-API feature; Ownerz's local loop does not claim it (use `detect_pii`/`redact_pii` tools instead). |
| Session sync | Lumo Code signed-in sessions save to the account with zero-access encryption; `lumo --no-sync` or `LUMO_NO_SYNC=1` keeps them local, and sessions run with `LUMO_API_KEY` are never saved to the account. Local session files under `~/.lumo/` are plaintext on disk. The raw API has no session sync concept. |

## Chat with fx + Ownerz MCP preconnected

fx (Vercel Labs, Apache-2.0) is a terminal agent with MCP support and
custom OpenAI-compatible model connections, so the chat shape is: Lumo as
the model, Ownerz tools over MCP, keys only in the local environment.

`~/.fx/settings.json` (top level):

```json
{
  "provider": "lumo",
  "providers": {
    "lumo": {
      "protocol": "openai-chat-completions",
      "base_url": "https://lumo-api.proton.me/v1",
      "auth": { "type": "bearer", "env": "LUMO_API_KEY" },
      "model_defaults": { "max_output_tokens": 1024, "supports_tool_use": true }
    }
  },
  "models": { "lumo": "lumo-lite" }
}
```

Then `fx provider lumo`, connect Ownerz once inside fx with
`/mcp add ownerz https://ownerz.naiamstudio.com/mcp` (browser sign-in;
Ownerz OAuth consent sets scopes and a spend cap), or headless via
`~/.fx/mcp.json`:

```json
{ "mcpServers": { "ownerz": { "type": "http",
  "url": "https://ownerz.naiamstudio.com/mcp",
  "bearer_token_env": "OWNERZ_API_KEY" } } }
```

Run `fx` and chat; fx discovers Ownerz tools as it works, its permission
rules still apply, and Ownerz quotes before charging credits. Bounds:
fx session limits are the user's; Ownerz-side spend is bounded by the
OAuth consent cap or the API key cap, and Lumo tokens are billed by
Proton to the user's own key. The bounded one-task loop above remains
the default for precise tasks with hard step/tool caps.

## Proton MCP: what officially exists

Checked 2026-12-21: Proton publishes no standalone official Proton MCP
server. What exists is inside Lumo Code: its MCP catalog includes
**Proton Mail** (`lumo mcp add proton-mail`), which reads and sends mail
through Proton Mail Bridge on the user's machine (Bridge credentials,
not the Proton password; send asks first in `ask` mode). Ownerz connects
to Lumo Code the same way as any remote MCP server:
`lumo mcp add ownerz https://ownerz.naiamstudio.com/mcp`, or an
`~/.lumo/mcp.json` remote entry with that URL. Third-party "Proton MCP"
servers exist but are unofficial; Ownerz does not recommend handing them
Proton credentials. Guide: https://developer.proton.me/lumo-code/guides/mcp

## Lumo Code and private repositories

For coding work in a private repository, Proton's own terminal agent may
fit better than this bounded loop: Lumo Code encrypts requests on the
computer for Lumo's inference servers (user-to-Lumo encryption, not
end-to-end: the model still reads the request), stays inside the project
folder, can mask personal data before sending (`lumo --privacy`), and
sessions run with an API key are never saved to the account. Guide:
https://developer.proton.me/lumo-code/guides/private-repositories

## fx / libfx

fx (Vercel Labs) is Apache-2.0, model-agnostic, and embeddable via
`libfx` on npm (v0.0.21, experimental 0.0.x, ~12 MB unpacked, native
addon plus Wasm builds). Its custom-provider support speaks OpenAI Chat
Completions, so Lumo plugs in as `{ name: "lumo", baseUrl:
"https://lumo-api.proton.me/v1" }` with the key supplied through the
`credentials` callback; per fx docs the key is added in JavaScript just
before the request, never reaches the engine, and is never written to a
saved session. libfx also has MCP and skills adapters, which map cleanly
onto the Ownerz MCP server and user `SKILL.md` files.

Decision: **optional, user-installed, not bundled.** `--libfx` dynamically
imports a locally installed `libfx`; Ownerz ships no native addon and
takes no supply-chain dependency on an experimental package. The built-in
bounded loop is the default because its caps are ours to enforce. Revisit
bundling when libfx leaves 0.0.x; keep the Apache-2.0 attribution in
`THIRD_PARTY_NOTICES.md` if it ever ships in the repo.

## User skills, PQC-encrypted in the account (next, designed not built)

Local `SKILL.md` files work today. Hosted sync, when built, is
ciphertext-only and small enough to avoid paid storage:

- Client generates a hybrid ML-KEM-768 + X25519 keypair; the private key
  stays on the device (optionally passphrase-wrapped). The server stores
  only the public key and ciphertext.
- Each skill is AES-256-GCM encrypted client-side; the data key is
  wrapped to the user's public key with a versioned envelope. Ownerz
  cannot read skills, and a database leak exposes ciphertext only.
- Caps: 20 skills per account, 16 KiB ciphertext each, 256 KiB total —
  D1 rows, no R2, no paid storage. Priced like hosted memory: credits by
  size × retention, quoted before charge, so storage is never a loss.
- Skills are instructions only. A synced skill can never grant tools,
  network, or budget; the allowlist and caps above always win. This is
  the prompt-injection boundary.

## GitHub export (later)

Two paths, local first: (1) the local agent writes artifacts/skills into
a folder the user pushes with their own `gh`/git auth — Ownerz holds no
GitHub token at all; (2) hosted, a GitHub App with contents-write on
selected repositories only, short-lived installation tokens, export as a
pull request, never a direct push to a default branch. No personal access
tokens stored, ever. Path 2 needs its own approval and legal/ToS check.

## Remote runtime on Cloudflare Workers (evaluated, gated)

A remote harness is feasible and is the natural "Ownerz as connection
medium": a local agent or MCP client submits one precise task, Ownerz
runs bounded steps remotely, delegates subtasks in parallel, and returns
a signed receipt. But it changes the key model, and that must be said
plainly:

- **Remote means Ownerz's Lumo key, not the user's.** Sending a BYO key
  to a Worker — even per-task, even ML-KEM-wrapped — puts a
  plaintext-equivalent secret in Ownerz's runtime. Workers offer no
  confidential-compute attestation to prove otherwise. So the remote
  product is: Ownerz holds one Lumo API key (Worker secret), users need
  no Proton plan, prompts are plaintext at Ownerz and at Proton
  (declared processor), and users pay Ownerz credits. The local BYO mode
  above remains the private path. Never blur the two in copy.

### Shape

- **Own TypeScript loop, one step per invocation.** Each step is a Queue
  consumer message or a Durable Object alarm turn: call Lumo, run at most
  one allowlisted tool, persist state, enqueue the next step. Waiting on
  `fetch()` does not count as CPU time, which is what makes this viable
  at all on the free tier.
- **Durable Object per run** (SQLite-backed, available on Free): run
  state, step counter, credit reservation, child-run join, result with
  TTL. WebSocket hibernation or polling for progress; SSE if streaming.
- **Parallel delegation:** fan-out to at most 4 child runs via Queues,
  each with its own reservation drawn from the parent's cap; the parent
  DO joins results. Six simultaneous outbound connections per invocation
  is the hard ceiling on free and paid alike.
- **libfx WASM in a Worker: not now.** `fx-core.wasm` is 2.18 MB
  (0.94 MB gzip) and fits the 64 MiB Worker size limit, but the browser
  build loads its `.wasm` as a bundler asset URL and needs JSPI; Workers
  require precompiled Wasm modules and cap startup at 1 second, and
  instantiating a 2 MB module inside a 10 ms free-tier CPU budget is not
  credible. It needs a spike before any promise. The TS loop reuses the
  same bounds as the local MVP and is ours to meter.

### Free-tier math (checked 2026-12-21, verify before building)

| Limit | Free | Consequence |
| --- | --- | --- |
| CPU per invocation | 10 ms | Step-per-invocation is mandatory; auth + JSON + D1 per step must be measured, consistent overruns terminate with error 1102 |
| Subrequests | 50 external / 1,000 internal | 6 Lumo calls + 4 tools + D1 fits easily |
| Requests | 100,000/day | ~10k runs/day at ~10 invocations each |
| Durable Objects | 100k requests/day, 13,000 GB-s/day | A run waiting ~10 s on Lumo at 128 MB bills ~1.28 GB-s of duration: ~10k runs/day |
| Queues | 10,000 operations/day (~3,333 messages) | The real free bottleneck: ~500 six-step runs/day if every step is a message |
| Memory | 128 MB per isolate | Fine for bounded JSON state |

So a free prototype works for hundreds of precise runs a day, with
Queues as the ceiling. Workers Paid (USD 5/month, Ethan's explicit
decision, not assumed) raises CPU to 30 s default and Queues/DO to
monthly allowances that make this a non-issue. Design for step-per-
invocation either way; it is also the crash-recovery story.

### Sandboxing untrusted skills

- Instruction skills (`SKILL.md`) are prompt text only. They can never
  grant tools, network, or budget; the allowlist and caps win. This is
  the prompt-injection boundary and it is enforced in code, not copy.
- Executable skills are never `eval`ed in the main Worker. The only
  credible sandbox is Cloudflare Dynamic Workers (V8 isolates,
  `globalOutbound: null`, capability bindings only) — **Workers Paid
  only**, USD 0.002 per unique worker per day above 1,000/month plus
  standard request/CPU rates. Until Paid is approved, executable skills
  stay local. Containers are overkill for precise tasks.

### Billing per task

Reserve worst case, settle actual, refund the difference — the existing
Ownerz pattern. Worst case is computable before the first call because
every bound is fixed: task 8k chars, skills 64 KiB, 6 steps, 1,024
output tokens per step.

- Lite tier: worst case ≈ 30k input + 6k output tokens ≈ USD 0.014 of
  Lumo cost. Reserve **15 credits**, settle on reported usage at a
  declared markup, refund the rest. Typical short runs settle at
  3–6 credits.
- Max tier: same bounds ≈ USD 0.075. Reserve **75 credits**.
- Hosted tools called during the run are quoted and charged separately
  under the same parent cap; child runs draw from the parent reservation,
  never beyond it. A run that hits any cap stops and refunds unspent
  reservation; it never silently continues.
- Free-tier infrastructure cost per run is effectively zero until the
  Queues ceiling; on Paid, per-run platform cost is fractions of a cent
  (requests + CPU ms + DO duration), covered by the markup above. The
  margin risk is Lumo price changes, handled by quoting from a versioned
  price table, not constants buried in code.

## Honest limits

- Lumo inference sees the prompt plaintext at Proton; that is Proton's
  declared privacy model, not end-to-end encryption by Ownerz, and Lumo
  has no announced PQC layer. Transport is TLS; hybrid X25519MLKEM768
  depends on what the endpoints negotiate.
- Vault chunks the agent retrieves are sent to Lumo as context. That is
  the user's explicit choice per run; the vault itself never uploads.
- No real Lumo call has been made from this MVP yet (no key, no spend).
  Tests mock the provider. First real run needs a user with an eligible
  Proton plan.

## Other Proton tools on the same connection (checked 2026-12-21)

| Product | Credential | Same Lumo key? | Ownerz shape |
| --- | --- | --- | --- |
| Lumo API | Bearer API key, prepaid balance | — | `private_agent` chat |
| Translate API | Bearer, **same key and same balance** as Lumo API; 5 balance credits per million characters | **Yes** | `proton_translate` tool, `POST /api/proton-translate`, session-key or gated Ownerz-key mode |
| Pass CLI | Web login, or scoped personal access token / agent token (vault/item grants, viewer/editor/manager, mandatory expiry, 2-hour sessions, audit log with stated reason for agents) | No | Local only: inject the user's Lumo key via `pass://`; a Pass token is never accepted by the Worker |
| Drive CLI / SDK | Browser sign-in session (UID, access/refresh tokens, key password) in the OS keychain or `pass` | No | Local only (Private Brain); session never reaches the Worker |
| Lumo Code | Account sign-in or `LUMO_API_KEY` | Key yes, for its models | User's terminal; Ownerz connects as an MCP server |

Sources: developer.proton.me Translate get-started ("The same key works
for the Lumo API and the Translate API"), Pass CLI `pat`/`agent`
reference, Drive CLI auth-login reference.

## Custody assessment: session key with user authorization

Ethan's question, answered plainly: is it a big problem to be
"custodians" if the user authorizes it and Ownerz never stores the key?

- **Technically**, a session key is transient custody, not storage
  custody: the key exists in tab memory and Worker memory per request,
  is never persisted, logged, or exported, and every output path is
  secret-redacted and tested. The residual risks are a compromised
  device/extension (user's side) and a Worker compromise or bug during
  the request window (Ownerz's side). That second risk is exactly why
  the leak audit and redaction tests exist, and why the local agent
  remains the zero-custody path.
- **Legally** (not legal advice; validate before commercial launch):
  this is not custody of funds or assets, so financial-custody regimes
  (e.g. Argentine PSAV/CNV for third-party funds) do not attach to the
  key itself. What attaches is ordinary processor liability: with the
  user's explicit, informed authorization, disclosed scope (per-request
  use, no storage), and reasonable security, handling a credential in
  transit is a standard SaaS pattern. Exposure comes from negligence
  (leaking it through logs/errors), from exceeding the authorized
  scope (storing or reusing it), or from marketing claims that deny
  the transit ("never touches our servers" would be false in session
  mode and is not claimed). Consent does not waive negligence.
- **By credential type the answer changes.** A Lumo/Translate key only
  spends prepaid AI credits: bounded, revocable, low blast radius. A
  Pass agent token can read granted secrets: scoped and audited by
  Proton, but still never accepted server-side. A Drive session unlocks
  the whole Drive: never accepted, local only. The rule is proportional:
  accept in transit only credentials whose misuse is bounded and
  revocable, with consent and disclosure; never accept account-unlocking
  sessions.

## Multi-provider BYOK + Secret Storage (2026-12-24)

No new server. Standard chosen: the OpenAI Chat Completions wire
format as the de facto interchange surface (the same surface Vercel
AI SDK `createOpenAICompatible`, LiteLLM, OpenRouter and AnythingLLM
normalize to), a declarative provider registry in the models.dev
shape (fixed allowlisted base URLs, adapter, auth header, key link,
privacy tier, curated models + live `/models` discovery, tool-calling
labels, pricing unknown = null), and native adapters only where the
compatibility layer is not production-grade (Anthropic Messages,
Gemini generateContent with thoughtSignature round-trip).

Why not embed the libraries: AnythingLLM (MIT) is a
frontend + Express + collector + vector-DB monorepo that persists
keys server-side; LiteLLM is a Python SDK/proxy gateway with its own
key store; both need a server process. Vercel AI SDK (Apache-2.0) and
LangChain.js (MIT) run in browsers, but measured one-call bundles are
~208 KB gzip (`ai` + one provider package) and ~356-505 KB gzip
(LangChain.js) against a few KB for the zero-dependency wire-format
adapters here, and every provider package is supply-chain surface.
The AI SDK provider-spec shape is followed; its code is not shipped.

Transport per provider (CORS evidence in
`src/private-agent-providers.ts`): direct browser calls with the
user's own tab-memory key for OpenRouter, OpenAI, Anthropic (with
`anthropic-dangerous-direct-browser-access`, the documented BYOK
path), Gemini, Groq, DeepSeek, Mistral and xAI, so Ownerz never sees
key or prompt and the Worker refuses those keys outright. The
official SDKs gate this behind `dangerouslyAllowBrowser` because
shipped keys leak; here the key is the user's own, pasted per tab,
never in our bundle, wiped on provider switch/lock/page leave.
Proton Lumo (official guidance: server-only, no third-party CORS)
and Xiaomi MiMo (CORS unverified) use the existing Worker as a thin
stateless proxy: one bounded request forwarded, key in memory only,
never stored or logged. No custom base URL in hosted mode (SSRF +
key exfiltration); Ollama/LM Studio stay in the local plane.
Browser-direct tool calls execute via `POST /api/private-agent/tool`
with the same allowlist, quote, cap and receipts; model discovery
runs direct for direct providers and via
`POST /api/private-agent/models` for thin-proxy providers, always
falling back to the curated list labeled as such.

Secret Storage (opt-in): a provider key/profile, channel access or
agent profile can be sealed in the browser to the account ML-KEM-768
recovery key (Secret Vault envelope: ML-KEM-768 + AES-256-GCM +
HKDF-SHA-512, the same envelope channel wallet recovery uses) and
stored ciphertext-only (`secret_storage_items`, migration 0062),
priced size x retention with an exact quote before charge,
extendable in the Expiry Center, deleted at expiry. Unlock happens
only in the browser after the wallet signs the recovery message;
the decrypted key returns to tab memory and is wiped on switch,
lock, or page leave. Honest layers: TLS hybrid X25519MLKEM768 where
the client negotiates it, envelope PQC, wallet signature classical;
the provider still sees prompt and key account when the key is used.
Seeds and wallet private keys are refused by attestation, label
policy and client payload check. Rotating or deleting the recovery
key orphans/deletes Secret Storage items with the channel envelopes.
