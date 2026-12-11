export const MIGRATION_011_SQL = `
ALTER TABLE interactive_sessions ADD COLUMN started_at TEXT;
UPDATE interactive_sessions SET started_at=(SELECT s.created_at FROM sessions s
  WHERE s.id=interactive_sessions.session_id AND s.state='done');
CREATE TABLE manual_turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES interactive_sessions(session_id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  tree_state_hash TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX manual_turns_task ON manual_turns(project_id, task_id, recorded_at);
CREATE INDEX manual_turns_session ON manual_turns(project_id, session_id, recorded_at);
CREATE TABLE manual_turn_checks (
  verification_id TEXT PRIMARY KEY REFERENCES verification_runs(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL REFERENCES manual_turns(id) ON DELETE CASCADE
);
`;
