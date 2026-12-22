# DevOps: CI/CD, versions, tokens

Why this exists: deploys used to be manual uploads through an
automation gateway (bundle payload limits, re-minified bundles), a
dashboard secret save once rolled the live Worker back a version,
and version numbers drifted between files. The fix is boring on
purpose: config as code, one version source, deploys from GitHub
Actions with a least-privilege Cloudflare token.

## Config as code

`wrangler.jsonc` is committed. It holds bindings (D1/KV IDs, AI,
Images, Browser), public vars, the `ownerz.naiamstudio.com/*`
route, cron, and pinned compatibility date/flags. IDs and public
contract addresses are identifiers, not secrets.

Secrets are never in the repo, only their names: `BENEFICIARY_ADDRESS`,
`RECEIPT_PRIVATE_KEY_JWK`, `RESULT_ENCRYPTION_KEY`,
`TURNSTILE_SECRET_KEY`, `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_WEBHOOK_SECRET`, `OWNERZ_OPERATOR_TOKEN`, `LUMO_API_KEY`
(gated). They live as Worker secrets in the Cloudflare dashboard.
`keep_vars: true` means a deploy does not wipe dashboard vars, and
`wrangler deploy` never deletes secrets. Forks copy
`wrangler.example.jsonc` and replace every ID/address with their own.

Rule learned the hard way: after saving a secret/variable in the
dashboard, check `/health` version. A dashboard save can deploy an
older version; if it does, redeploy from CI.

## Versioning and tags

`package.json` version is the single source. `npm run check:version`
fails CI if `src/index.ts` VERSION, `package-lock.json`, or a git
tag disagree. Release flow:

1. Bump version in `package.json`, `package-lock.json`,
   `src/index.ts` in the same commit. Add a `CHANGELOG.md` entry.
2. Push, CI green.
3. Tag `vX.Y.Z` exactly equal to the package version and push the
   tag, or run the Deploy workflow manually.
4. Approve the `production` environment deployment in GitHub.
5. Smoke step verifies `/health` reports the new version and key
   routes return 200 on ownerz.naiamstudio.com.

No autodeploy on `main` until the owner explicitly approves it.

## Deploy workflow

`.github/workflows/deploy.yml`: manual dispatch or `v*` tag only,
`production` environment, one deploy at a time
(`cancel-in-progress: false`), actions pinned by SHA, `npm ci`,
version/supply-chain/privacy gates, typecheck, full suite, bundle
size budget (gzip under the 3 MiB free-plan limit), `wrangler
deploy`, post-deploy smoke. On failure it prints rollback
instructions; rollback is manual (`npx wrangler rollback`) and
never automatic.

Migrations (`.github/workflows/migrate.yml`) are a separate manual
workflow with typed confirmation, a D1 backup export artifact
before applying, and their own token. Deploy never migrates.

Preview/staging: `env.preview` in `wrangler.jsonc` is a free
workers.dev-only Worker design. Before first use, create separate
preview D1/KV and put their IDs in that env block; never share
production D1/KV. Deploy with `wrangler deploy --env preview`.

## Owner runbook: Cloudflare tokens (5 minutes, once)

Create two custom tokens in the Cloudflare dashboard of the
naiam.founders account: My Profile > API Tokens > Create Token >
Create Custom Token. Never paste token values into chat or the repo.

Deploy token `ownerz-github-deploy` (steady-state redeploy of
existing resources):

- Account / Workers Scripts / Edit
- Account / Workers KV Storage / Edit (KV binding check on deploy)
- Account / Account Settings / Read
- Zone / Workers Routes / Edit, Zone Resources: only
  naiamstudio.com (route is declared in wrangler.jsonc)
- Account Resources: only the naiam.founders account
- TTL: 90 days, calendar reminder to rotate

Migrations token `ownerz-github-migrations` (separate, used rarely):

- Account / D1 / Edit
- Account / Account Settings / Read
- Account Resources: only the naiam.founders account
- TTL: 90 days

If a deploy fails with code 10000 on a binding path, the token is
missing that binding's Edit permission; add exactly that one row.
Do not use the "Edit Cloudflare Workers" template blindly (it is
broader than needed and still omits some bindings) and never use a
Global API Key in CI.

GitHub side, repo `cxto21/ownerz-mcp`:

1. Settings > Environments > New environment `production`.
   Add yourself as required reviewer. Deployment branches/tags:
   only `main` and `v*` tags.
2. In that environment: secret `CLOUDFLARE_API_TOKEN` (deploy
   token), secret `CLOUDFLARE_MIGRATIONS_TOKEN` (migrations token),
   variable `CLOUDFLARE_ACCOUNT_ID` (the account ID from the
   Cloudflare dashboard sidebar; an identifier, not a secret).
3. Run Actions > Deploy > Run workflow once and approve it.

## Public-repo risk notes

This repo is public and the deploy token can replace the live
Worker. Containment: environment required-reviewer approval before
any job sees secrets, fork pull requests never receive environment
secrets, actions pinned by SHA, least-privilege token scoped to one
account and one zone, 90-day TTL. A leaked token is revoked in
Cloudflare My Profile > API Tokens; rotation is create-new, update
GitHub secret, revoke-old.
