/** Embedded for the packaged core, with parity checked alongside the SQL migration. */
export const MIGRATION_004_SQL = `CREATE UNIQUE INDEX runs_project_identity ON runs (project_id, id);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  run_id TEXT,
  parent_session_id TEXT,
  provider TEXT NOT NULL,
  requested_model TEXT NOT NULL,
  effective_model TEXT,
  role TEXT NOT NULL,
  effort TEXT,
  state TEXT NOT NULL CHECK (state IN (
    'queued', 'starting', 'running', 'waiting_approval', 'verifying',
    'blocked', 'interrupting', 'done', 'failed', 'interrupted'
  )),
  worktree TEXT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  ended_at TEXT,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, run_id) REFERENCES runs(project_id, id),
  FOREIGN KEY (project_id, parent_session_id) REFERENCES sessions(project_id, id),
  CHECK (parent_session_id IS NULL OR parent_session_id <> id),
  CHECK ((ended_at IS NOT NULL) = (state IN ('done', 'failed', 'interrupted')))
);
CREATE INDEX sessions_project_created ON sessions (project_id, created_at DESC, id DESC);
`;
