export const MIGRATION_006_SQL = `CREATE TABLE operational_attempts (
  run_id TEXT PRIMARY KEY REFERENCES runs(id),
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id),
  worktree TEXT,
  base_sha TEXT NOT NULL,
  head_sha TEXT,
  tree_state_hash TEXT,
  result TEXT,
  error TEXT,
  checkpoint_id TEXT,
  capsule_json TEXT,
  continues_checkpoint_id TEXT UNIQUE,
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id),
  FOREIGN KEY (project_id, run_id) REFERENCES runs(project_id, id)
);
CREATE INDEX operational_project_latest ON operational_attempts (project_id, run_id DESC);
CREATE TABLE operational_queue (
  run_id TEXT PRIMARY KEY REFERENCES operational_attempts(run_id),
  state TEXT NOT NULL CHECK (state IN ('waiting', 'expired_needs_review', 'continued')),
  account_ref TEXT NOT NULL,
  workspace_ref TEXT NOT NULL,
  generation INTEGER NOT NULL,
  next_check_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
`;
