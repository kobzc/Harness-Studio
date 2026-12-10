export const MIGRATION_007_SQL = `
CREATE TABLE project_context (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  task_id TEXT,
  session_id TEXT REFERENCES sessions(id),
  kind TEXT NOT NULL CHECK (kind IN ('note', 'decision', 'dependency', 'evidence')),
  body TEXT,
  archive BLOB,
  sha256 TEXT NOT NULL,
  original_bytes INTEGER NOT NULL CHECK (original_bytes > 0),
  created_at TEXT NOT NULL,
  supersedes TEXT UNIQUE REFERENCES project_context(id),
  CHECK ((body IS NULL) <> (archive IS NULL)),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id)
);
CREATE INDEX project_context_scope ON project_context (project_id, task_id, session_id, id DESC);
CREATE TABLE project_retention (
  project_id TEXT PRIMARY KEY REFERENCES projects(id),
  archive_after_days INTEGER NOT NULL CHECK (archive_after_days BETWEEN 1 AND 3650)
);
CREATE TABLE workspace_drafts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  base_sha TEXT NOT NULL,
  worktree TEXT NOT NULL,
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id),
  UNIQUE (project_id, task_id)
);
`;
