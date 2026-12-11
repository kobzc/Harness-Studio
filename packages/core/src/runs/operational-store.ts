import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type DispatchTarget,
  type OperationalAttempt,
  OperationalCapsuleSchema,
  type ProviderId,
  type RoutingRole,
  type RuntimeId,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { TurnEvent } from '../adapters/operational/contracts.js';
import type { ReadOnlyAdmission } from '../billing/provider-context.js';
import type { Repositories } from '../db/repos/index.js';
import type { DatabaseHandle } from '../db/sqlite.js';
import { isPathInsideRoot, sameFilesystemPath } from '../git/git.js';
import { getGitStatus } from '../git/status.js';
import { fixtureTreeSnapshot } from '../git/tree-hash.js';
import { listWorktrees } from '../git/worktrees.js';
import { activePriceVersion } from '../pricing/sync.js';
import { redact } from '../raw/redact.js';
import type { NormalizedTokenDelta } from '../telemetry/shared.js';

const query = `SELECT a.*, r.provider, r.runtime_id, r.model_ref_json, r.started_at, r.ended_at, r.status, r.permission_profile,
  successor.run_id AS continued_by,
  q.state AS queue_state, q.next_check_at, q.expires_at, q.observed_eligible,
  c.state AS consent_state, s.effective_model, s.role, w.state AS worktree_retention
  FROM operational_attempts a JOIN runs r ON r.id = a.run_id
  JOIN sessions s ON s.id = a.session_id
  LEFT JOIN operational_queue q ON q.run_id = a.run_id
  LEFT JOIN continuation_consent c ON c.run_id = a.run_id
  LEFT JOIN retained_worktrees w ON w.path=a.worktree AND w.project_id=a.project_id
  LEFT JOIN operational_attempts successor ON successor.continues_checkpoint_id = a.checkpoint_id`;
type DbRow = import('../db/repos/shared.js').DbRow;

export function summarizeOperationalRun(run: OperationalAttempt): OperationalAttempt {
  return {
    ...run,
    result: run.result?.slice(0, 24_000) ?? null,
    capsule: run.capsule ? { ...run.capsule, result: null, originalPrompt: undefined } : null,
  };
}
function project(row: DbRow): OperationalAttempt {
  return {
    id: String(row.run_id),
    projectId: String(row.project_id),
    taskId: String(row.task_id),
    sessionId: String(row.session_id),
    provider: row.provider as ProviderId,
    runtime: row.runtime_id as RuntimeId,
    model: (JSON.parse(String(row.model_ref_json)) as DispatchTarget).model,
    role: row.role as RoutingRole,
    effectiveModel: row.effective_model as string | null,
    access: row.permission_profile === 'workspace-write' ? 'isolated_write' : 'read_only',
    worktree:
      row.worktree_retention === 'removed' || row.worktree_retention === 'pending'
        ? null
        : (row.worktree as string | null),
    baseSha: String(row.base_sha),
    headSha: row.head_sha as string | null,
    treeStateHash: row.tree_state_hash as string | null,
    status: row.status as OperationalAttempt['status'],
    result: row.result as string | null,
    error: row.error as string | null,
    prompt: (row.prompt as string | null) ?? null,
    conversationId: (row.conversation_id as string | null) ?? null,
    previousRunId: (row.previous_run_id as string | null) ?? null,
    stepId: (row.plan_step_id as string | null) ?? null,
    coordinator: (row.coordinator as OperationalAttempt['coordinator']) ?? null,
    failureDetail: (row.failure_detail as string | null) ?? null,
    startedAt: String(row.started_at),
    endedAt: row.ended_at as string | null,
    checkpointId: row.checkpoint_id as string | null,
    capsule:
      row.capsule_json === null
        ? null
        : OperationalCapsuleSchema.parse(JSON.parse(String(row.capsule_json))),
    continuedByRunId: row.continued_by as string | null,
    queue:
      row.queue_state === null
        ? null
        : {
            state: row.queue_state as NonNullable<OperationalAttempt['queue']>['state'],
            nextCheckAt: String(row.next_check_at),
            expiresAt: String(row.expires_at),
            auto: row.consent_state as NonNullable<OperationalAttempt['queue']>['auto'],
            eligibleObserved: row.observed_eligible === 1,
          },
  };
}

