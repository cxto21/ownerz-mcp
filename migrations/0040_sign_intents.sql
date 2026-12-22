-- Non-custodial MCP signing deep links: server-side intent only.
-- The URL carries the unguessable id and nothing else; no secret,
-- signature, viewing key or trusted amount ever travels in it.
CREATE TABLE IF NOT EXISTS sign_intents (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  action TEXT NOT NULL,
  network TEXT NOT NULL,
  amount_label TEXT NOT NULL,
  target_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  result_ref TEXT,
  expires_at INTEGER NOT NULL,
  completed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sign_intents_account_status
  ON sign_intents (account_id, status, expires_at);
