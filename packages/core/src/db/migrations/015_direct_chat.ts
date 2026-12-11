export const MIGRATION_015_SQL = `
CREATE TABLE direct_conversations (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  project_root TEXT,
  files TEXT NOT NULL CHECK (files IN ('none','read','write')),
  target_json TEXT NOT NULL,
  identity_epoch TEXT NOT NULL,
  cli_version TEXT NOT NULL,
  native_session TEXT,
  title TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX direct_conversations_scope ON direct_conversations (project_id, updated_at DESC);

CREATE TABLE direct_turns (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  response TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('running','done','failed','interrupted','waiting_quota')),
  error TEXT,
  activity TEXT
);
CREATE INDEX direct_turns_by_chat ON direct_turns (conversation_id);

CREATE TABLE direct_billing_attestations (
  provider TEXT NOT NULL PRIMARY KEY,
  identity_epoch TEXT NOT NULL,
  cli_version TEXT NOT NULL,
  attested_at TEXT NOT NULL
);
`;
