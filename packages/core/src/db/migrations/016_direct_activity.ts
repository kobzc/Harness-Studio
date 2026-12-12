export const MIGRATION_016_SQL = `
CREATE TABLE direct_activity (
  id INTEGER PRIMARY KEY,
  turn_id TEXT NOT NULL REFERENCES direct_turns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('started','finished','file')),
  at TEXT NOT NULL
);
CREATE INDEX direct_activity_by_turn ON direct_activity(turn_id, id);
`;
