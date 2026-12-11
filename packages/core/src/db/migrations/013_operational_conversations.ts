export const MIGRATION_013_SQL = `
CREATE TABLE billing_attestations (
  project_id TEXT NOT NULL REFERENCES projects(id),
  provider TEXT NOT NULL,
  account_ref TEXT NOT NULL,
  workspace_ref TEXT NOT NULL,
  plan TEXT NOT NULL,
  auth_mode TEXT NOT NULL,
  cli_version TEXT,
  name TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value IN (0,1)),
  attested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (project_id,provider,account_ref,workspace_ref,plan,auth_mode,name)
);
CREATE TABLE operational_model_blocks (
  provider TEXT NOT NULL,
  cli_version TEXT NOT NULL,
  target_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  blocked_at TEXT NOT NULL,
  PRIMARY KEY (provider,cli_version,target_json)
);
ALTER TABLE operational_attempts ADD COLUMN prompt TEXT;
ALTER TABLE operational_attempts ADD COLUMN conversation_id TEXT;
ALTER TABLE operational_attempts ADD COLUMN previous_run_id TEXT;
ALTER TABLE operational_attempts ADD COLUMN coordinator TEXT;
ALTER TABLE operational_attempts ADD COLUMN failure_detail TEXT;
ALTER TABLE operational_attempts ADD COLUMN admission_json TEXT;
ALTER TABLE operational_attempts ADD COLUMN baseline_hash TEXT;
CREATE INDEX operational_conversation ON operational_attempts(project_id,conversation_id);
`;
