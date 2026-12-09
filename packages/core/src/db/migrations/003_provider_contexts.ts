/** Embedded for the packaged core, with parity checked alongside the SQL migration. */
export const MIGRATION_003_SQL = `CREATE TABLE provider_context_keys (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  secret TEXT NOT NULL
);

CREATE TABLE provider_contexts (
  provider TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK (generation > 0),
  context_json TEXT NOT NULL,
  PRIMARY KEY (provider, generation)
);
`;
