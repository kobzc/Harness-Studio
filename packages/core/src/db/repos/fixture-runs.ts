import {
  type DispatchPreview,
  FixtureRunStatusSchema,
  type FixtureRunSummary,
  FixtureScenarioSchema,
  HandoffCapsuleSchema,
  ProviderIdSchema,
  RunProgressSchema,
  RunStopReasonSchema,
  RuntimeIdSchema,
  SessionStateSchema,
} from '@hs/protocol';
import type { DatabaseHandle } from '../sqlite.js';
import { asNullableString, asNumber, asString, type DbRow, parseJsonColumn } from './shared.js';

type RunRecord = FixtureRunSummary & {
  headSha: string;
  treeStateHash: string;
  sessionState: { state: ReturnType<typeof SessionStateSchema.parse>; revision: number };
};
type NewRun = Pick<
  RunRecord,
  | 'id'
  | 'projectId'
  | 'taskId'
  | 'sessionId'
  | 'specRef'
  | 'headSha'
  | 'treeStateHash'
  | 'scenario'
  | 'route'
  | 'progress'
>;
type Identity = Pick<
  FixtureRunSummary,
  | 'id'
  | 'projectId'
  | 'taskId'
  | 'provider'
  | 'runtimeId'
  | 'cliVersion'
  | 'requestedModel'
  | 'policyVersion'
  | 'startedAt'
>;
type RunUpdate = Pick<
  FixtureRunSummary,
  'status' | 'result' | 'error' | 'stopReason' | 'endedAt' | 'progress'
>;

const SELECT = `SELECT f.*, r.provider, r.runtime_id, r.cli_version, r.model_ref_json,
    r.policy_version, r.status, r.started_at, r.ended_at, s.effective_model, s.revision, s.state,
    h.id AS checkpoint_id, h.capsule_json, h.to_run_id, prev.id AS source_checkpoint_id
  FROM fixture_runs f
  JOIN runs r ON r.id = f.run_id
  JOIN sessions s ON s.id = f.session_id
  LEFT JOIN handoffs h ON h.from_run_id = r.id AND h.transfer_mode = 'fixture'
  LEFT JOIN handoffs prev ON prev.to_run_id = r.id AND prev.transfer_mode = 'fixture'`;

function fromRow(row: DbRow): RunRecord {
  return {
    id: asString(row.run_id, 'run_id'),
    mode: 'fixture',
    projectId: asString(row.project_id, 'project_id'),
    taskId: asString(row.task_id, 'task_id'),
    sessionId: asString(row.session_id, 'session_id'),
    specRef: asNullableString(row.spec_ref, 'spec_ref'),
    provider: ProviderIdSchema.parse(row.provider),
    runtimeId: RuntimeIdSchema.parse(row.runtime_id),
    cliVersion: asString(row.cli_version, 'cli_version'),
    requestedModel: parseJsonColumn<{ model: string }>(row.model_ref_json, 'model_ref_json').model,
    effectiveModel: asNullableString(row.effective_model, 'effective_model'),
    policyVersion: asNumber(row.policy_version, 'policy_version'),
    scenario: FixtureScenarioSchema.parse(row.scenario),
    route: parseJsonColumn<DispatchPreview>(row.route_json, 'route_json'),
    status: FixtureRunStatusSchema.parse(row.status),
    stopReason: RunStopReasonSchema.nullable().parse(row.stop_reason),
    startedAt: asString(row.started_at, 'started_at'),
    endedAt: asNullableString(row.ended_at, 'ended_at'),
    progress: RunProgressSchema.parse(parseJsonColumn(row.progress_json, 'progress_json')),
    result: asNullableString(row.result, 'result'),
    error: asNullableString(row.error, 'error'),
    checkpoint:
      row.checkpoint_id === null
        ? null
        : {
            id: asString(row.checkpoint_id, 'checkpoint_id'),
            continuedByRunId: asNullableString(row.to_run_id, 'to_run_id'),
            capsule: HandoffCapsuleSchema.parse(parseJsonColumn(row.capsule_json, 'capsule_json')),
          },
    sourceCheckpointId: asNullableString(row.source_checkpoint_id, 'source_checkpoint_id'),
    headSha: asString(row.head_sha, 'head_sha'),
    treeStateHash: asString(row.tree_state_hash, 'tree_state_hash'),
    sessionState: {
      state: SessionStateSchema.parse(row.state),
      revision: asNumber(row.revision, 'revision'),
    },
  };
}

