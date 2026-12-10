export const MIGRATION_009_SQL = `
CREATE TABLE delegation_requests (
  id TEXT PRIMARY KEY,
  parent_run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  input_json TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('copilot', 'semi_autonomous')),
  state TEXT NOT NULL CHECK (state IN ('pending', 'claimed', 'started', 'declined', 'blocked')),
  policy_version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  child_run_id TEXT REFERENCES runs(id) ON DELETE SET NULL
);
CREATE INDEX delegation_requests_project ON delegation_requests(project_id, state, created_at);

CREATE TABLE pricing_snapshots (
  version TEXT PRIMARY KEY,
  content_hash TEXT NOT NULL UNIQUE,
  checked_at TEXT NOT NULL,
  manifest_json TEXT NOT NULL
);
ALTER TABLE operational_attempts ADD COLUMN price_version TEXT NOT NULL DEFAULT '2026-12-01';
`;
