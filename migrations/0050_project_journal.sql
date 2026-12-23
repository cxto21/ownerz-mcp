-- Project Journal: append-only, hash-chained entries per project.
--
-- Every row is scoped to (account_id, network, project_id), like the
-- other account objects (migrations 0036, 0049): a Sepolia credential
-- only ever sees Sepolia journal entries and a mainnet credential only
-- mainnet entries. project_id references a Project Memory project
-- (migration 0049); appends verify the project exists for the same
-- account and network in src/project-journal.ts. There is no foreign
-- key and no cascade on purpose: deleting a project must not erase its
-- journal, so the chain stays verifiable after the project is gone.
--
-- Append-only is enforced in the database, not only in code: triggers
-- abort every UPDATE and DELETE on this table. Removing journal rows
-- (for example for an account-erasure request) therefore requires a
-- deliberate operator migration that drops the triggers first; no
-- application path can rewrite or prune history.
--
-- Each entry commits to its predecessor: entry_hash is SHA-512 over a
-- versioned, domain-separated canonical encoding of the scope, seq,
-- content, actor, timestamp, and prev_hash (see src/project-journal.ts
-- for the exact preimage). The chain is tamper-evident, not
-- tamper-proof: a writer with raw database access who also drops the
-- triggers could recompute a whole chain, so the snapshot hash must be
-- anchored outside this table (receipt, export) to detect a rewrite.
--
-- Content is account-private plaintext in D1 (the Worker reads it to
-- list and verify entries); it is not end-to-end encrypted and must
-- never hold secrets -- Secret Vault is for those. Bounds below mirror
-- the caps in src/project-journal.ts; the application enforces the
-- tighter byte/count caps atomically on insert.
CREATE TABLE IF NOT EXISTS project_journal_entries (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL CHECK (length(account_id) BETWEEN 1 AND 128),
  network TEXT NOT NULL
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  project_id TEXT NOT NULL CHECK (length(project_id) BETWEEN 1 AND 128),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 48),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  metadata_json TEXT NOT NULL DEFAULT '{}'
    CHECK (length(metadata_json) BETWEEN 2 AND 8192),
  actor_id TEXT NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 128),
  entry_version INTEGER NOT NULL DEFAULT 1 CHECK (entry_version >= 1),
  hash_alg TEXT NOT NULL DEFAULT 'sha512' CHECK (hash_alg IN ('sha512')),
  prev_hash TEXT NOT NULL
    CHECK (length(prev_hash) = 128 AND prev_hash NOT GLOB '*[^0-9a-f]*'),
  entry_hash TEXT NOT NULL
    CHECK (length(entry_hash) = 128 AND entry_hash NOT GLOB '*[^0-9a-f]*'),
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0 AND byte_size <= 30000),
  idempotency_key TEXT CHECK (idempotency_key IS NULL OR length(idempotency_key) <= 128),
  input_hash TEXT
    CHECK (input_hash IS NULL OR (length(input_hash) = 128 AND input_hash NOT GLOB '*[^0-9a-f]*')),
  created_at INTEGER NOT NULL CHECK (created_at > 0)
);

-- One entry per position in a project's chain; concurrent appends
-- racing for the same seq lose here and retry on the new head.
CREATE UNIQUE INDEX IF NOT EXISTS project_journal_entries_seq
  ON project_journal_entries (account_id, network, project_id, seq);
-- No forks: two entries in one chain can never share a predecessor.
CREATE UNIQUE INDEX IF NOT EXISTS project_journal_entries_prev
  ON project_journal_entries (account_id, network, project_id, prev_hash);
CREATE UNIQUE INDEX IF NOT EXISTS project_journal_entries_hash
  ON project_journal_entries (account_id, network, project_id, entry_hash);
CREATE UNIQUE INDEX IF NOT EXISTS project_journal_entries_idempotency
  ON project_journal_entries (account_id, network, project_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
-- Account-wide count/byte caps and account listings.
CREATE INDEX IF NOT EXISTS project_journal_entries_account
  ON project_journal_entries (account_id, network, byte_size);

CREATE TRIGGER IF NOT EXISTS project_journal_entries_no_update
BEFORE UPDATE ON project_journal_entries
BEGIN
  SELECT RAISE(ABORT, 'project journal entries are append-only');
END;

CREATE TRIGGER IF NOT EXISTS project_journal_entries_no_delete
BEFORE DELETE ON project_journal_entries
BEGIN
  SELECT RAISE(ABORT, 'project journal entries are append-only');
END;