/** Shares the existing runs, sessions and handoffs. Fixture data stays out of provider usage ledgers. */
export class FixtureRunsRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  get(projectId: string, runId: string): RunRecord | null {
    const row = this.handle.db
      .prepare(`${SELECT} WHERE f.project_id = ? AND f.run_id = ?`)
      .get(projectId, runId);
    return row ? fromRow(row) : null;
  }

  list(projectId: string, limit: number, taskId?: string): RunRecord[] {
    const query = this.handle.db.prepare(`${SELECT} WHERE f.project_id = ?
      ${taskId === undefined ? '' : 'AND f.task_id = ?'} ORDER BY f.run_id DESC LIMIT ?`);
    return (
      taskId === undefined ? query.all(projectId, limit) : query.all(projectId, taskId, limit)
    ).map(fromRow);
  }

  hasActiveRun(projectId: string, taskId: string): boolean {
    return (
      this.handle.db
        .prepare(
          "SELECT 1 FROM runs WHERE project_id = ? AND task_id = ? AND status IN ('starting', 'running') LIMIT 1",
        )
        .get(projectId, taskId) !== undefined
    );
  }

  active(projectId?: string, taskId?: string): RunRecord[] {
    const query = this.handle.db.prepare(`${SELECT} WHERE r.status = 'running'
      ${projectId === undefined ? '' : 'AND f.project_id = ? AND f.task_id = ?'}`);
    return (projectId === undefined ? query.all() : query.all(projectId, taskId ?? '')).map(
      fromRow,
    );
  }

  byRequest(projectId: string, requestId: string) {
    const row = this.handle.db
      .prepare(`${SELECT} WHERE f.project_id = ? AND f.request_id = ?`)
      .get(projectId, requestId);
    return row ? { run: fromRow(row), request: asString(row.request_json, 'request_json') } : null;
  }

  checkpointRun(projectId: string, id: string): RunRecord | null {
    const row = this.handle.db
      .prepare(`${SELECT} WHERE f.project_id = ? AND h.id = ?`)
      .get(projectId, id);
    return row ? fromRow(row) : null;
  }

  insertRun(input: Identity, worktree: string) {
    this.handle.db
      .prepare(`INSERT INTO runs (
      id, project_id, task_id, purpose, provider, runtime_id, cli_version, model_ref_json,
      permission_profile, worktree_path, policy_version, status, started_at
    ) VALUES (?, ?, ?, 'dispatch', ?, ?, ?, ?, 'read-only', ?, ?, 'running', ?)`)
      .run(
        input.id,
        input.projectId,
        input.taskId,
        input.provider,
        input.runtimeId,
        input.cliVersion,
        JSON.stringify({ mode: 'fixture', model: input.requestedModel }),
        worktree,
        input.policyVersion,
        input.startedAt,
      );
  }

  attach(input: NewRun, requestId: string, request: string) {
    this.handle.db
      .prepare(`INSERT INTO fixture_runs (
      run_id, project_id, task_id, session_id, request_id, request_json, scenario, spec_ref,
      head_sha, tree_state_hash, route_json, progress_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        input.id,
        input.projectId,
        input.taskId,
        input.sessionId,
        requestId,
        request,
        input.scenario,
        input.specRef,
        input.headSha,
        input.treeStateHash,
        JSON.stringify(input.route),
        JSON.stringify(input.progress),
      );
  }

  update(runId: string, update: RunUpdate) {
    const changed = this.handle.db
      .prepare(`UPDATE runs SET status = ?, ended_at = ?
      WHERE id = ? AND status = 'running'`)
      .run(update.status, update.endedAt, runId);
    if (changed.changes !== 1) return false;
    this.handle.db
      .prepare(`UPDATE fixture_runs SET progress_json = ?, result = ?, error = ?, stop_reason = ?
      WHERE run_id = ?`)
      .run(JSON.stringify(update.progress), update.result, update.error, update.stopReason, runId);
    return true;
  }

  saveCheckpoint(id: string, capsule: NonNullable<RunRecord['checkpoint']>['capsule']) {
    this.handle.db
      .prepare(`INSERT INTO handoffs
      (id, task_id, from_run_id, base_sha, head_sha, capsule_json, created_at, transfer_mode) VALUES (?, ?, ?, ?, ?, ?, ?, 'fixture')`)
      .run(
        id,
        capsule.taskId,
        capsule.fromRunId,
        capsule.baseSha,
        capsule.headSha,
        JSON.stringify(capsule),
        capsule.createdAt,
      );
  }

  consumeCheckpoint(id: string, toRunId: string) {
    return (
      this.handle.db
        .prepare(
          "UPDATE handoffs SET to_run_id = ? WHERE id = ? AND to_run_id IS NULL AND transfer_mode = 'fixture'",
        )
        .run(toRunId, id).changes === 1
    );
  }
}
