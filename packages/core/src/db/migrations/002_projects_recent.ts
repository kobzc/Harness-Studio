/**
 * Additive v2 schema change embedded as a TypeScript string constant (same bundling rationale as
 * `001_init.ts`). Parity with `002_projects_recent.sql` is enforced by `sqlite.test.ts`.
 */
export const MIGRATION_002_SQL = `ALTER TABLE projects ADD COLUMN last_opened_at TEXT NULL;
CREATE INDEX projects_last_opened ON projects (last_opened_at DESC);
`;
