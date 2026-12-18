# Ownerz Private Brain Agent

Local Ownerz Private Brain search and memory tools for a user-owned folder.
The CLI and tool IDs keep their stable `context_*` names for compatibility. The folder can
be a local directory or a folder you downloaded or synced from **your own
Proton Drive account** with the official Proton Drive CLI. Ownerz never
receives your Proton password, session, keys, or Drive access.

## Quick start

Requires Node.js 20+. Zero runtime dependencies.

```sh
cd context-agent
node ./bin/ownerz-context.mjs init --vault /path/to/your/vault
node ./bin/ownerz-context.mjs status --vault /path/to/your/vault
node ./bin/ownerz-context.mjs search "Proton Drive privacy" --vault /path/to/your/vault
node ./bin/ownerz-context.mjs pack "how does billing settle" --vault /path/to/your/vault --budget 4000
```

## Private Brain memory

Memories live in `ownerz-memory.md` inside your vault, with provenance on
every entry. Sync that file through your own Proton Drive if you want it in
Drive; Ownerz does not host it.

```sh
node ./bin/ownerz-context.mjs remember "Prefer local search first." --source "user decision" --tags privacy,context --vault /path/to/your/vault
node ./bin/ownerz-context.mjs recall "local search" --vault /path/to/your/vault
node ./bin/ownerz-context.mjs forget mem_123 --vault /path/to/your/vault
node ./bin/ownerz-context.mjs export --vault /path/to/your/vault
```

## Privacy model

- Indexing and keyword/structure search run on your device.
- The index (`.ownerz-context/index.json`) stays in your vault and contains
  chunk text, paths, line ranges, hashes, headings, and symbols. Treat it as
  sensitive as the source files.
- Symlinks are skipped, ignored directories include `.git` and
  `node_modules`, and files over 1 MB are skipped in this free local tier.
- Semantic embeddings and reranking are premium-gated and **not live**. If an
  external embedding provider is ever enabled, it must be declared as a
  plaintext processor with explicit opt-in. Local embeddings are the private
  path.
- Proton Drive SDK access is not used. Until commercial third-party terms
  allow it, the supported route is the official Drive CLI or manual download
  under your own account, then this local agent over that folder.

## License

Ownerz Source-Available License 1.0. See `../LICENSE`. Personal
non-commercial use and security audit are permitted; commercial, hosted, or
redistributed use requires an explicit written commercial license.
