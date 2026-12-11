import {
  type DelegationRequest,
  DelegationRequestSchema,
  type OperationalAttempt,
  type ProviderId,
} from '@hs/protocol';
import { ulid } from 'ulid';
import { z } from 'zod';
import type { DbRow } from '../db/repos/shared.js';
import { redact } from '../raw/redact.js';
import { checkpointArtifact } from '../runs/continuation.js';
import { OperationError } from '../runs/errors.js';
import type { OperationalStore } from '../runs/operational-store.js';
import { activeCacheProfiles } from '../sessions/warm-cache.js';
import type { BridgeTool } from './mcp.js';

function decode(row: DbRow): DelegationRequest {
  return {
    ...DelegationRequestSchema.parse(JSON.parse(String(row.input_json))),
    id: String(row.id),
    parentRunId: String(row.parent_run_id),
    taskId: String(row.task_id),
    mode: row.mode as DelegationRequest['mode'],
    state: row.state as DelegationRequest['state'],
    childRunId: row.child_run_id as string | null,
    createdAt: String(row.created_at),
  };
}

const limit = 30;
const noArgs = z.strictObject({});
const reviewInput = z.strictObject({
  verdict: z.enum(['pass', 'changes_requested', 'inconclusive']),
  summary: z.string().trim().min(1).max(2000),
});
const scriptInput = z.strictObject({ id: z.literal('git.diff-summary') });
const artifactInput = z.strictObject({
  taskId: z.string().min(1).max(80),
  checkpointId: z.string().min(1).max(80),
  artifactId: z.string().regex(/^[a-f0-9]{64}$/),
  byteRange: z.strictObject({
    start: z.int().min(0).max(12_000_000),
    length: z.int().min(1).max(4096),
  }),
});

export class DelegationQueue {
  private readonly automatic = new Map<string, number>();
  private readonly store: OperationalStore;

  constructor(store: OperationalStore) {
    this.store = store;
    // Process restart forfeits any consent whose provider turn had not been safely recorded.
    store.db.db
      .prepare("UPDATE delegation_requests SET state='blocked' WHERE state='claimed'")
      .run();
  }

  list(projectId: string): DelegationRequest[] {
    return this.store.db.db
      .prepare('SELECT * FROM delegation_requests WHERE project_id=? ORDER BY id DESC LIMIT ?')
      .all(projectId, limit)
      .map(decode);
  }

  get(projectId: string, id: string) {
    const row = this.store.db.db
      .prepare('SELECT * FROM delegation_requests WHERE project_id=? AND id=?')
      .get(projectId, id);
    if (!row)
      throw new OperationError('DELEGATION_UNAVAILABLE', 'Delegation is outside this project.');
    return { ...decode(row), policyVersion: Number(row.policy_version) };
  }

  dependenciesReady(ticket: DelegationRequest, projectId: string) {
    return (ticket.dependsOn ?? []).every((id) => {
      const dependency = this.get(projectId, id);
      return (
        dependency.taskId === ticket.taskId &&
        dependency.state === 'started' &&
        dependency.childRunId !== null &&
        this.store.get(projectId, dependency.childRunId)?.status === 'done'
      );
    });
  }

  update(
    projectId: string,
    id: string,
    expected: DelegationRequest['state'],
    next: DelegationRequest['state'],
    child: string | null = null,
  ) {
    return (
      this.store.db.db
        .prepare(
          'UPDATE delegation_requests SET state=?, child_run_id=? WHERE project_id=? AND id=? AND state=?',
        )
        .run(next, child, projectId, id, expected).changes === 1
    );
  }

  findAutomatic(projectId: string) {
    const now = Date.now();
    for (const [id, expires] of this.automatic) if (expires <= now) this.automatic.delete(id);
    return this.list(projectId).find(
      (ticket) =>
        ticket.state === 'pending' &&
        ticket.access === 'read_only' &&
        ticket.mode === 'semi_autonomous' &&
        this.automatic.has(ticket.parentRunId) &&
        this.dependenciesReady(ticket, projectId) &&
        this.store.get(projectId, ticket.parentRunId)?.status === 'done',
    );
  }

