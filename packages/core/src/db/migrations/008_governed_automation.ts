export const MIGRATION_008_SQL = `
ALTER TABLE operational_attempts ADD COLUMN account_ref TEXT;
ALTER TABLE operational_attempts ADD COLUMN workspace_ref TEXT;
ALTER TABLE operational_attempts ADD COLUMN context_generation INTEGER;
ALTER TABLE operational_queue ADD COLUMN observed_eligible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE operational_queue ADD COLUMN reevaluated_at TEXT;
ALTER TABLE operational_queue ADD COLUMN reevaluate_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX events_type_time ON events (type, ts);
CREATE TABLE continuation_consent (
  run_id TEXT PRIMARY KEY REFERENCES operational_queue(run_id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  target_json TEXT NOT NULL,
  checkpoint_digest TEXT NOT NULL,
  account_ref TEXT NOT NULL,
  workspace_ref TEXT NOT NULL,
  generation INTEGER NOT NULL,
  policy_version INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('native', 'transfer')),
  expires_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('granted','revoked','consumed'))
);
CREATE TABLE contextual_attestations (
  project_id TEXT NOT NULL REFERENCES projects(id),
  provider TEXT NOT NULL,
  generation INTEGER NOT NULL,
  account_ref TEXT NOT NULL,
  workspace_ref TEXT NOT NULL,
  name TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value IN (0,1)),
  attested_at TEXT NOT NULL,
  PRIMARY KEY (project_id, provider, generation, name)
);
CREATE TABLE recommendation_feedback (
  project_id TEXT NOT NULL REFERENCES projects(id),
  task_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id),
  nature TEXT NOT NULL,
  target_json TEXT NOT NULL,
  vote INTEGER NOT NULL CHECK (vote IN (-1,0,1)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  changed_at TEXT NOT NULL,
  PRIMARY KEY (project_id, task_id),
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id)
);
CREATE TABLE provider_catalog_snapshots (
  provider TEXT NOT NULL,
  digest TEXT NOT NULL,
  runtime TEXT NOT NULL,
  version TEXT NOT NULL,
  data_json TEXT NOT NULL,
  first_observed_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL,
  PRIMARY KEY (provider, digest)
);
CREATE TABLE prompt_lab_entries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;
