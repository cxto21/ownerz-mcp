# Ownerz Private Brain and Proton Drive

Ownerz Private Brain is the local search-and-memory family in
`context-agent/`. Tool IDs stay stable (`context_search`, `remember`, ...). It runs
over a user-owned folder. For Proton Drive, the user downloads or syncs files
with the official Proton Drive CLI under their own account and points the
agent at that folder. The hosted Ownerz service never receives a Proton
password, session, key, or Drive access.

## Live in this release

- `context_status`, `context_search`, `context_pack`: local keyword and
  structure search with file/line citations and token-budgeted evidence.
- `remember`, `recall`, `forget`, `export_context`: Private Brain memory in a
  user-owned markdown file with provenance on every entry.
- Catalog and per-tool manifests declare `execution: local`,
  `privacyLevel: local`, `retention: user_owned`, and free keyword pricing.
- Hosted `run_tool` rejects local tools with an explicit message instead of
  pretending the Worker can access a user's Drive.

## Gated, not live

- Semantic embeddings, reranking, retained encrypted index storage, and
  multi-project vaults are premium candidates because they cost compute or
  storage. They are not live.
- External embedding providers would be plaintext processors and require a
  manifest declaration plus explicit opt-in. Local embeddings are preferred.
- Proton Drive SDK integration waits for commercial third-party terms. Until
  then: official Drive CLI or manual download, bring your own account.