  tools({
    parent,
    mode,
    policyVersion,
    budget,
    isCurrent,
    providers,
    check,
    notify,
    runScript,
    handoff,
  }: {
    parent: OperationalAttempt;
    mode: DelegationRequest['mode'];
    policyVersion: number;
    budget: number;
    isCurrent(): boolean;
    providers: readonly ProviderId[];
    check(
      target: DelegationRequest['target'],
      role: DelegationRequest['role'],
      access: DelegationRequest['access'],
    ): void;
    notify(type: string, payload: Record<string, unknown>): void;
    runScript?: () => Promise<unknown>;
    handoff?: { checkpointId: string; artifact: ReturnType<typeof checkpointArtifact> };
  }): BridgeTool[] {
    if (mode === 'semi_autonomous') this.automatic.set(parent.id, Date.now() + 10 * 60_000);
    const admit = () => {
      if (!isCurrent() || this.store.get(parent.projectId, parent.id)?.status !== 'running')
        throw new Error('Coordinator unavailable.');
    };
    const checkpoint = (checkpointId: string) => {
      const attempt = this.store
        .list(parent.projectId, parent.taskId)
        .find((item) => item.checkpointId === checkpointId);
      const capsule = attempt?.capsule;
      if (!capsule) throw new Error('Checkpoint unavailable.');
      return { ...capsule, result: attempt?.result ?? capsule.result };
    };
    const artifact = (checkpointId: string, result: string | null) =>
      checkpointArtifact(parent.projectId, parent.taskId, checkpointId, result ?? '');
    return [
      {
        name: 'hs_peer_results',
        description:
          'Read recorded peer results in the current conversation. Review results are evidence only.',
        inputSchema: z.toJSONSchema(noArgs),
        call: (raw) => {
          admit();
          noArgs.parse(raw);
          const ids = new Set(
            this.store
              .list(parent.projectId, parent.taskId)
              .filter((run) => run.conversationId === parent.conversationId)
              .map((run) => run.id),
          );
          return this.list(parent.projectId)
            .filter(
              (ticket) =>
                ticket.taskId === parent.taskId &&
                (ticket.parentRunId === parent.id || ids.has(ticket.parentRunId)),
            )
            .map((ticket) => {
              const child = ticket.childRunId
                ? this.store.get(parent.projectId, ticket.childRunId)
                : null;
              return {
                id: ticket.id,
                role: ticket.role,
                status: child?.status ?? ticket.state,
                dependsOn: ticket.dependsOn,
                result: child?.status === 'done' ? child.result?.slice(0, 2048) : null,
              };
            });
        },
      },
      {
        name: 'hs_task_context',
        description: 'Read the active task and essential context scoped to this turn.',
        inputSchema: z.toJSONSchema(noArgs),
        call: (raw) => {
          admit();
          noArgs.parse(raw);
          const task = this.store.repos.tasks.getById(parent.taskId);
          if (task?.projectId !== parent.projectId) throw new Error('Task unavailable.');
          const context = this.store.repos.projectContext
            .essential(parent.projectId, task.id, parent.sessionId)
            .slice(0, 8)
            .map((entry) => ({ ...entry, body: redact(entry.body).slice(0, 500) }));
          const plan = this.store.repos.taskPlans.get(parent.projectId, task.id);
          return {
            taskId: task.id,
            title: redact(task.title),
            specRef: task.specRef,
            context,
            plan: {
              revision: plan.revision,
              steps: plan.steps.map(({ id, title, state, dependencies, evidence }) => ({
                id,
                title,
                state,
                dependencies,
                evidence,
              })),
            },
          };
        },
      },
      {
        name: 'hs_artifact_fetch',
        description:
          'Read a bounded byte range of the sanitized result referenced by hs_handoff_read.',
        inputSchema: z.toJSONSchema(artifactInput),
        call: (raw) => {
          admit();
          const input = artifactInput.parse(raw);
          if (input.taskId !== parent.taskId) throw new Error('Artifact unavailable.');
          const scope =
            handoff?.checkpointId === input.checkpointId &&
            handoff.artifact.artifactId === input.artifactId
              ? handoff.artifact
              : artifact(input.checkpointId, checkpoint(input.checkpointId).result);
          const end = input.byteRange.start + input.byteRange.length;
          if (scope.artifactId !== input.artifactId || end > scope.bytes.length)
            throw new Error('Artifact range unavailable.');
          return {
            encoding: 'base64',
            data: scope.bytes.subarray(input.byteRange.start, end).toString('base64'),
          };
        },
      },
      {
        name: 'hs_peers_status',
        description: 'Read quota and recent cache observations in the active project.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        call: (raw) => {
          noArgs.parse(raw);
          admit();
          const sessions = this.store.repos.sessions.list(
            parent.projectId,
            activeCacheProfiles(this.store.repos, parent.projectId),
          );
          return providers.map((provider) => ({
            provider,
            quota: this.store.repos.quota.listLatestWindows(provider),
            sessions: sessions
              .filter((session) => session.provider === provider)
              .slice(0, 5)
              .map(({ id, warmth, effectiveModel }) => ({ id, warmth, effectiveModel })),
            policyVersion,
          }));
        },
      },
      ...(runScript
        ? [
            {
              name: 'hs_run_script',
              description: 'Run the local read-only Git diff summary on this isolated worktree.',
              inputSchema: z.toJSONSchema(scriptInput),
              call: (raw: unknown) => {
                admit();
                scriptInput.parse(raw);
                return runScript();
              },
            },
          ]
        : []),
      {
        name: 'hs_handoff_read',
        description: 'Read the sanitized checkpoint evidence for this task.',
        inputSchema: {
          type: 'object',
          properties: { checkpointId: { type: 'string' } },
          required: ['checkpointId'],
          additionalProperties: false,
        },
        call: (raw) => {
          admit();
          const { checkpointId } = z.strictObject({ checkpointId: z.string().max(80) }).parse(raw);
          const { objective, specRef, headSha, treeStateHash, eventId, result } =
            checkpoint(checkpointId);
          const { artifactId, bytes } = artifact(checkpointId, result);
          const reference = {
            id: checkpointId,
            objective: redact(objective),
            specRef,
            headSha,
            treeStateHash,
            eventId,
            ...(bytes.length ? { artifact: { artifactId, bytes: bytes.length } } : {}),
          };
          return {
            ...reference,
            result:
              result &&
              redact(result).slice(0, Math.max(0, 2450 - JSON.stringify(reference).length)),
          };
        },
      },
      {
        name: 'hs_delegate_peer',
        description:
          'Queue a scoped peer turn. Isolated implementation writes require individual approval.',
        inputSchema: z.toJSONSchema(DelegationRequestSchema),
        call: (raw) => {
          admit();
          const input = DelegationRequestSchema.parse(raw);
          for (const id of input.dependsOn ?? []) {
            if (this.get(parent.projectId, id).taskId !== parent.taskId)
              throw new Error('Dependency is outside the task.');
          }
          if (input.target.speed !== 'standard' || input.target.serviceTier !== 'standard')
            throw new Error('Only standard coverage is allowed.');
          if ((input.role === 'implementation') !== (input.access === 'isolated_write'))
            throw new Error(
              'An implementation delegation requires separate isolated write approval.',
            );
          check(input.target, input.role, input.access);
          const sanitized = JSON.stringify({ ...input, prompt: redact(input.prompt) });
          const id = this.store.db.transaction(() => {
            const duplicate = this.store.db.db
              .prepare(
                "SELECT 1 FROM delegation_requests WHERE parent_run_id=? AND input_json=? AND state IN ('pending','claimed','started','blocked')",
              )
              .get(parent.id, sanitized);
            if (duplicate) throw new Error('This delegation is already recorded.');
            const counts = this.store.db.db
              .prepare(
                "SELECT count(*) AS n FROM delegation_requests WHERE task_id=? AND project_id=? AND state IN ('pending', 'claimed', 'started', 'blocked')",
              )
              .get(parent.taskId, parent.projectId);
            if (Number(counts?.n) >= Math.min(limit, budget))
              throw new Error('Delegation budget exceeded.');
            const id = ulid();
            this.store.db.db
              .prepare(
                "INSERT INTO delegation_requests VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)",
              )
              .run(
                id,
                parent.id,
                parent.projectId,
                parent.taskId,
                sanitized,
                mode,
                policyVersion,
                new Date().toISOString(),
              );
            return id;
          });
          notify('operation.delegation_requested', {
            id,
            role: input.role,
            provider: input.target.provider,
            access: input.access,
            mode,
          });
          return { id, state: 'pending' };
        },
      },
    ];
  }

  reviewTool(
    parent: OperationalAttempt,
    isCurrent: () => boolean,
    notify: (type: string, payload: Record<string, unknown>) => void,
  ): BridgeTool {
    let submitted = false;
    return {
      name: 'hs_submit_review',
      description: 'Record one independent review of this task. This is evidence for the desktop.',
      inputSchema: z.toJSONSchema(reviewInput),
      call: (raw) => {
        const review = reviewInput.parse(raw);
        if (submitted || !isCurrent() || parent.role !== 'review' || parent.access !== 'read_only')
          throw new Error('Independent review is unavailable.');
        notify('operation.review_submitted', {
          verdict: review.verdict,
          summary: redact(review.summary),
        });
        submitted = true;
        return { recorded: true };
      },
    };
  }
}
