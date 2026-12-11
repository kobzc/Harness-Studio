export const MIGRATION_012_SQL = `
CREATE TABLE storage_artifacts (
  id TEXT PRIMARY KEY,
  rel_path TEXT NOT NULL UNIQUE COLLATE NOCASE,
  class TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  sha256 TEXT NOT NULL,
  original_bytes INTEGER NOT NULL CHECK (original_bytes >= 0),
  archive_sha256 TEXT,
  archive_bytes INTEGER,
  state TEXT NOT NULL CHECK (state IN ('active','archived','expired_pointer','deleted')),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX storage_project ON storage_artifacts(project_id, state, id);
CREATE TABLE artifact_references (
  artifact_id TEXT NOT NULL REFERENCES storage_artifacts(id) ON DELETE RESTRICT,
  ref_kind TEXT NOT NULL CHECK (ref_kind IN ('active_task','pending_handoff_or_queue','open_session','active_architectural_decision','recent_review_or_report','pinned_by_user')),
  owner_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  released_at TEXT,
  protect_until TEXT,
  PRIMARY KEY (artifact_id,ref_kind,owner_id)
);
CREATE TABLE retention_operations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('archive','restore','prune','expire','sqlite_maintenance')),
  artifact_id TEXT REFERENCES storage_artifacts(id) ON DELETE RESTRICT,
  state TEXT NOT NULL CHECK (state IN ('pending','committed','done','rolled_back','needs_attention','skipped_now_protected')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  detail TEXT
);
CREATE INDEX retention_pending ON retention_operations(state);
CREATE UNIQUE INDEX retention_artifact_pending ON retention_operations(artifact_id)
  WHERE state IN ('pending','committed','needs_attention');
`;
