-- Project Memory: account-scoped project boards for agents and people.
--
-- Clean-room Ownerz implementation. The markdown export shape is
-- backlog-compatible in concept (tasks / decisions / docs / milestones
-- as markdown files with frontmatter); no third-party code or UI is
-- copied. See THIRD_PARTY_NOTICES.md for the MIT pattern credit.
--
-- Every row carries the credential network it was created on, like the
-- other account objects (migration 0036): a Sepolia credential only
-- ever sees Sepolia projects and a mainnet credential only mainnet
-- projects. Content is account-private plaintext in D1 (the Worker
-- reads it to render boards and search); it is not end-to-end
-- encrypted and must never hold secrets -- Secret Vault is for those.
-- Retention is until the owner deletes the project/item; account caps in src/project-memory.ts bound total bytes.
CREATE TABLE IF NOT EXISTS project_memory_projects (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  byte_size INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  credits_paid INTEGER NOT NULL DEFAULT 0 CHECK (credits_paid >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  idempotency_key TEXT,
  input_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS project_memory_projects_idempotency
  ON project_memory_projects (account_id, network, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS project_memory_projects_account
  ON project_memory_projects (account_id, network, deleted_at, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_memory_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('task', 'decision', 'doc', 'milestone', 'question')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  priority TEXT CHECK (priority IS NULL OR priority IN ('low', 'medium', 'high', 'critical')),
  labels_json TEXT NOT NULL DEFAULT '[]',
  acceptance_json TEXT NOT NULL DEFAULT '[]',
  assignee TEXT NOT NULL DEFAULT '',
  milestone_id TEXT,
  due_date TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  answer_body TEXT NOT NULL DEFAULT '',
  answered_at INTEGER,
  byte_size INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  credits_paid INTEGER NOT NULL DEFAULT 0 CHECK (credits_paid >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  idempotency_key TEXT,
  input_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS project_memory_items_idempotency
  ON project_memory_items (account_id, network, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS project_memory_items_board
  ON project_memory_items (account_id, network, project_id, kind, status, position, created_at);
CREATE INDEX IF NOT EXISTS project_memory_items_inbox
  ON project_memory_items (account_id, network, kind, status, created_at DESC);
CREATE INDEX IF NOT EXISTS project_memory_items_account
  ON project_memory_items (account_id, network, deleted_at, updated_at DESC);
