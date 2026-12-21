-- Connected apps (processor) closed beta: one random opaque subject
-- per (account, agent, app). The subject is the only identifier sent
-- to Composio; wallet/username/email never leave Ownerz for this
-- family. Rows are deleted on disconnect; subjects never reused.
CREATE TABLE IF NOT EXISTS connected_app_connections (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  app TEXT NOT NULL,
  subject TEXT NOT NULL UNIQUE,
  connected_account_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, agent_id, app)
);
CREATE INDEX IF NOT EXISTS idx_connected_app_connections_account
  ON connected_app_connections (account_id, agent_id);