export class OperationalStore {
  readonly db: DatabaseHandle;
  readonly repos: Repositories;

  constructor(db: DatabaseHandle, repos: Repositories) {
    this.db = db;
    this.repos = repos;
  }

  list(projectId: string, taskId?: string): OperationalAttempt[] {
    const rows =
      taskId === undefined
        ? this.db.db
            .prepare(`${query} WHERE a.project_id = ? ORDER BY a.rowid DESC LIMIT 40`)
            .all(projectId)
        : this.db.db
            .prepare(
              `${query} WHERE a.project_id = ? AND a.task_id = ? ORDER BY a.rowid DESC LIMIT 40`,
            )
            .all(projectId, taskId);
    return rows.map(project);
  }

  active(projectId: string, taskId: string): boolean {
    return (
      this.db.db
        .prepare(`SELECT 1 FROM runs
      WHERE project_id = ? AND task_id = ? AND status IN ('starting', 'running') LIMIT 1`)
        .get(projectId, taskId) !== undefined
    );
  }

  get(projectId: string, id: string): OperationalAttempt | null {
    const row = this.db.db
      .prepare(`${query} WHERE a.project_id = ? AND a.run_id = ?`)
      .get(projectId, id);
    return row ? project(row) : null;
  }

  target(runId: string): DispatchTarget | null {
    const row = this.db.db.prepare('SELECT model_ref_json FROM runs WHERE id = ?').get(runId);
    return typeof row?.model_ref_json === 'string'
      ? (JSON.parse(row.model_ref_json) as DispatchTarget)
      : null;
  }

