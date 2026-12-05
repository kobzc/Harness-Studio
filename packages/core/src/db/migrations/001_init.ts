/**
 * Canonical v1 SQLite schema DDL embedded as a TypeScript string constant so bundled builds
 * (e.g. `tsup` producing `dist/main.mjs`) do not depend on resolving external `.sql` assets.
 * Parity with `001_init.sql` is enforced by `sqlite.test.ts`.
 */
export const MIGRATION_001_SQL = `CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE settings (setting_key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE attestations (provider TEXT NOT NULL, name TEXT NOT NULL, value INTEGER NOT NULL, attested_at TEXT NOT NULL,
  PRIMARY KEY (provider, name));
CREATE TABLE projects (id TEXT PRIMARY KEY, root_path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  allowed_providers_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
CREATE TABLE routing_policies (project_id TEXT NOT NULL REFERENCES projects(id), policy_version INTEGER NOT NULL,
  yaml TEXT NOT NULL, yaml_sha256 TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (project_id, policy_version));
CREATE TABLE price_tables (provider TEXT NOT NULL, native_model_id TEXT NOT NULL, effective_from TEXT NOT NULL,
  effective_to TEXT, context_tier TEXT NOT NULL,      -- all | le_100k | gt_100k | le_272k | gt_272k
  tier_max_tokens INTEGER, op_type TEXT NOT NULL,     -- input | cache_read | cache_write | cache_write_5m | cache_write_1h | output
  unit TEXT NOT NULL CHECK (unit IN ('usd_per_mtok','credits_per_mtok')), price REAL NOT NULL,
  price_table_version TEXT NOT NULL, source_url TEXT NOT NULL,
  PRIMARY KEY (provider, native_model_id, effective_from, context_tier, op_type, unit));
CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), title TEXT NOT NULL, class TEXT,
  status TEXT NOT NULL, spec_ref TEXT, base_sha TEXT NOT NULL, baseline_changes_json TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE task_transitions (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), from_status TEXT,
  to_status TEXT NOT NULL, evidence_ref TEXT, actor TEXT NOT NULL CHECK (actor IN ('user','core')), at TEXT NOT NULL);
CREATE TABLE worktree_locks (worktree_path TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
  writer_run_id TEXT NOT NULL, pid INTEGER NOT NULL, acquired_at TEXT NOT NULL, heartbeat_at TEXT NOT NULL, ttl_s INTEGER NOT NULL);
CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), task_id TEXT REFERENCES tasks(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('dispatch','prompt_lab','review','orchestrator','probe','quota_read')),
  provider TEXT NOT NULL, runtime_id TEXT NOT NULL, cli_version TEXT NOT NULL, model_ref_json TEXT NOT NULL,
  permission_profile TEXT NOT NULL CHECK (permission_profile IN ('read-only','workspace-write')),
  worktree_path TEXT, native_session_ref TEXT, policy_version INTEGER, status TEXT NOT NULL,
  started_at TEXT NOT NULL, ended_at TEXT);
CREATE TABLE token_ledger (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), turn_id TEXT NOT NULL,
  native_model_id TEXT NOT NULL, is_subagent INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL, cache_write_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
  reasoning_tokens INTEGER, arithmetic TEXT NOT NULL, source_event TEXT NOT NULL, raw_ref TEXT NOT NULL,
  dedup_key TEXT NOT NULL UNIQUE, recorded_at TEXT NOT NULL);
CREATE TABLE quota_snapshots (id TEXT PRIMARY KEY, provider TEXT NOT NULL, plan TEXT NOT NULL, bucket TEXT NOT NULL,
  quota_window TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('observed','unavailable','not_applicable')),
  used_pct REAL, remaining_fraction REAL, resets_at TEXT, read_at TEXT NOT NULL, reason TEXT, source TEXT NOT NULL, raw_ref TEXT,
  CHECK (state = 'observed' OR (used_pct IS NULL AND remaining_fraction IS NULL)),
  CHECK (state <> 'unavailable' OR (reason IS NOT NULL AND length(trim(reason)) > 0)));
CREATE INDEX quota_latest ON quota_snapshots (provider, bucket, quota_window, read_at DESC);
CREATE TABLE verification_runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  task_id TEXT REFERENCES tasks(id), worktree_path TEXT NOT NULL, head_sha TEXT NOT NULL, tree_state_hash TEXT NOT NULL,
  tree_state_hash_after TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('passed','failed','stale','error')),
  result_json TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT NOT NULL);
CREATE TABLE handoffs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), from_run_id TEXT NOT NULL REFERENCES runs(id),
  to_run_id TEXT REFERENCES runs(id), base_sha TEXT NOT NULL, head_sha TEXT NOT NULL, capsule_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE events (event_id TEXT PRIMARY KEY, ts TEXT NOT NULL, project_id TEXT, task_id TEXT, run_id TEXT, turn_id TEXT,
  provider TEXT, origin TEXT NOT NULL, type TEXT NOT NULL, causation_id TEXT, depth INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL, raw_ref TEXT);
CREATE TABLE capabilities (provider TEXT NOT NULL, runtime_id TEXT NOT NULL, cli_version TEXT NOT NULL, name TEXT NOT NULL,
  state TEXT NOT NULL, source TEXT NOT NULL, probed_at TEXT NOT NULL, evidence_ref TEXT, note TEXT,
  PRIMARY KEY (provider, runtime_id, cli_version, name));
CREATE TABLE drafts (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id),
  origin TEXT NOT NULL CHECK (origin IN ('gemini_dock','prompt_lab','user')), provider TEXT,
  title TEXT, body TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('new','promoted','discarded')), created_at TEXT NOT NULL);
CREATE TABLE script_runs (id TEXT PRIMARY KEY, script_id TEXT NOT NULL, script_version TEXT NOT NULL, project_id TEXT,
  task_id TEXT, args_json TEXT NOT NULL, status TEXT NOT NULL, quarantined INTEGER NOT NULL DEFAULT 0,
  wall_ms INTEGER NOT NULL, raw_ref TEXT, started_at TEXT NOT NULL);
`;
