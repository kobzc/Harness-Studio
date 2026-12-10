import { createHash } from 'node:crypto';
import {
  DispatchTargetSchema,
  type Project,
  type QuotaConsentSchema,
  type Task,
} from '@hs/protocol';
import type { z } from 'zod';
import { authorizeReadOnlyTarget } from '../billing/provider-context.js';
import { continuationPlan } from './continuation.js';
import { OperationError } from './errors.js';
import type { OperationalService } from './operational.js';

type Input = z.output<typeof QuotaConsentSchema>;
type RouteGuard = (
  taskId: string,
  target: Input['target'],
) => { policyVersion: number; quotaFloor: number };
const consentLifetime = 24 * 60 * 60 * 1000;
const retryMs = 5 * 60 * 1000;
const exhausted = new Set(['quota_exhausted', 'quota_floor']);

export class QuotaAutomation {
  private readonly ops: OperationalService;

  constructor(ops: OperationalService) {
    this.ops = ops;
  }

  private scope(input: Input, project: Project, route: RouteGuard) {
    const run = this.ops.get(project.id, input.runId);
    const { repos } = this.ops.store;
    const plan = continuationPlan(run, [], repos.projectContext, Date.now());
    const context = repos.providerContexts.current(input.target.provider);
    if (
      !plan?.context ||
      plan.state === 'expired' ||
      run.status !== 'waiting_quota' ||
      (run.role && run.role !== 'implementation') ||
      !context?.accountRef ||
      !context.workspaceRef ||
      input.target.serviceTier !== 'standard' ||
      input.target.speed !== 'standard' ||
      !input.target.effort ||
      !this.ops.canSchedule(input.target.provider) ||
      (input.mode === 'native'
        ? input.target.provider !== run.provider
        : input.target.provider === run.provider)
    )
      throw new OperationError(
        'CONTINUATION_UNAVAILABLE',
        'An exact subscription context and eligible checkpoint are required.',
      );
    if (
      input.mode === 'native' &&
      !this.ops.store.nativeResume(
        run,
        {
          projectId: project.id,
          projectRoot: project.rootPath,
          accountRef: context.accountRef,
          workspaceRef: context.workspaceRef,
          generation: context.generation,
          revision: context.revision,
          target: input.target,
        },
        run.runtime,
      )
    )
      throw new OperationError(
        'NATIVE_RESUME_UNAVAILABLE',
        'No proven native session is linked to this checkpoint.',
      );
    const guard = route(run.taskId, input.target);
    const eligible = authorizeReadOnlyTarget(
      context,
      project,
      input.target,
      guard.quotaFloor,
      Date.now(),
    );
    if (!eligible.allowed && !exhausted.has(eligible.reason))
      throw new OperationError(
        'CONTINUATION_UNAVAILABLE',
        'Coverage is not proven for this continuation.',
      );
    const expiresAt = Math.min(
      Date.parse(plan.expiresAt),
      Date.parse(run.endedAt ?? '') + consentLifetime,
    );
    if (!(expiresAt > Date.now()))
      throw new OperationError('CONTINUATION_UNAVAILABLE', 'The approval window expired.');
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          project.id,
          run.id,
          input.mode,
          input.target,
          guard.policyVersion,
          context.accountRef,
          context.workspaceRef,
          context.generation,
          plan.context,
          expiresAt,
        ]),
      )
      .digest('hex');
    return {
      run,
      plan,
      context,
      guard,
      eligible,
      digest,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  describe(input: Input, project: Project, route: RouteGuard) {
    const scope = this.scope(input, project, route);
    return {
      digest: scope.digest,
      prompt: scope.plan.context,
      target: input.target,
      expiresAt: scope.expiresAt,
    };
  }

  grant(input: Input, approvalDigest: string, project: Project, route: RouteGuard) {
    const current = this.scope(input, project, route);
    if (current.digest !== approvalDigest)
      throw new OperationError('CONTINUATION_CHANGED', 'Continuation changed after confirmation.');
    const until = current.expiresAt;
    const result = this.ops.store.db.db
      .prepare(`INSERT INTO continuation_consent
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'granted')
      ON CONFLICT(run_id) DO UPDATE SET target_json=excluded.target_json, checkpoint_digest=excluded.checkpoint_digest,
      account_ref=excluded.account_ref, workspace_ref=excluded.workspace_ref, generation=excluded.generation,
      policy_version=excluded.policy_version, mode=excluded.mode, expires_at=excluded.expires_at, state='granted'
      WHERE continuation_consent.state != 'consumed'`)
      .run(
        current.run.id,
        project.id,
        JSON.stringify(input.target),
        current.digest,
        current.context.accountRef,
        current.context.workspaceRef,
        current.context.generation,
        current.guard.policyVersion,
        input.mode,
        until,
      );
    if (!result.changes)
      throw new OperationError('CONTINUATION_CHANGED', 'The continuation has already been used.');
    return { expiresAt: until };
  }

  revoke(projectId: string, runId: string) {
    this.ops.store.db.db
      .prepare(`UPDATE continuation_consent SET state='revoked'
      WHERE project_id=? AND run_id=? AND state='granted'`)
      .run(projectId, runId);
    return {};
  }

  async sweep(project: Project, route: RouteGuard, findTask: (id: string) => Task | null) {
    const { store } = this.ops;
    const now = new Date().toISOString();
    const recheck = new Date(Date.now() - retryMs).toISOString();
    store.expireQueue();
    const row = store.db.db
      .prepare(`SELECT q.run_id, r.provider, c.target_json, c.mode, c.checkpoint_digest
      FROM operational_queue q JOIN operational_attempts a ON a.run_id=q.run_id JOIN runs r ON r.id=q.run_id
      LEFT JOIN continuation_consent c ON c.run_id=q.run_id AND c.state='granted' AND c.expires_at>?
      WHERE a.project_id=? AND q.state='waiting' AND q.next_check_at<=?
      AND (q.reevaluated_at IS NULL OR q.reevaluated_at<=?) ORDER BY q.reevaluated_at, q.next_check_at LIMIT 1`)
      .get(now, project.id, now, recheck);
    if (!row) return;
    const source = store.get(project.id, String(row.run_id));
    if (!source || store.active(project.id, source.taskId)) return;
    store.db.db
      .prepare(`UPDATE operational_queue SET reevaluated_at=?, reevaluate_attempts=reevaluate_attempts+1
      WHERE run_id=? AND state='waiting'`)
      .run(now, source.id);
    const target = row.target_json
      ? DispatchTargetSchema.parse(JSON.parse(String(row.target_json)))
      : null;
    await this.ops.probe(target?.provider ?? source.provider);
    const task = findTask(source.taskId);
    if (!task || task.projectId !== project.id || !source.checkpointId) return;
    const original = target ?? store.target(source.id);
    if (!original) return;
    const context = store.repos.providerContexts.current(original.provider);
    const routing = route(source.taskId, original);
    const ready =
      context &&
      authorizeReadOnlyTarget(context, project, original, routing.quotaFloor, Date.now()).allowed;
    const change = store.db.db
      .prepare(`UPDATE operational_queue SET observed_eligible=? WHERE run_id=?
      AND state='waiting' AND observed_eligible!=?`)
      .run(Number(!!ready), source.id, Number(!!ready));
    if (change.changes) this.ops.publishQueueState(source, !!ready);
    if (!target || !ready || (row.mode !== 'native' && row.mode !== 'transfer')) return;
    const input: Input = { projectId: project.id, runId: source.id, target, mode: row.mode };
    const current = this.scope(input, project, route);
    if (current.digest !== row.checkpoint_digest || !current.plan.context) {
      this.revoke(project.id, source.id);
      return;
    }
    const proposal = await this.ops.prepare(
      {
        projectId: project.id,
        taskId: task.id,
        target,
        prompt: current.plan.context,
        checkpointId: source.checkpointId,
        resume: row.mode === 'native' ? 'native' : 'capsule',
      },
      project,
      task,
      route,
    );
    if (
      proposal.authorization !== 'requires_confirmation' ||
      proposal.prompt !== current.plan.context ||
      this.scope(input, project, route).digest !== current.digest
    )
      return;
    const used = store.db.db
      .prepare(`UPDATE continuation_consent SET state='consumed'
      WHERE run_id=? AND state='granted' AND expires_at>? AND checkpoint_digest=?`)
      .run(source.id, new Date().toISOString(), current.digest).changes;
    if (used) await this.ops.confirm(project.id, proposal.id, route);
  }
}