  insert(input: {
    id: string;
    projectId: string;
    taskId: string;
    target: DispatchTarget;
    runtime: RuntimeId;
    version: string;
    baseSha: string;
    worktree: string;
    policyVersion: number;
    source: OperationalAttempt | null;
    binding?: ReadOnlyAdmission;
    role?: RoutingRole;
    parentSessionId?: string;
    prompt?: string;
    coordinator?: OperationalAttempt['coordinator'];
    previousRunId?: string;
    stepId?: string;
  }) {
    const {
      id,
      projectId,
      taskId,
      target,
      runtime,
      version,
      baseSha,
      worktree,
      policyVersion,
      source,
      binding,
      role = 'implementation',
    } = input;
    this.db.db
      .prepare(`INSERT INTO runs (id, project_id, task_id, purpose, provider, runtime_id, cli_version,
      model_ref_json, permission_profile, worktree_path, policy_version, status, started_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'starting', ?)`)
      .run(
        id,
        projectId,
        taskId,
        role === 'implementation' ? 'dispatch' : role === 'review' ? 'review' : 'orchestrator',
        target.provider,
        runtime,
        version,
        JSON.stringify(target),
        binding?.action === 'isolated_write_session' ? 'workspace-write' : 'read-only',
        worktree,
        policyVersion,
        new Date().toISOString(),
      );
    const session = this.repos.sessions.create({
      projectId,
      runId: id,
      provider: target.provider,
      requestedModel: target.model,
      effort: target.effort,
      role,
      worktree,
      parentSessionId: source?.sessionId ?? input.parentSessionId,
    });
    this.db.db
      .prepare(`INSERT INTO operational_attempts (run_id, project_id, task_id, session_id, worktree,
      base_sha, continues_checkpoint_id, account_ref, workspace_ref, context_generation, price_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        id,
        projectId,
        taskId,
        session.id,
        worktree,
        baseSha,
        null,
        binding?.accountRef ?? null,
        binding?.workspaceRef ?? null,
        binding?.generation ?? null,
        activePriceVersion(this.repos),
      );
    this.db.db
      .prepare(`UPDATE operational_attempts SET prompt=?,conversation_id=?,previous_run_id=?,coordinator=?,identity_epoch=?,plan_step_id=?
      WHERE run_id=?`)
      .run(
        input.prompt ?? null,
        source?.conversationId ?? source?.id ?? id,
        input.previousRunId ?? null,
        input.coordinator ?? null,
        binding?.identityEpoch ?? null,
        input.stepId ?? source?.stepId ?? null,
        id,
      );
    this.transition(projectId, session.id, 'queued', 0, 'starting');
    if (role === 'implementation')
      this.repos.tasks.updateStatus({
        taskId,
        toStatus: 'running',
        actor: 'user',
        evidenceRef: id,
      });
    return session.id;
  }

  nativeResume(
    source: OperationalAttempt,
    binding: ReadOnlyAdmission,
    runtime: RuntimeId,
  ): string | undefined {
    if (!binding.identityEpoch) return undefined;
    const row = this.db.db
      .prepare(`SELECT r.native_session_ref FROM runs r JOIN operational_attempts a ON a.run_id = r.id
      WHERE r.id = ? AND a.project_id = ? AND r.provider = ? AND r.runtime_id = ?
      AND a.account_ref = ? AND a.workspace_ref = ? AND a.identity_epoch = ?
      AND r.model_ref_json = ?
      AND r.permission_profile = ? AND r.status IN ('done', 'interrupted', 'waiting_quota')`)
      .get(
        source.id,
        binding.projectId,
        binding.target.provider,
        runtime,
        binding.accountRef,
        binding.workspaceRef,
        binding.identityEpoch,
        JSON.stringify(binding.target),
        binding.action === 'isolated_write_session' ? 'workspace-write' : 'read-only',
      );
    return typeof row?.native_session_ref === 'string' ? row.native_session_ref : undefined;
  }

  private transition(
    projectId: string,
    id: string,
    state: 'queued' | 'starting' | 'running',
    revision: number,
    to: 'starting' | 'running' | 'done' | 'failed' | 'interrupted',
  ) {
    if (!this.repos.sessions.transition(projectId, id, { state, revision }, to)) {
      throw new Error('Operational session revision changed.');
    }
  }

  turnStarted(attempt: OperationalAttempt, source: OperationalAttempt | null) {
    if (source?.checkpointId) {
      this.db.db
        .prepare('UPDATE operational_attempts SET continues_checkpoint_id = ? WHERE run_id = ?')
        .run(source.checkpointId, attempt.id);
      this.db.db
        .prepare("UPDATE operational_queue SET state = 'continued' WHERE run_id = ?")
        .run(source.id);
    }
    this.transition(attempt.projectId, attempt.sessionId, 'starting', 1, 'running');
    this.db.db.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(attempt.id);
  }

  rememberNativeSession(runId: string, sessionRef: string) {
    this.db.db
      .prepare(`UPDATE runs SET native_session_ref=?
      WHERE id=? AND status='running' AND native_session_ref IS NULL`)
      .run(sessionRef, runId);
  }

  append(attempt: OperationalAttempt, type: string, payload: unknown) {
    return this.repos.events.append({
      eventId: ulid(),
      ts: new Date().toISOString(),
      projectId: attempt.projectId,
      taskId: attempt.taskId,
      runId: attempt.id,
      turnId: null,
      providerId: attempt.provider,
      origin: 'core',
      type,
      causationId: null,
      depth: 0,
      payload,
      rawRef: null,
    });
  }

  recordFailure(attempt: OperationalAttempt, failureSignature: string) {
    this.db.db
      .prepare('UPDATE operational_attempts SET failure_signature=? WHERE run_id=?')
      .run(failureSignature, attempt.id);
    const sequence = this.db.db
      .prepare(`SELECT a.failure_signature FROM operational_attempts a
      JOIN runs r ON r.id=a.run_id
      WHERE a.project_id=? AND a.task_id=? AND r.status NOT IN ('starting','running')
      ORDER BY a.rowid DESC LIMIT 4`)
      .all(attempt.projectId, attempt.taskId);
    if (
      sequence.length >= 3 &&
      sequence.slice(0, 3).every((row) => row.failure_signature === failureSignature) &&
      sequence[3]?.failure_signature !== failureSignature
    )
      return this.append(attempt, 'task.impasse', { failureSignature, occurrences: 3 });
    return null;
  }

  hasImpasse(projectId: string, taskId: string, target: DispatchTarget) {
    const latest = this.db.db
      .prepare(`SELECT a.failure_signature, r.model_ref_json, r.status
      FROM operational_attempts a JOIN runs r ON r.id=a.run_id
      WHERE a.project_id=? AND a.task_id=? AND r.status NOT IN ('starting','running')
      ORDER BY a.rowid DESC LIMIT 3`)
      .all(projectId, taskId);
    const first = latest[0];
    return (
      !!first?.failure_signature &&
      latest.length === 3 &&
      latest.every(
        (row) =>
          row.status !== 'interrupted' &&
          row.failure_signature === first.failure_signature &&
          row.model_ref_json === JSON.stringify(target),
      )
    );
  }

  recordProgress(attempt: OperationalAttempt, event: TurnEvent) {
    // Persist only the size of partial text. A credential can straddle stream chunks.
    return this.append(
      attempt,
      `operation.${event.type}`,
      event.type === 'message'
        ? { characters: event.text.length }
        : event.type === 'progress'
          ? { item: redact(event.item).slice(0, 240) }
          : {
              id: redact(event.id).slice(0, 160),
              tool: event.tool ? redact(event.tool).slice(0, 160) : null,
            },
    );
  }

  rememberPartial(runId: string, text: string) {
    this.db.db.prepare('UPDATE operational_attempts SET result=? WHERE run_id=?').run(text, runId);
  }

  rememberAdmission(runId: string, hash: string, evidence: unknown) {
    this.db.db
      .prepare('UPDATE operational_attempts SET baseline_hash=?,admission_json=? WHERE run_id=?')
      .run(hash, JSON.stringify(evidence), runId);
  }

  complete(
    attempt: OperationalAttempt,
    result: {
      status: OperationalAttempt['status'];
      snapshot: { headSha: string; treeStateHash: string } | null;
      text: string | null;
      sessionRef: string | null;
      error: string | null;
      failureDetail?: string;
      changedPaths?: string[];
      checkpoint: boolean;
      effectiveTarget?: DispatchTarget;
      usage?: NormalizedTokenDelta[];
    },
  ) {
    const current = this.get(attempt.projectId, attempt.id);
    if (!current || (current.status !== 'running' && current.status !== 'starting')) return null;
    const terminal =
      result.status === 'done'
        ? 'done'
        : result.status === 'interrupted' || result.status === 'waiting_quota'
          ? 'interrupted'
          : 'failed';
    this.transition(
      current.projectId,
      current.sessionId,
      current.status,
      current.status === 'starting' ? 1 : 2,
      terminal,
    );
    if (result.status === 'done' && result.effectiveTarget)
      this.db.db
        .prepare('UPDATE sessions SET effective_model = ?, effort = ? WHERE id = ?')
        .run(result.effectiveTarget.model, result.effectiveTarget.effort, current.sessionId);
    const checkpointId = result.checkpoint ? ulid() : null;
    this.db.db
      .prepare(`UPDATE operational_attempts SET head_sha = ?, tree_state_hash = ?, result = coalesce(?, result),
      error = ?, checkpoint_id = ?, failure_detail = ? WHERE run_id = ?`)
      .run(
        result.snapshot?.headSha ?? null,
        result.snapshot?.treeStateHash ?? null,
        result.text,
        result.error,
        checkpointId,
        result.failureDetail ?? null,
        current.id,
      );
    this.db.db
      .prepare(
        'UPDATE runs SET status = ?, native_session_ref = coalesce(?, native_session_ref), ended_at = ? WHERE id = ?',
      )
      .run(result.status, result.sessionRef, new Date().toISOString(), current.id);
    for (const delta of result.usage ?? []) {
      if (
        delta.verified &&
        delta.provider === current.provider &&
        delta.sessionId === result.sessionRef
      ) {
        // Sensitive stream text stays outside the session ledger.
        const {
          input,
          cacheRead,
          cacheWrite,
          output,
          reasoning,
          model,
          arithmetic,
          isSubagent,
          sourceEvent,
        } = delta;
        this.append(current, 'usage.turn', {
          input,
          cacheRead,
          cacheWrite,
          output,
          reasoning,
          model,
          arithmetic,
          isSubagent,
          sourceEvent,
        });
      }
    }
    const event = this.append(current, 'operation.finished', {
      status: result.status,
      checkpointId,
      error: result.error,
    });
    if (current.stepId && result.status === 'done')
      this.repos.taskPlans.recordEvent(
        current.projectId,
        current.taskId,
        current.stepId,
        event.eventId,
      );
    if (checkpointId && result.snapshot && current.worktree) {
      const task = this.repos.tasks.getById(current.taskId);
      if (!task) throw new Error('Checkpoint task unavailable');
      const capsule = OperationalCapsuleSchema.parse({
        version: 1,
        projectId: current.projectId,
        taskId: current.taskId,
        sourceRunId: current.id,
        sourceSessionId: current.sessionId,
        provider: current.provider,
        objective: task.title,
        ...(current.prompt ? { originalPrompt: current.prompt } : {}),
        ...(result.changedPaths?.length ? { changedPaths: result.changedPaths } : {}),
        specRef: task.specRef,
        worktree: current.worktree,
        baseSha: current.baseSha,
        ...result.snapshot,
        result: (result.text ?? current.result)?.slice(0, 24_000) ?? null,
        eventId: event.eventId,
        capturedAt: event.ts,
      });
      this.db.db
        .prepare('UPDATE operational_attempts SET capsule_json = ? WHERE run_id = ?')
        .run(JSON.stringify(capsule), current.id);
    }
    if (current.role === 'implementation')
      this.repos.tasks.updateStatus({
        taskId: current.taskId,
        actor: 'core',
        evidenceRef: event.eventId,
        toStatus: result.status === 'done' ? 'done_unverified' : result.status,
      });
    return event;
  }

  queue(attempt: OperationalAttempt, binding: ReadOnlyAdmission, nextCheckAt: string) {
    const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString();
    this.db.db
      .prepare(`INSERT INTO operational_queue (run_id, state, account_ref, workspace_ref, generation,
      next_check_at, expires_at, identity_epoch) VALUES (?, 'waiting', ?, ?, ?, ?, ?, ?)`)
      .run(
        attempt.id,
        binding.accountRef,
        binding.workspaceRef,
        binding.generation,
        nextCheckAt,
        expiresAt,
        binding.identityEpoch ?? null,
      );
  }

  queueMatches(runId: string, binding: ReadOnlyAdmission): boolean {
    return (
      !!binding.identityEpoch &&
      !!this.db.db
        .prepare(`SELECT 1 FROM operational_queue
      WHERE run_id = ? AND account_ref = ? AND workspace_ref = ? AND identity_epoch = ?`)
        .get(runId, binding.accountRef, binding.workspaceRef, binding.identityEpoch)
    );
  }

  expireQueue() {
    this.db.db
      .prepare(
        "UPDATE operational_queue SET state = 'expired_needs_review' WHERE state = 'waiting' AND expires_at <= ?",
      )
      .run(new Date().toISOString());
    this.db.db
      .prepare(`UPDATE continuation_consent SET state='revoked' WHERE state='granted'
      AND (expires_at<=? OR EXISTS (SELECT 1 FROM operational_queue q WHERE q.run_id=continuation_consent.run_id AND q.state!='waiting'))`)
      .run(new Date().toISOString());
  }

  async recover(dataDir?: string) {
    const active = this.db.db
      .prepare(`${query} WHERE r.status IN ('starting', 'running')`)
      .all()
      .map(project);
    for (const run of active) {
      let snapshot: Awaited<ReturnType<typeof fixtureTreeSnapshot>> | null = null;
      let changedPaths: string[] = [];
      const project = this.repos.projects.getById(run.projectId);
      if (
        dataDir &&
        run.worktree &&
        project &&
        isPathInsideRoot(join(dataDir, 'worktrees'), run.worktree)
      ) {
        const location = run.worktree;
        try {
          const registered = await listWorktrees(project.rootPath);
          if (
            sameFilesystemPath(await realpath(location), location) &&
            registered.some(
              (tree) => !tree.isMain && tree.detached && sameFilesystemPath(tree.path, location),
            )
          ) {
            snapshot = await fixtureTreeSnapshot(location);
            if (run.access === 'isolated_write')
              changedPaths = (await getGitStatus(location))
                .map(({ path }) => redact(path))
                .slice(0, 100);
          }
        } catch {}
      }
      this.db.transaction(() => {
        this.complete(run, {
          status: 'reconciliation_required',
          snapshot,
          text: null,
          sessionRef: null,
          checkpoint: snapshot !== null,
          changedPaths,
          error: 'core_restarted_before_final_observation',
        });
      });
    }
    this.expireQueue();
  }
}
