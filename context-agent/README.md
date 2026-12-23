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

## Ranking: local TF-IDF, semantic-ish

Search and memory recall rank with TF-IDF cosine similarity computed
entirely on your device (`local_tfidf_cosine_stem_synonym_fuzzy_v1`).
No external API is called and no text leaves the vault. On top of raw
term frequency the analyser applies:

- light stemming, so `payments` / `retrying` match `payment` / `retries`;
- a small curated synonym map, so `billing errors` can find a chunk about
  `invoice payment failure`;
- prefix and one-edit fuzzy expansion against the index vocabulary, so a
  typo like `invoise` still finds the right chunk, at half weight;
- field weighting: matches in the file path, headings, and code symbols
  count more than body matches, and an exact phrase match adds a bonus.

Every result carries `score_components` (`tfidf_cosine`, `term_coverage`)
so ranking stays inspectable. This is deliberately **not** embeddings:
it cannot match concepts that share no vocabulary or synonym. True
semantic embeddings and reranking remain premium-gated and **not live**.
If an external embedding provider is ever enabled, it must be declared as
a plaintext processor with explicit opt-in. Local embeddings are the
private path.

## Incremental index sync

`index` (and `init`, `remember`, `forget`) syncs incrementally:

- files with unchanged size and modification time are reused without
  being read;
- touched files whose SHA-256 is unchanged reuse their chunks and only
  refresh metadata;
- changed files are re-chunked, but chunks whose SHA-256 survives reuse
  their stored term vectors;
- removed files drop out, and unsupported files are remembered so they
  are not re-parsed on every sync;
- a missing or corrupt previous index falls back to a full rebuild, and
  the new index is written atomically (temp file + rename).

Each run reports a `sync` summary (`reused_files`, `reused_chunks`,
`rebuilt_files`, `new_files`, `removed_files`, `skipped_files`).
`index --full` forces a complete rebuild. Indexes written by the previous
version are migrated in place: term vectors are derived from the stored
chunk text without re-reading your source files.

## PDF ingestion

PDFs up to 5 MB are indexed with a zero-dependency extractor (Node's
built-in `zlib` only). It handles uncompressed and `FlateDecode` content
streams, literal and hex strings, `Tj`/`TJ` text operators, and page
order from the document's page tree; results carry a `page` number
alongside the usual line citation.

Honest limits — these are reported as unsupported in `status`
(`unsupported_files`) and in the index's `skipped` list, each with local
guidance, instead of producing garbled text:

- encrypted PDFs (Ownerz never asks for a PDF or Proton password;
  decrypt your own copy locally if you want it indexed);
- scanned or image-only PDFs with no extractable text (run OCR locally,
  or export `.txt`/`.md`, then re-run `index`);
- fonts whose text encoding cannot be recovered without a full PDF
  engine (some CID/embedded-font documents);
- PDFs over 5 MB and text files over 1 MB in this free local tier
  (split or export text locally, then re-run `index`).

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

- Indexing and TF-IDF ranking run on your device. No credentials, Proton
  session, or Drive keys are requested or stored anywhere.
- The index (`.ownerz-context/index.json`) stays in your vault and contains
  chunk text, paths, line ranges, hashes, headings, symbols, and term
  vectors. Treat it as sensitive as the source files.
- Symlinks are skipped, ignored directories include `.git` and
  `node_modules`, and oversized or unsupported files are listed under
  `skipped` with a reason rather than silently dropped.
- Proton Drive SDK access is not used. Until commercial third-party terms
  allow it, the supported route is the official Drive CLI or manual download
  under your own account, then this local agent over that folder.

## Private Agent (gated, bring your own Lumo key)

`bin/ownerz-agent.mjs` runs one precise, bounded task with your own Lumo
API key, read from the local environment only (inject it with Proton Pass
CLI if you use Pass) and sent only to Proton's Lumo API. Ownerz never
receives or stores it. Local vault tools are free; hosted Ownerz tools are
off unless you pass `--allow-paid-tools --max-credits <n>`, and each is
quoted before it runs. Optional `--libfx` uses a locally installed libfx
(Apache-2.0, experimental) instead of the built-in bounded loop. Design,
bounds, tokenomics, and honest limits: `../docs/private-agent.md`.

## Tests

```sh
npm test
```

## License

Ownerz Source-Available License 1.0. See `../LICENSE`. Personal
non-commercial use and security audit are permitted; commercial, hosted, or
redistributed use requires an explicit written commercial license.
