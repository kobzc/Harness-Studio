import { basename } from 'node:path';
import { type Project, type ProviderId, ProviderIdSchema } from '@hs/protocol';
import { ulid } from 'ulid';
import type { DatabaseHandle } from '../sqlite.js';
import {
  asString,
  type DbRow,
  parseJsonColumn,
  resolveTimestamp,
  serializeJsonColumn,
} from './shared.js';

export interface RoutingPolicyRecord {
  projectId: string;
  policyVersion: number;
  yaml: string;
  yamlSha256: string;
  appliedAt: string;
}

export interface AppendRoutingPolicyInput {
  projectId: string;
  yaml: string;
  yamlSha256: string;
  appliedAt?: string;
}

function mapRoutingPolicyRow(row: DbRow): RoutingPolicyRecord {
  const policyVersion = row.policy_version;
  if (typeof policyVersion !== 'number') {
    throw new Error(`Expected number for column policy_version, got ${typeof policyVersion}`);
  }
  return {
    projectId: asString(row.project_id, 'project_id'),
    policyVersion,
    yaml: asString(row.yaml, 'yaml'),
    yamlSha256: asString(row.yaml_sha256, 'yaml_sha256'),
    appliedAt: asString(row.applied_at, 'applied_at'),
  };
}

/** Manages versioned YAML routing policies per project (`routing_policies` table). */
export class RoutingPoliciesRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  append(input: AppendRoutingPolicyInput): RoutingPolicyRecord {
    const appliedAt = resolveTimestamp(input.appliedAt);

