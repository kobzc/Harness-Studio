export const MIGRATION_014_SQL = `
CREATE TABLE provider_identity_binding (
  provider TEXT PRIMARY KEY,
  signature TEXT NOT NULL,
  epoch TEXT NOT NULL
);
ALTER TABLE operational_attempts ADD COLUMN identity_epoch TEXT;
ALTER TABLE operational_attempts ADD COLUMN plan_step_id TEXT;
ALTER TABLE operational_queue ADD COLUMN identity_epoch TEXT;
ALTER TABLE continuation_consent ADD COLUMN identity_epoch TEXT;
UPDATE continuation_consent SET state='revoked' WHERE state='granted';

CREATE TABLE task_plans (
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id,task_id),
  FOREIGN KEY (project_id,task_id) REFERENCES tasks(project_id,id) ON DELETE CASCADE
);
CREATE TABLE task_plan_steps (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','active','done','blocked')),
  dependencies_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  FOREIGN KEY (project_id,task_id) REFERENCES task_plans(project_id,task_id) ON DELETE CASCADE,
  UNIQUE(project_id,task_id,ordinal)
);
CREATE TABLE retained_worktrees (
  path TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','removed','needs_review')),
  reviewed_at TEXT NOT NULL
);
`;
