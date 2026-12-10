export const MIGRATION_010_SQL = `
ALTER TABLE operational_attempts ADD COLUMN failure_signature TEXT;
CREATE TABLE worktree_rewinds (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES operational_attempts(run_id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  previous_path TEXT NOT NULL,
  replacement_path TEXT NOT NULL UNIQUE,
  previous_head TEXT NOT NULL,
  previous_hash TEXT NOT NULL,
  checkpoint_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX worktree_rewinds_run ON worktree_rewinds(run_id, id);
CREATE TABLE interactive_sessions (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  statusline INTEGER NOT NULL CHECK (statusline IN (0,1)),
  observation_json TEXT
);
`;
