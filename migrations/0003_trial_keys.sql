CREATE TABLE trial_key_issues (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, day)
);
CREATE INDEX idx_trial_key_issues_day ON trial_key_issues(day);