    return this.handle.transaction(() => {
      const nextRow = this.handle.db
        .prepare(
          'SELECT COALESCE(MAX(policy_version), 0) + 1 AS next_version FROM routing_policies WHERE project_id = ?',
        )
        .get(input.projectId) as { next_version: number } | undefined;

      const policyVersion = nextRow?.next_version ?? 1;

      this.handle.db
        .prepare(
          `INSERT INTO routing_policies (project_id, policy_version, yaml, yaml_sha256, applied_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(input.projectId, policyVersion, input.yaml, input.yamlSha256, appliedAt);

      return {
        projectId: input.projectId,
        policyVersion,
        yaml: input.yaml,
        yamlSha256: input.yamlSha256,
        appliedAt,
      };
    });
  }

  getLatest(projectId: string): RoutingPolicyRecord | null {
    const row = this.handle.db
      .prepare(
        `SELECT project_id, policy_version, yaml, yaml_sha256, applied_at
         FROM routing_policies
         WHERE project_id = ?
         ORDER BY policy_version DESC
         LIMIT 1`,
      )
      .get(projectId) as DbRow | undefined;

    return row ? mapRoutingPolicyRow(row) : null;
  }

  getVersion(projectId: string, policyVersion: number): RoutingPolicyRecord | null {
    const row = this.handle.db
      .prepare(
        `SELECT project_id, policy_version, yaml, yaml_sha256, applied_at
         FROM routing_policies
         WHERE project_id = ? AND policy_version = ?`,
      )
      .get(projectId, policyVersion) as DbRow | undefined;

    return row ? mapRoutingPolicyRow(row) : null;
  }

  listByProject(projectId: string): RoutingPolicyRecord[] {
    const rows = this.handle.db
      .prepare(
        `SELECT project_id, policy_version, yaml, yaml_sha256, applied_at
         FROM routing_policies
         WHERE project_id = ?
         ORDER BY policy_version ASC`,
      )
      .all(projectId) as DbRow[];

    return rows.map(mapRoutingPolicyRow);
  }
}

export interface AddProjectInput {
  id?: string;
  rootPath: string;
  name?: string;
  allowedProviders?: readonly ProviderId[];
  createdAt?: string;
  lastOpenedAt?: string | null;
}

function parseAllowedProviders(raw: unknown): ProviderId[] {
  if (!Array.isArray(raw)) {
    throw new Error('allowedProviders must be an array');
  }
  return raw.map((item) => ProviderIdSchema.parse(item));
}

function normalizeAllowedProviders(providers: readonly ProviderId[] | undefined): ProviderId[] {
  return Array.from(new Set(parseAllowedProviders(providers ?? [])));
}

function mapProjectRow(row: DbRow): Project {
  const rawProviders = parseJsonColumn<unknown>(
    row.allowed_providers_json,
    'allowed_providers_json',
  );
  return {
    id: asString(row.id, 'id'),
    rootPath: asString(row.root_path, 'root_path'),
    name: asString(row.name, 'name'),
    allowedProviders: parseAllowedProviders(rawProviders),
    createdAt: asString(row.created_at, 'created_at'),
    lastOpenedAt: typeof row.last_opened_at === 'string' ? row.last_opened_at : null,
  };
}

const PROJECT_COLUMNS = 'id, root_path, name, allowed_providers_json, created_at, last_opened_at';

/** Tables holding user data that reference `projects(id)`; removal is refused while any exist. */
const PROJECT_REFERENCING_TABLES = [
  'project_context',
  'project_retention',
  'workspace_drafts',
  'recommendation_feedback',
  'contextual_attestations',
  'continuation_consent',
  'prompt_lab_entries',
  'routing_policies',
  'tasks',
  'runs',
  'sessions',
  'verification_runs',
  'drafts',
] as const;

/** Manages registered projects (`projects`) and delegates per-project routing policy versioning. */
export class ProjectsRepo {
  private readonly handle: DatabaseHandle;
  readonly routingPolicies: RoutingPoliciesRepo;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
    this.routingPolicies = new RoutingPoliciesRepo(handle);
  }

  add(input: AddProjectInput): Project {
    const id = input.id ?? ulid();
    const rootPath = input.rootPath;
    if (rootPath.trim().length === 0) {
      throw new Error('Project rootPath must not be empty');
    }
    const name =
      input.name && input.name.trim().length > 0 ? input.name : basename(rootPath) || rootPath;
    const allowedProviders = normalizeAllowedProviders(input.allowedProviders);
    const createdAt = resolveTimestamp(input.createdAt);
    const lastOpenedAt = input.lastOpenedAt ?? null;

    this.handle.db
      .prepare(
        `INSERT INTO projects (id, root_path, name, allowed_providers_json, created_at, last_opened_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        rootPath,
        name,
        serializeJsonColumn(allowedProviders, 'allowed_providers_json'),
        createdAt,
        lastOpenedAt,
      );

    return {
      id,
      rootPath,
      name,
      allowedProviders,
      createdAt,
      lastOpenedAt,
    };
  }

  getById(id: string): Project | null {
    const row = this.handle.db
      .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = ?`)
      .get(id) as DbRow | undefined;

    return row ? mapProjectRow(row) : null;
  }

  getByRootPath(rootPath: string): Project | null {
    const row = this.handle.db
      .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE root_path = ?`)
      .get(rootPath) as DbRow | undefined;

    return row ? mapProjectRow(row) : null;
  }

  list(): Project[] {
    const rows = this.handle.db
      .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects ORDER BY created_at ASC, id ASC`)
      .all() as DbRow[];

    return rows.map(mapProjectRow);
  }

  /** Projects that were opened at least once, most recently opened first. */
  listRecent(limit: number): Project[] {
    const rows = this.handle.db
      .prepare(
        `SELECT ${PROJECT_COLUMNS} FROM projects
         WHERE last_opened_at IS NOT NULL
         ORDER BY last_opened_at DESC, id DESC
         LIMIT ?`,
      )
      .all(limit) as DbRow[];

    return rows.map(mapProjectRow);
  }

  markOpened(id: string, openedAt?: string): Project | null {
    const result = this.handle.db
      .prepare('UPDATE projects SET last_opened_at = ? WHERE id = ?')
      .run(resolveTimestamp(openedAt), id);
    return result.changes === 0 ? null : this.getById(id);
  }

  /** Sets `last_opened_at` to NULL so the project leaves the recent list; returns false if unknown. */
  clearOpened(id: string): boolean {
    return (
      this.handle.db.prepare('UPDATE projects SET last_opened_at = NULL WHERE id = ?').run(id)
        .changes > 0
    );
  }

  /** True when any user-data row (tasks, runs, policies, ...) still references the project. */
  hasReferences(id: string): boolean {
    return PROJECT_REFERENCING_TABLES.some((table) => {
      const row = this.handle.db
        .prepare(`SELECT 1 AS found FROM ${table} WHERE project_id = ? LIMIT 1`)
        .get(id);
      return row !== undefined;
    });
  }

  /** Deletes only the registration row; callers must check `hasReferences` first. */
  remove(id: string): boolean {
    return this.handle.db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
  }

  setAllowedProviders(projectId: string, providers: readonly ProviderId[]): Project {
    const allowedProviders = normalizeAllowedProviders(providers);
    const result = this.handle.db
      .prepare('UPDATE projects SET allowed_providers_json = ? WHERE id = ?')
      .run(serializeJsonColumn(allowedProviders, 'allowed_providers_json'), projectId);

    if (result.changes === 0) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const updated = this.getById(projectId);
    if (!updated) {
      throw new Error(`Project not found after update: ${projectId}`);
    }
    return updated;
  }

  getLatestRoutingPolicy(projectId: string): RoutingPolicyRecord | null {
    return this.routingPolicies.getLatest(projectId);
  }

  getRoutingPolicy(projectId: string, policyVersion: number): RoutingPolicyRecord | null {
    return this.routingPolicies.getVersion(projectId, policyVersion);
  }

  listRoutingPolicies(projectId: string): RoutingPolicyRecord[] {
    return this.routingPolicies.listByProject(projectId);
  }

  appendRoutingPolicy(input: AppendRoutingPolicyInput): RoutingPolicyRecord {
    return this.routingPolicies.append(input);
  }

  commitRoutingPolicy(
    input: AppendRoutingPolicyInput,
    providers: readonly ProviderId[],
    afterAppend: (record: RoutingPolicyRecord) => void,
    policies = this.routingPolicies,
  ): RoutingPolicyRecord {
    return this.handle.transaction(() => {
      const record = policies.append(input);
      this.setAllowedProviders(input.projectId, providers);
      afterAppend(record);
      return record;
    });
  }
}
