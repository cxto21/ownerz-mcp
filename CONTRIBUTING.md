# Contributing to Ownerz

Thanks for helping make private agent tools inspectable. The project is
source-available under the Ownerz Source-Available License 1.0, not OSI open
source. By contributing, you grant the licensor the right to use, modify, and
relicense your contribution as part of Ownerz, including under commercial
licenses, as stated in the LICENSE.

## Ground rules

- **Commercial English** in code, comments, docs, and public copy.
- **Declare the privacy level of every tool.** A new tool ships with its
  manifest entry: price, content access, retention, transport, provider.
  Sandbox plaintext processing is never described as end-to-end encrypted.
- **No absolute claims.** No total anonymity, no full post-quantum
  security. Name the exact layer that provides a property.
- **Never log content.** File content, extracted text, API keys, wallet
  signatures, and private keys stay out of logs, errors, and tests.
  Test fixtures use synthetic data only.
- **Billing invariants are sacred.** Quote before charge; reserve, settle,
  or refund exactly once; idempotency keys are scoped to the account and
  reject changed input; no database transaction stays open during tool
  execution or RPC calls.
- **Never ask users for secrets.** No STRK20 viewing keys, wallet private
  keys, or Proton passwords — in code, docs, or support flows.
- **Original branding only.** Do not reinvent the Ownerz logo or butterfly.

## Contributing a tool (revenue share)

Third-party tools can be listed in the Ownerz catalog and earn a
revenue share: **80% creator / 20% Ownerz by default**, accrued in
microcredits per delivered job, claimable as credits or paid out via
escrow / private STRK20 payment link. The program is gated until a
tool is approved in writing; policy, review criteria, payout modes,
and creator obligations live in
[docs/tool-contributions.md](docs/tool-contributions.md).

To propose a tool, open an issue with
[docs/tool-submission-template.json](docs/tool-submission-template.json)
filled in completely: privacy level, plaintext access, retention,
provider and worst-case cost, price in credits, and the license of
every dependency. Third-party code never runs same-origin with
Ownerz; until a cross-origin sandbox exists, contributed tools ship
as reviewed modules in this repository or as local user-device tools.

## Development

```sh
npm ci
cp .dev.vars.example .dev.vars
cp wrangler.example.jsonc wrangler.jsonc
npm run db:migrate:local
npm run dev
```

Before opening a pull request:

```sh
npm run typecheck
npm test
npm run test:context
```

- Add or update tests for every behavior change, especially ledger,
  idempotency, mail-loop, and verification paths.
- Keep dependencies minimal and pinned; explain any new dependency in the
  PR description, including its license.
- Database changes go through a new numbered migration in `migrations/`;
  never edit a migration that has shipped.
- Do not commit `wrangler.jsonc`, `.dev.vars`, renders, or GLB binaries —
  they are gitignored for a reason. Blender scripts are source and belong
  in the repo; their output does not.

## Pull requests

- One concern per PR, with a plain-language summary of what changed and
  why.
- State the privacy and billing impact explicitly, even if it is "none".
- Security fixes: follow [SECURITY.md](SECURITY.md) first instead of
  opening a public PR with details.

## Issues

Bug reports need a reproduction with synthetic data, the tool or endpoint
involved, and the billing status you observed. Feature proposals should
say which privacy level the tool would run at and what it costs the
operator to run — free, credits, or premium follows from that.
