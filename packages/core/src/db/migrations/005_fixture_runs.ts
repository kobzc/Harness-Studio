/** Embedded for the packaged core, with parity checked alongside the SQL migration. */
export const MIGRATION_005_SQL = `CREATE UNIQUE INDEX tasks_project_identity ON tasks (project_id, id);
CREATE TABLE fixture_runs (
  run_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  session_id TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL,
  request_json TEXT NOT NULL,
  scenario TEXT NOT NULL CHECK (scenario IN ('success', 'failure', 'extended')),
  spec_ref TEXT,
  head_sha TEXT NOT NULL,
  tree_state_hash TEXT NOT NULL,
  route_json TEXT NOT NULL,
  progress_json TEXT NOT NULL,
  result TEXT,
  error TEXT,
  stop_reason TEXT CHECK (stop_reason IN ('user_pause', 'user_cancel', 'core_restart')),
  FOREIGN KEY (project_id, run_id) REFERENCES runs(project_id, id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id),
  FOREIGN KEY (project_id, session_id) REFERENCES sessions(project_id, id),
  UNIQUE (project_id, request_id)
);
CREATE INDEX fixture_runs_project ON fixture_runs (project_id, run_id DESC);
CREATE INDEX fixture_runs_task ON fixture_runs (project_id, task_id, run_id DESC);
ALTER TABLE handoffs ADD COLUMN transfer_mode TEXT CHECK (transfer_mode = 'fixture');
CREATE UNIQUE INDEX fixture_handoff_source ON handoffs (from_run_id)
  WHERE transfer_mode = 'fixture';
CREATE UNIQUE INDEX fixture_handoff_destination ON handoffs (to_run_id)
  WHERE to_run_id IS NOT NULL AND transfer_mode = 'fixture';
CREATE INDEX events_project_run ON events (project_id, run_id);
`;
