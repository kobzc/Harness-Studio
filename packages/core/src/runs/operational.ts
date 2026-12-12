import { createHash, randomUUID } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  DispatchTarget,
  HarnessEvent,
  NativeLoginState,
  OperationalAttempt,
  OperationalPrepareSchema,
  OperationalProposal,
  Project,
  ProviderConnection,
  ProviderId,
  Task,
  WriteDraft,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { z } from 'zod';
import {
  AGY_CREDITS_DECLARATION_NEEDED,
  AGY_CREDITS_SOURCE,
  AGY_DECLARED_CREDITS_VERSION,
  AGY_GOOGLE_ONE_SOURCE,
} from '../adapters/operational/antigravity-observation.js';
import { codexAdapter } from '../adapters/operational/codex.js';
import {
  type NativeObservation,
  type OperationalAdapter,
  type ProviderTransport,
  type TurnRequest,
  type TurnResult,
  unchecked,
} from '../adapters/operational/contracts.js';
import { runOfficialLogin } from '../adapters/operational/process.js';
import { antigravityAdapter, claudeAdapter } from '../adapters/operational/stream-adapters.js';
import { ATTESTATION_TTL_MS, REQUIRED_ATTESTATIONS } from '../billing/attestations.js';
import {
  evaluateReadOnlyAdmission,
  type ProviderContext,
  type ReadOnlyAdmission,
} from '../billing/provider-context.js';
import { ToolApprovals } from '../bridge/approvals.js';
import { claudePermissionTool } from '../bridge/claude-permissions.js';
import { DelegationQueue } from '../bridge/delegation.js';
import { type BridgeTool, openMcpBridge } from '../bridge/mcp.js';
import { projectFileTools } from '../bridge/project-files.js';
import type { ProviderContextsRepo } from '../db/repos/provider-contexts.js';
import { sameFilesystemPath } from '../git/git.js';
import { createIsolatedWorktree, isolatedGitConfig } from '../git/isolated-worktree.js';
import { operationalBaseline, registeredOperationalWorktree } from '../git/project-workspace.js';
import { getGitStatus } from '../git/status.js';
import { fixtureTreeSnapshot } from '../git/tree-hash.js';
import { CommandNotFoundError } from '../proc/resolve-command.js';
import { redact } from '../raw/redact.js';
import { checkpointContext, continuationPlan } from './continuation.js';
import { OperationError } from './errors.js';
import type { OperationalStore } from './operational-store.js';
import { AssistedRewind } from './rewind.js';
import { publishWriteReview, writeReview } from './write-review.js';

export { OperationError } from './errors.js';

type Input = z.output<typeof OperationalPrepareSchema>;
type Guard = (
  taskId: string,
  target: DispatchTarget,
  access?: OperationalProposal['access'],
  role?: OperationalProposal['role'],
  runId?: string,
) => {
  policyVersion: number;
  quotaFloor: number;
  coordinator?: {
    individual?: boolean;
    effort?: string | null;
    provider: ProviderId;
    model: string;
    mode: 'copilot' | 'semi_autonomous';
    budget: number;
    depth: number;
  };
};
export const existingOperationalAdapters = {
  codex: codexAdapter,
  claude: claudeAdapter,
  antigravity: antigravityAdapter,
};
const proposalLifetime = 300_000;

export function antigravityCreditPreview(context: ProviderContext | null): ProviderContext | null {
  if (
    context?.provider !== 'antigravity' ||
    context.cliVersion !== AGY_DECLARED_CREDITS_VERSION ||
    !context.evidence.composition?.observations.some(
      (item) => item.source === AGY_CREDITS_SOURCE && item.value === AGY_CREDITS_DECLARATION_NEEDED,
    )
  )
    return null;
  // This only offers the native declaration. A fresh worker probe must supply execution evidence.
  return {
    ...context,
    evidence: {
      ...context.evidence,
      coverage: context.evidence.coverage.map((item) =>
        item.action === 'read_only_session' && item.verdict === 'excluded'
          ? { ...item, verdict: 'included' }
          : item,
      ),
    },
  };
}
const actionFor = (access: OperationalProposal['access']) =>
  access === 'isolated_write'
    ? ('isolated_write_session' as const)
    : ('read_only_session' as const);
const supports = (
  adapter: OperationalAdapter,
  version: string,
  access: OperationalProposal['access'],
  target: DispatchTarget,
  coordinator?: OperationalProposal['coordinator'],
) => {
  if (
    adapter.composesCoverage &&
    coordinator === 'semi_autonomous' &&
    adapter.supportsSemiAutonomousAdmission?.(version) !== true
  )
    return false;
  return access === 'isolated_write'
    ? adapter.supportsWriteAdmission?.(version) === true
    : adapter.supportsReadOnlyAdmission(version, target);
};

interface Preparation {
  proposal: OperationalProposal;
  project: Project;
  headSha: string;
  repository: string;
  binding: ReadOnlyAdmission | null;
  policyVersion: number;
  planRevision: number;
  transferContext?: string;
  userPrompt: string;
  delegation?: { id: string; parentSessionId: string; policyVersion: number };
}

export class OperationalService {
  readonly store: OperationalStore;
  readonly delegations: DelegationQueue;
  readonly approvals = new ToolApprovals();
  readonly rewinds: AssistedRewind;
  private readonly dataDir: string;
  private readonly readScript?: (
    projectId: string,
    taskId: string,
    cwd: string,
  ) => Promise<unknown>;
  private readonly adapters: Record<ProviderId, OperationalAdapter>;
  private readonly assertWritable?: () => void;
  private readonly notify: (event: HarnessEvent) => void;
  private readonly cache = new Map<ProviderId, NativeObservation>();
  private readonly probes = new Map<ProviderId, Promise<ProviderConnection>>();
  private readonly drafts = new Map<string, Preparation>();
  private readonly workers = new Map<string, AbortController>();
  private readonly logins = new Map<
    ProviderId,
    { state: NativeLoginState; controller: AbortController }
  >();
  private readonly draftWorktrees = new Map<string, Promise<WriteDraft>>();
  private closed = false;
  private maintenance?: ReturnType<typeof setInterval>;
  private maintaining = false;

  constructor(
    store: OperationalStore,
    dataDir: string,
    notify: (event: HarnessEvent) => void,
    adapters = existingOperationalAdapters,
    readScript?: OperationalService['readScript'],
    assertWritable?: () => void,
  ) {
    this.store = store;
    this.delegations = new DelegationQueue(store);
    this.rewinds = new AssistedRewind(store, dataDir, notify);
    this.dataDir = dataDir;
    this.notify = notify;
    this.adapters = adapters;
    this.readScript = readScript;
    this.assertWritable = assertWritable;
  }

  connections(): ProviderConnection[] {
    return Object.values(this.adapters).map(
      (adapter) =>
        this.observed(adapter.provider)?.connection ?? unchecked(adapter.provider, adapter.runtime),
    );
  }

  canSchedule(provider: ProviderId) {
    const current = this.observed(provider)?.connection.version;
    return !!current && this.adapters[provider].supportsReadOnlyAdmission(current);
  }

  hasReadOnlyProfile(target: DispatchTarget) {
    const version = this.observed(target.provider)?.connection.version;
    return !!version && this.adapters[target.provider].supportsReadOnlyAdmission(version, target);
  }

  directIdentity(provider: ProviderId) {
    const observation = this.observed(provider);
    if (
      !observation?.connection.version ||
      !this.adapters[provider].supportsReadOnlyAdmission(observation.connection.version)
    )
      return null;
    return observation.authorization?.identity ?? null;
  }

  async openDirectTransport(provider: ProviderId, cwd: string) {
    if (
      this.closed ||
      this.loginState(provider) === 'running' ||
      process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1'
    ) {
      throw new OperationError('NATIVE_UNAVAILABLE', 'The provider is unavailable.');
    }
    return this.adapters[provider].open(cwd);
  }

  async observeDirectTransport(
    transport: ProviderTransport,
    scope: NonNullable<Parameters<ProviderTransport['probe']>[0]>,
    profile?: Parameters<ProviderTransport['probe']>[1],
  ) {
    const provider = scope.target.provider;
    const discovery = this.store.repos.providerContexts.beginDiscovery(provider);
    try {
      const observation = await transport.probe(scope, profile);
      if (this.closed) return null;
      this.cache.set(provider, observation);
      return this.ingest(discovery, observation);
    } catch (error) {
      if (!this.closed)
        this.ingest(discovery, {
          connection: unchecked(provider, this.adapters[provider].runtime),
          authorization: null,
        });
      throw error;
    }
  }

  needsAccountConfirmation(provider: ProviderId) {
    return provider === 'antigravity' && this.adapters[provider].composesCoverage === true;
  }

  async probeTarget(project: Project, target: DispatchTarget) {
    if (
      !this.adapters[target.provider].composesCoverage ||
      this.closed ||
      this.loginState(target.provider) === 'running' ||
      process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1'
    )
      return this.probe(target.provider);
    await this.probes.get(target.provider);
    return this.readProvider(target.provider, {
      projectId: project.id,
      projectRoot: project.rootPath,
      target,
    });
  }

  loginState(provider: ProviderId): NativeLoginState {
    return this.logins.get(provider)?.state ?? 'idle';
  }

  beginLogin(provider: ProviderId): NativeLoginState {
    if (this.closed || process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1')
      throw new OperationError(
        'NATIVE_LOGIN_UNAVAILABLE',
        'Use the official provider application for authentication.',
      );
    if (this.loginState(provider) === 'running') return 'running';
    if (this.probes.has(provider) || this.workers.size)
      throw new OperationError(
        'NATIVE_LOGIN_BUSY',
        'Wait for the current operation before switching accounts.',
      );
    this.cache.delete(provider);
    this.store.repos.providerContexts.invalidate(provider);
    const controller = new AbortController();
    const job: { state: NativeLoginState; controller: AbortController } = {
      state: 'running',
      controller,
    };
    this.logins.set(provider, job);
    const { signal } = controller;
    const cwd = join(this.dataDir, 'provider-discovery');
    void mkdir(cwd, { recursive: true })
      .then(() => runOfficialLogin(provider === 'antigravity' ? 'agy' : provider, cwd, signal))
      .then((ok) => {
        job.state = signal.aborted ? 'cancelled' : ok ? 'complete' : 'failed';
      })
      .catch(() => {
        job.state = signal.aborted ? 'cancelled' : 'failed';
      });
    return job.state;
  }

  cancelLogin(provider: ProviderId): NativeLoginState {
    const job = this.logins.get(provider);
    if (job?.state === 'running') job.controller.abort();
    return this.loginState(provider);
  }

  publishQueueState(run: OperationalAttempt, eligible: boolean) {
    this.notify(this.store.append(run, 'operation.queue_observed', { eligible }));
  }

  installMaintenance(sweep: () => Promise<void>) {
    if (this.maintenance) return;
    this.maintenance = setInterval(() => {
      if (
        this.closed ||
        this.maintaining ||
        process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1'
      )
        return;
      this.maintaining = true;
      void sweep()
        .catch(() => undefined)
        .finally(() => {
          this.maintaining = false;
        });
    }, 30_000);
    this.maintenance.unref();
  }

  createWriteDraft(project: Project, taskId: string, revalidate: () => void) {
    const key = `${project.id}:${taskId}`;
    const existing = this.draftWorktrees.get(key);
    if (existing) return existing;
    const work = this.prepareWriteDraft(project, taskId, revalidate).finally(() =>
      this.draftWorktrees.delete(key),
    );
    this.draftWorktrees.set(key, work);
    return work;
  }

  ownsWorktree(project: Project, path: string) {
    return registeredOperationalWorktree(project, this.dataDir, path);
  }

  private async prepareWriteDraft(
    project: Project,
    taskId: string,
    revalidate: () => void,
  ): Promise<WriteDraft> {
    const root = await realpath(project.rootPath);
    if (!sameFilesystemPath(root, project.rootPath))
      throw new OperationError('WORKTREE_CHANGED', 'The project root changed.');
    let draft = this.store.db.db
      .prepare(`SELECT id, task_id AS taskId, worktree, base_sha AS baseSha
      FROM workspace_drafts WHERE project_id = ? AND task_id = ?`)
      .get(project.id, taskId) as WriteDraft | undefined;
    const { repository, head } = await operationalBaseline(project, this.dataDir);
    if (!draft) {
      const dir = join(this.dataDir, 'worktrees');
      await mkdir(dir, { recursive: true });
      const id = `draft_${ulid()}`;
      draft = { id, taskId, worktree: join(await realpath(dir), id), baseSha: head };
      revalidate();
      this.store.db.db
        .prepare('INSERT INTO workspace_drafts VALUES (?, ?, ?, ?, ?)')
        .run(id, project.id, taskId, head, draft.worktree);
    }
    if (!(await registeredOperationalWorktree(project, this.dataDir, draft.worktree))) {
      revalidate();
      await createIsolatedWorktree(repository, this.dataDir, draft.worktree, draft.baseSha);
    }
    return draft;
  }

  private getWriteDraft(projectId: string, draftId: string): WriteDraft {
    const draft = this.store.db.db
      .prepare(`SELECT id, task_id AS taskId, worktree, base_sha AS baseSha
      FROM workspace_drafts WHERE project_id = ? AND id = ?`)
      .get(projectId, draftId) as WriteDraft | undefined;
    if (!draft)
      throw new OperationError('REVIEW_UNAVAILABLE', 'The draft is unavailable in this project.');
    return draft;
  }

  reviewWriteDraft(project: Project, id: string) {
    return writeReview(project, this.getWriteDraft(project.id, id), this.dataDir);
  }

  adoptWriteRun(project: Project, runId: string): WriteDraft {
    return this.store.db.transaction(() => {
      const run = this.get(project.id, runId);
      if (
        run.status !== 'done' ||
        run.access !== 'isolated_write' ||
        !run.worktree ||
        this.store.active(project.id, run.taskId)
      ) {
        throw new OperationError(
          'REVIEW_UNAVAILABLE',
          'A finished isolated write run is required.',
        );
      }
      const existing = this.store.db.db
        .prepare(`SELECT id, task_id AS taskId, worktree, base_sha AS baseSha
        FROM workspace_drafts WHERE project_id = ? AND task_id = ?`)
        .get(project.id, run.taskId) as WriteDraft | undefined;
      if (existing) {
        if (existing.worktree === run.worktree) return existing;
        throw new OperationError(
          'REVIEW_UNAVAILABLE',
          'Another draft already belongs to this task.',
        );
      }
      const draft = {
        id: `draft_${ulid()}`,
        taskId: run.taskId,
        worktree: run.worktree,
        baseSha: run.baseSha,
      };
      this.store.db.db
        .prepare('INSERT INTO workspace_drafts VALUES (?, ?, ?, ?, ?)')
        .run(draft.id, project.id, draft.taskId, draft.baseSha, draft.worktree);
      return draft;
    });
  }

  publishWriteDraft(project: Project, id: string, digest: string, revalidate: () => void) {
    return publishWriteReview(
      project,
      this.getWriteDraft(project.id, id),
      digest,
      this.dataDir,
      revalidate,
    );
  }

  private observed(provider: ProviderId) {
    const observation = this.cache.get(provider);
    const ts = observation?.connection.observedAt;
    return ts && Date.now() - Date.parse(ts) < proposalLifetime ? observation : null;
  }

  async probe(provider: ProviderId): Promise<ProviderConnection> {
    if (this.loginState(provider) === 'running')
      return unchecked(provider, this.adapters[provider].runtime);
    if (this.closed || process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1') {
      const connection: ProviderConnection = {
        ...unchecked(provider, this.adapters[provider].runtime),
        state: 'unavailable',
        observedAt: new Date().toISOString(),
      };
      if (!this.closed) this.cache.set(provider, { connection, authorization: null });
      return connection;
    }
    const pending = this.probes.get(provider);
    if (pending) return pending;
    const operation = this.readProvider(provider).finally(() => this.probes.delete(provider));
    this.probes.set(provider, operation);
    return operation;
  }

  private async readProvider(
    provider: ProviderId,
    scope?: Parameters<ProviderTransport['probe']>[0],
  ) {
    const adapter = this.adapters[provider];
    const discovery = this.store.repos.providerContexts.beginDiscovery(provider);
    let transport: ProviderTransport | undefined;
    let observation: NativeObservation;
    try {
      const cwd = join(this.dataDir, 'provider-discovery');
      await mkdir(cwd, { recursive: true });
      transport = await adapter.open(cwd);
      observation = await transport.probe(scope);
    } catch (error) {
      observation = {
        connection: {
          ...unchecked(provider, adapter.runtime),
          state: error instanceof CommandNotFoundError ? 'not_installed' : 'unavailable',
          observedAt: new Date().toISOString(),
        },
        authorization: null,
      };
    } finally {
      await transport?.close().catch(() => undefined);
    }
    if (!this.closed) {
      this.cache.set(provider, observation);
      this.ingest(discovery, observation);
      this.store.repos.productRecords.recordCatalog(observation.connection);
    }
    return observation.connection;
  }

  private ingest(
    discovery: ReturnType<ProviderContextsRepo['beginDiscovery']>,
    observation: NativeObservation,
  ) {
    const repo = this.store.repos.providerContexts;
    if (observation.revokeBillingAttestation)
      for (const { name } of REQUIRED_ATTESTATIONS[discovery.provider])
        repo.revokeAttestation(discovery.provider, name);
    const auth = observation.authorization;
    const identity = auth?.identity ?? {
      nativeAccountId: null,
      nativeWorkspaceId: null,
      mode: observation.connection.auth === 'api_key' ? ('api_key' as const) : ('unknown' as const),
      planRaw: null,
      plan: 'unknown' as const,
      source: `${observation.connection.runtime}${observation.connection.state === 'sign_in_required' ? ':signed_out' : ''}`,
    };
    // A weaker observation invalidates prior admission from this process.
    const context = repo.finishDiscovery(discovery, identity);
    if (!context || !auth || !repo.recordEvidence(context, auth.evidence)) return null;
    return repo.current(discovery.provider);
  }

  async prepare(
    request: Input,
    project: Project,
    task: Task,
    guard: Guard,
  ): Promise<OperationalProposal> {
    const root = await realpath(project.rootPath);
    if (!sameFilesystemPath(root, project.rootPath))
      throw new OperationError('WORKTREE_CHANGED', 'The project root changed.');
    if (!project.allowedProviders.includes(request.target.provider)) {
      throw new OperationError(
        'OPERATION_TARGET_DENIED',
        'The provider is unavailable for this project policy.',
      );
    }
    const { repository, head: headSha } = await operationalBaseline(project, this.dataDir);
    const access = request.access ?? 'read_only';
    const resume = request.previousRunId ? 'native' : (request.resume ?? 'capsule');
    const role = request.role ?? 'implementation';
    if (role !== 'implementation' && (access !== 'read_only' || request.checkpointId))
      throw new OperationError(
        'OPERATION_ROUTE_DENIED',
        'A delegated analysis or review requires a new read-only session.',
      );
    if (resume === 'native' && !request.checkpointId && !request.previousRunId)
      throw new OperationError('NATIVE_RESUME_UNAVAILABLE', 'A verified checkpoint is required.');
    const route = guard(task.id, request.target, access, role);
    const { quotaFloor } = route;
    const taskPlan = this.store.repos.taskPlans.get(project.id, task.id);
    const step = request.stepId
      ? taskPlan.steps.find((item) => item.id === request.stepId)
      : undefined;
    if (
      request.stepId &&
      (!step ||
        step.state === 'done' ||
        step.state === 'blocked' ||
        step.dependencies.some(
          (id) => taskPlan.steps.find((item) => item.id === id)?.state !== 'done',
        ))
    )
      throw new OperationError(
        'PLAN_STEP_NOT_READY',
        'The plan step or one of its dependencies is unavailable.',
      );
    if (
      request.coordinator &&
      (role !== 'implementation' ||
        access !== 'read_only' ||
        request.checkpointId ||
        request.target.provider !== route.coordinator?.provider ||
        request.target.model !== route.coordinator.model ||
        (route.coordinator.effort != null && request.target.effort !== route.coordinator.effort) ||
        request.coordinator !== route.coordinator.mode ||
        route.coordinator.depth <= 1)
    )
      throw new OperationError(
        'COORDINATOR_UNAVAILABLE',
        'The active policy does not allow this coordinator.',
      );
    const adapter = this.adapters[request.target.provider];
    if (
      adapter.composesCoverage &&
      !this.closed &&
      this.loginState(adapter.provider) !== 'running' &&
      process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS !== '1'
    ) {
      await this.readProvider(adapter.provider, {
        projectId: project.id,
        projectRoot: project.rootPath,
        target: request.target,
        action: actionFor(access),
      });
    }
    const context = this.store.repos.providerContexts.current(request.target.provider);
    const creditPreview = access === 'read_only' ? antigravityCreditPreview(context) : null;
    const admission = evaluateReadOnlyAdmission(
      creditPreview ?? context,
      project,
      request.target,
      quotaFloor,
      Date.now(),
      undefined,
      actionFor(access),
    );
    const version = this.observed(request.target.provider)?.connection.version;
    const approved =
      admission.allowed &&
      !!version &&
      supports(adapter, version, access, request.target, request.coordinator) &&
      !this.store.db.db
        .prepare(
          'SELECT 1 FROM operational_model_blocks WHERE provider=? AND cli_version=? AND target_json=?',
        )
        .get(request.target.provider, version, JSON.stringify(request.target));
    const attestation = context?.evidence.attestations.find(
      (item) =>
        item.projectId === project.id && item.value && item.source === 'native_user_confirmation',
    );
    const source = request.checkpointId
      ? this.store
          .list(project.id, task.id)
          .find(
            (attempt) =>
              attempt.checkpointId === request.checkpointId &&
              !attempt.continuedByRunId &&
              attempt.status !== 'reconciliation_required',
          )
      : undefined;
    if (request.checkpointId && !source)
      throw new OperationError(
        'CHECKPOINT_UNAVAILABLE',
        'The requested checkpoint is unavailable.',
      );
    const queued = source?.queue ? source : undefined;
    const continuation = queued
      ? continuationPlan(queued, [], this.store.repos.projectContext, Date.now(), taskPlan)
      : null;
    if (queued && (!continuation?.context || continuation.state === 'expired')) {
      throw new OperationError('CHECKPOINT_UNAVAILABLE', 'The queued checkpoint requires review.');
    }
    const transfer =
      source && !queued && resume === 'capsule'
        ? checkpointContext(source, this.store.repos.projectContext, taskPlan)?.context
        : undefined;
    if (source && !queued && resume === 'capsule' && !transfer)
      throw new OperationError(
        'CHECKPOINT_UNAVAILABLE',
        'The checkpoint cannot fit within the transfer budget.',
      );
    const previousPolicy =
      source &&
      this.store.db.db.prepare('SELECT policy_version FROM runs WHERE id=?').get(source.id)
        ?.policy_version;
    const policyUpdate =
      !queued &&
      resume === 'native' &&
      typeof previousPolicy === 'number' &&
      previousPolicy < route.policyVersion
        ? `[Policy Update v${route.policyVersion}: Use the current route restrictions for this turn. Previous permissions do not carry forward.]`
        : null;
    const prompt =
      continuation?.context ??
      [
        redact(request.prompt),
        transfer,
        step && `Plan step: ${step.title}\n${step.body}`,
        policyUpdate,
      ]
        .filter(Boolean)
        .join('\n\n');
    if (prompt.length > 80_000) {
      throw new OperationError(
        'OPERATION_CONTEXT_TOO_LARGE',
        'Review the prompt in Prompt Lab before preparing a turn.',
      );
    }
    const waitingForReset =
      queued?.provider === request.target.provider &&
      queued.queue &&
      Date.parse(queued.queue.nextCheckAt) > Date.now();
    const proposal: OperationalProposal = {
      id: randomUUID(),
      projectId: project.id,
      taskId: task.id,
      taskTitle: task.title,
      target: request.target,
      prompt,
      checkpointId: request.checkpointId ?? null,
      ...(request.previousRunId ? { previousRunId: request.previousRunId } : {}),
      ...(step ? { stepId: step.id } : {}),
      ...(context?.evidence.composition
        ? {
            coverageBasis: {
              source:
                request.target.provider === 'codex' ? ('observed' as const) : ('declared' as const),
              plan: context.plan,
              ...(attestation
                ? {
                    attestationExpiresAt: new Date(
                      Date.parse(attestation.attestedAt) + ATTESTATION_TTL_MS,
                    ).toISOString(),
                  }
                : {}),
            },
          }
        : {}),
      access,
      resume,
      role,
      requiresAccountConfirmation: this.needsAccountConfirmation(request.target.provider),
      ...(creditPreview ? { requiresZeroCreditConfirmation: true } : {}),
      ...(request.coordinator ? { coordinator: request.coordinator } : {}),
      authorization:
        approved && !waitingForReset ? 'requires_confirmation' : 'awaiting_native_evidence',
      ...(waitingForReset
        ? { blockReason: 'quota_exhausted' as const }
        : !admission.allowed
          ? { blockReason: admission.reason }
          : !approved
            ? { blockReason: 'runtime_unavailable' as const }
            : {}),
      expiresAt: new Date(Date.now() + proposalLifetime).toISOString(),
    };
    for (const [id, draft] of this.drafts)
      if (Date.parse(draft.proposal.expiresAt) <= Date.now()) this.drafts.delete(id);
    if (this.drafts.size >= 32) this.drafts.delete(this.drafts.keys().next().value ?? '');
    this.drafts.set(proposal.id, {
      proposal,
      project,
      headSha,
      repository,
      binding: approved && !waitingForReset ? admission.binding : null,
      policyVersion: route.policyVersion,
      planRevision: taskPlan.revision,
      userPrompt: source?.capsule?.originalPrompt ?? redact(request.prompt).slice(0, 10_000),
      ...(transfer ? { transferContext: transfer } : {}),
    });
    return proposal;
  }

  get(projectId: string, runId: string) {
    const attempt = this.store.get(projectId, runId);
    if (!attempt)
      throw new OperationError('OPERATION_NOT_FOUND', 'The run was not found in this project.');
    return attempt;
  }

  describe(projectId: string, proposalId: string) {
    const draft = this.drafts.get(proposalId);
    if (
      !draft ||
      draft.project.id !== projectId ||
      Date.parse(draft.proposal.expiresAt) <= Date.now()
    ) {
      throw new OperationError(
        'OPERATION_EXPIRED',
        'Prepare the operation again before confirming.',
      );
    }
    return draft.proposal;
  }

  async prepareDelegation(project: Project, id: string, guard: Guard) {
    const ticket = this.delegations.get(project.id, id);
    const parent = this.get(project.id, ticket.parentRunId);
    const task = this.store.repos.tasks.getById(ticket.taskId);
    const current = guard(ticket.taskId, ticket.target, ticket.access, ticket.role);
    if (
      !task ||
      task.projectId !== project.id ||
      parent.status !== 'done' ||
      ticket.state !== 'pending' ||
      !this.delegations.dependenciesReady(ticket, project.id) ||
      current.policyVersion !== ticket.policyVersion
    )
      throw new OperationError(
        'DELEGATION_UNAVAILABLE',
        'Wait for the coordinator to finish in this policy.',
      );
    const proposal = await this.prepare(
      {
        projectId: project.id,
        taskId: task.id,
        target: ticket.target,
        prompt: ticket.prompt,
        role: ticket.role,
        access: ticket.access,
      },
      project,
      task,
      guard,
    );
    const draft = this.drafts.get(proposal.id);
    if (draft)
      draft.delegation = {
        id,
        parentSessionId: parent.sessionId,
        policyVersion: ticket.policyVersion,
      };
    return proposal;
  }

  async confirm(
    projectId: string,
    proposalId: string,
    guard: Guard,
    authorization?: {
      accountConfirmed?: boolean;
      zeroCreditConfirmed?: boolean;
      consumeFuture?: () => void;
    },
  ) {
    this.assertWritable?.();
    const draft = this.drafts.get(proposalId);
    if (
      !draft ||
      draft.project.id !== projectId ||
      Date.parse(draft.proposal.expiresAt) <= Date.now()
    ) {
      throw new OperationError(
        'OPERATION_EXPIRED',
        'Prepare the operation again before confirming.',
      );
    }
    this.drafts.delete(proposalId);
    const { project, proposal, binding } = draft;
    if (
      this.needsAccountConfirmation(proposal.target.provider) &&
      authorization?.accountConfirmed !== true
    )
      throw new OperationError(
        'ACCOUNT_CONFIRMATION_REQUIRED',
        'Confirm the Antigravity account for this turn.',
      );
    const antigravityCreditConfirmedAt =
      proposal.requiresZeroCreditConfirmation &&
      authorization?.accountConfirmed &&
      authorization.zeroCreditConfirmed
        ? Date.now()
        : undefined;
    if (proposal.requiresZeroCreditConfirmation && antigravityCreditConfirmedAt === undefined)
      throw new OperationError(
        'ACCOUNT_CONFIRMATION_REQUIRED',
        'Confirm the current Google One zero balance for this Antigravity account.',
      );
    if (
      draft.delegation &&
      this.delegations.get(projectId, draft.delegation.id).state !== 'pending'
    )
      throw new OperationError('DELEGATION_UNAVAILABLE', 'The delegation was already resolved.');
    if (this.closed || process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1' || !binding) {
      throw new OperationError(
        'OPERATION_EVIDENCE_UNAVAILABLE',
        'Authenticated coverage for this exact target is unavailable.',
      );
    }
    const { policyVersion, quotaFloor, coordinator } = guard(
      proposal.taskId,
      proposal.target,
      proposal.access,
      proposal.role,
    );
    if (policyVersion !== draft.policyVersion)
      throw new OperationError('OPERATION_CONTEXT_CHANGED', 'Routing changed after the preview.');
    const taskPlan = this.store.repos.taskPlans.get(projectId, proposal.taskId);
    if (taskPlan.revision !== draft.planRevision)
      throw new OperationError(
        'OPERATION_CONTEXT_CHANGED',
        'The task plan changed after the preview.',
      );
    if (
      proposal.coordinator &&
      (proposal.coordinator !== coordinator?.mode ||
        coordinator.provider !== proposal.target.provider ||
        coordinator.model !== proposal.target.model ||
        (coordinator.effort != null && proposal.target.effort !== coordinator.effort) ||
        coordinator.depth <= 1)
    )
      throw new OperationError('COORDINATOR_UNAVAILABLE', 'The coordinator policy changed.');
    const context = this.store.repos.providerContexts.current(proposal.target.provider);
    const preview =
      antigravityCreditConfirmedAt === undefined ? null : antigravityCreditPreview(context);
    const admission = evaluateReadOnlyAdmission(
      preview ?? context,
      project,
      proposal.target,
      quotaFloor,
      Date.now(),
      binding,
      actionFor(proposal.access),
    );
    if (!admission.allowed)
      throw new OperationError(
        'OPERATION_CONTEXT_CHANGED',
        'The approved context expired or changed.',
      );
    if (proposal.target.serviceTier !== 'standard' || proposal.target.speed !== 'standard') {
      throw new OperationError(
        'OPERATION_TARGET_DENIED',
        'The operational target has not been validated.',
      );
    }
    const observation = this.observed(proposal.target.provider);
    if (
      !observation?.connection.version ||
      !supports(
        this.adapters[proposal.target.provider],
        observation.connection.version,
        proposal.access,
        proposal.target,
        proposal.coordinator,
      )
    )
      throw new OperationError(
        'OPERATION_EVIDENCE_UNAVAILABLE',
        'The provider runtime needs a current observation.',
      );

    const history = this.store.list(project.id, proposal.taskId);
    const [latest] = history;
    const awaitingCheckpoint = history.find(
      (attempt) => attempt.checkpointId && !attempt.continuedByRunId,
    );
    const checkpointSource =
      proposal.checkpointId && awaitingCheckpoint?.checkpointId === proposal.checkpointId
        ? awaitingCheckpoint
        : null;
    const selectedTurn = proposal.previousRunId
      ? this.store.get(projectId, proposal.previousRunId)
      : null;
    const previous =
      selectedTurn &&
      selectedTurn.taskId === proposal.taskId &&
      selectedTurn.status === 'done' &&
      selectedTurn.coordinator === (proposal.coordinator ?? null) &&
      (selectedTurn.role ?? 'implementation') === proposal.role &&
      !history.some((run) => run.previousRunId === selectedTurn.id)
        ? selectedTurn
        : null;
    if (proposal.previousRunId && (!previous?.worktree || awaitingCheckpoint))
      throw new OperationError(
        'NATIVE_RESUME_UNAVAILABLE',
        'Resume the latest completed turn of this conversation.',
      );
    const source = checkpointSource ?? previous;
    if (
      proposal.checkpointId &&
      (!source?.worktree ||
        !source.capsule ||
        source.queue?.state === 'expired_needs_review' ||
        source.status === 'reconciliation_required')
    ) {
      throw new OperationError(
        'CHECKPOINT_UNAVAILABLE',
        'The checkpoint is unavailable for this task.',
      );
    }
    if (!source && awaitingCheckpoint) {
      throw new OperationError(
        'CHECKPOINT_REQUIRED',
        'Continue the task from its saved checkpoint.',
      );
    }
    if (source?.queue && Date.parse(source.queue.expiresAt) <= Date.now()) {
      throw new OperationError('CHECKPOINT_UNAVAILABLE', 'The wait expired and requires review.');
    }
    if (
      source?.queue &&
      continuationPlan(source, [], this.store.repos.projectContext, Date.now(), taskPlan)
        ?.context !== proposal.prompt
    )
      throw new OperationError(
        'OPERATION_CONTEXT_CHANGED',
        'The queued context changed after approval.',
      );
    if (
      source?.queue &&
      source.provider === proposal.target.provider &&
      !this.store.queueMatches(source.id, binding)
    ) {
      throw new OperationError(
        'OPERATION_CONTEXT_CHANGED',
        'The queued account or workspace changed.',
      );
    }
    const native =
      source && proposal.resume === 'native'
        ? this.store.nativeResume(source, binding, observation.connection.runtime)
        : undefined;
    if (proposal.resume === 'native' && !native)
      throw new OperationError(
        'NATIVE_RESUME_UNAVAILABLE',
        'The provider session cannot be resumed in this context.',
      );
    if (native && source) {
      const pressure = this.store.db.db
        .prepare(`SELECT json_extract(payload_json,'$.fraction') AS value FROM events
        WHERE run_id=? AND origin='core' AND type='context.pressure' ORDER BY ts DESC LIMIT 1`)
        .get(source.id)?.value;
      const limit = this.store.repos.settings.get<number>(`cache_threshold:${projectId}`) ?? 70;
      if (typeof pressure === 'number' && pressure * 100 >= limit)
        throw new OperationError(
          'NATIVE_RESUME_CONTEXT_FULL',
          'The session exceeded the project context limit. Transfer the checkpoint to a new session.',
        );
    }
    const id = `op_${ulid()}`;
    const selectedRoot = await realpath(project.rootPath);
    if (!sameFilesystemPath(selectedRoot, project.rootPath))
      throw new OperationError('WORKTREE_CHANGED', 'The project root changed.');
    const { repository, head } = await operationalBaseline(project, this.dataDir);
    if (head !== draft.headSha || !sameFilesystemPath(repository, draft.repository))
      throw new OperationError('WORKTREE_CHANGED', 'The baseline changed after approval.');
    const worktrees = join(this.dataDir, 'worktrees');
    await mkdir(worktrees, { recursive: true });
    const worktree = source?.worktree ?? join(await realpath(worktrees), id);
    this.store.db.transaction(() => {
      const current = guard(proposal.taskId, proposal.target, proposal.access, proposal.role);
      if (
        this.closed ||
        current.policyVersion !== policyVersion ||
        (draft.delegation && draft.delegation.policyVersion !== current.policyVersion) ||
        this.store.active(project.id, proposal.taskId)
      ) {
        throw new OperationError(
          'OPERATION_ACTIVE_OR_CHANGED',
          'The task already has an active run or its policy changed.',
        );
      }
      if (this.store.list(project.id, proposal.taskId)[0]?.id !== latest?.id) {
        throw new OperationError(
          'OPERATION_ACTIVE_OR_CHANGED',
          'The task history changed during admission.',
        );
      }
      this.store.insert({
        id,
        projectId,
        taskId: proposal.taskId,
        target: proposal.target,
        runtime: observation.connection.runtime,
        version: observation.connection.version ?? '',
        baseSha: source?.baseSha ?? head,
        worktree,
        policyVersion,
        source,
        binding,
        role: proposal.role,
        parentSessionId: draft.delegation?.parentSessionId,
        previousRunId: proposal.previousRunId,
        stepId: proposal.stepId,
        prompt: draft.userPrompt,
        coordinator: proposal.coordinator,
      });
      if (
        draft.delegation &&
        !this.delegations.update(projectId, draft.delegation.id, 'pending', 'started', id)
      )
        throw new OperationError('DELEGATION_UNAVAILABLE', 'The delegation was already resolved.');
    });
    const attempt = this.get(projectId, id);
    const worker = new AbortController();
    this.workers.set(id, worker);
    void this.run(attempt, draft, source, policyVersion, binding, guard, worker, native, {
      ...authorization,
      antigravityCreditConfirmedAt,
    })
      .catch(() => undefined)
      .finally(() => this.workers.delete(id));
    return attempt;
  }

  private async run(
    attempt: OperationalAttempt,
    draft: Preparation,
    source: OperationalAttempt | null,
    policyVersion: number,
    binding: ReadOnlyAdmission,
    guard: Guard,
    worker: AbortController,
    native?: string,
    authorization?: NonNullable<Parameters<OperationalService['confirm']>[3]> & {
      antigravityCreditConfirmedAt?: number;
    },
  ) {
    const { signal } = worker;
    const { project, proposal } = draft;
    const worktree = attempt.worktree ?? '';
    let transport: ProviderTransport | undefined;
    let bridge: Awaited<ReturnType<typeof openMcpBridge>> | undefined;
    let sent = false;
    let activeBinding: ReadOnlyAdmission | undefined;
    let progressCount = 0;
    let lastNotification = 0;
    let partial = '';
    let baseline: Awaited<ReturnType<typeof fixtureTreeSnapshot>> | null = null;
    let result: TurnResult | null = null;
    let failure = 'admission_failed';
    let failureDetail: string | undefined;
    let invalidated = false;
    let closeFailed = false;
    let queueReset: string | undefined;
    try {
      if (source) {
        const registered = await registeredOperationalWorktree(project, this.dataDir, worktree);
        if (!registered) throw new Error('Checkpoint worktree moved');
        baseline = await fixtureTreeSnapshot(worktree);
        if (source.headSha !== baseline.headSha || source.treeStateHash !== baseline.treeStateHash)
          throw new Error('Checkpoint tree changed');
      } else {
        await createIsolatedWorktree(draft.repository, this.dataDir, worktree, attempt.baseSha);
        baseline = await fixtureTreeSnapshot(worktree);
      }
      signal.throwIfAborted();
      transport = await this.adapters[attempt.provider].open(worktree);
      const provider = transport;
      const approveTool: NonNullable<TurnRequest['approveTool']> = (operation, paths, detail) =>
        this.approvals.ask({
          projectId: project.id,
          runId: attempt.id,
          worktree,
          operation,
          paths,
          detail,
          signal,
          check: () => {
            if (
              this.closed ||
              !sent ||
              !activeBinding ||
              (operation === 'isolated_patch' && proposal.access !== 'isolated_write')
            )
              return false;
            const current = guard(
              proposal.taskId,
              proposal.target,
              proposal.access,
              proposal.role,
              attempt.id,
            );
            return (
              current.policyVersion === policyVersion &&
              evaluateReadOnlyAdmission(
                this.store.repos.providerContexts.current(attempt.provider),
                project,
                proposal.target,
                current.quotaFloor,
                Date.now(),
                activeBinding,
                actionFor(proposal.access),
              ).allowed
            );
          },
          notify: (card, state) =>
            this.notify(this.store.append(attempt, 'operation.approval', { ...card, state })),
        });
      const isCurrent = () => {
        const context = this.store.repos.providerContexts.current(attempt.provider);
        return (
          !this.closed &&
          !signal.aborted &&
          sent &&
          !!activeBinding &&
          context?.accountRef === activeBinding.accountRef &&
          context.workspaceRef === activeBinding.workspaceRef &&
          context.generation === activeBinding.generation &&
          guard(proposal.taskId, proposal.target, proposal.access, proposal.role, attempt.id)
            .policyVersion === policyVersion
        );
      };
      const notifyBridge = (type: string, payload: Record<string, unknown>) =>
        this.notify(this.store.append(attempt, type, payload));
      const tools: BridgeTool[] = [];
      const gitConfig = await isolatedGitConfig(worktree, this.dataDir);
      tools.push(
        ...projectFileTools(
          project.rootPath,
          proposal.access === 'isolated_write',
          signal,
          async () => {
            if (!isCurrent()) throw new Error('Project context is no longer authorized.');
          },
          {
            root: worktree,
            base: attempt.baseSha,
            gitConfig,
            approve: (path, detail) => approveTool('isolated_patch', [path], detail),
          },
        ),
      );
      if (proposal.coordinator) {
        const { coordinator } = guard(
          proposal.taskId,
          proposal.target,
          proposal.access,
          proposal.role,
          attempt.id,
        );
        if (coordinator?.mode !== proposal.coordinator)
          throw new Error('Coordinator policy changed.');
        tools.push(
          ...this.delegations.tools({
            parent: attempt,
            mode: proposal.coordinator,
            policyVersion,
            budget: coordinator.budget,
            providers: coordinator.individual ? [attempt.provider] : project.allowedProviders,
            isCurrent,
            check: (target, role, access) => {
              if (coordinator.individual && target.provider !== attempt.provider)
                throw new Error(
                  'The individual coordinator can only delegate within its provider.',
                );
              if (role === 'review' && target.provider === attempt.provider)
                throw new Error('Peer review requires a different provider.');
              if (guard(proposal.taskId, target, access, role).policyVersion !== policyVersion)
                throw new Error('Delegation policy changed.');
            },
            notify: notifyBridge,
            runScript: this.readScript
              ? async () => {
                  if (!isCurrent() || !sameFilesystemPath(await realpath(worktree), worktree))
                    throw new Error('Worktree changed.');
                  return this.readScript?.(project.id, attempt.taskId, worktree);
                }
              : undefined,
          }),
        );
      }
      if (source && !proposal.coordinator && proposal.resume === 'capsule') {
        const context = checkpointContext(
          source,
          this.store.repos.projectContext,
          this.store.repos.taskPlans.get(project.id, proposal.taskId),
        );
        tools.push(
          ...this.delegations
            .tools({
              parent: attempt,
              mode: 'copilot',
              policyVersion,
              budget: 0,
              providers: project.allowedProviders,
              isCurrent,
              check: () => undefined,
              notify: notifyBridge,
              ...(source.checkpointId && context?.overflow
                ? { handoff: { checkpointId: source.checkpointId, artifact: context.overflow } }
                : {}),
            })
            .filter(({ name }) =>
              ['hs_task_context', 'hs_handoff_read', 'hs_artifact_fetch'].includes(name),
            ),
        );
      }
      if (proposal.role === 'review')
        tools.push(this.delegations.reviewTool(attempt, isCurrent, notifyBridge));
      if (attempt.provider === 'claude' && proposal.access === 'isolated_write')
        tools.push(claudePermissionTool(approveTool));
      if (tools.length) bridge = await openMcpBridge(tools, signal);
      result = await provider.run({
        worktree,
        target: proposal.target,
        access: proposal.access,
        resumeSession: native,
        signal,
        prompt: `Use the Harness Studio MCP tools list_project_files and read_project_text to inspect the live project including untracked and uncommitted files. The native working directory is an isolated run worktree and may contain older files. Use save_project_text for authorized changes in the worktree.\n\n${proposal.prompt}`,
        projectContext: true,
        beforeSend: async (profile) => {
          this.assertWritable?.();
          if (this.loginState(attempt.provider) === 'running')
            throw new Error('Provider login in progress');
          const discovery = this.store.repos.providerContexts.beginDiscovery(attempt.provider);
          const now = await provider.probe(
            {
              projectId: project.id,
              projectRoot: project.rootPath,
              target: proposal.target,
              action: actionFor(proposal.access),
              antigravityCreditConfirmedAt: authorization?.antigravityCreditConfirmedAt,
            },
            profile,
          );
          const context = this.ingest(discovery, now);
          if (
            this.closed ||
            this.loginState(attempt.provider) === 'running' ||
            now.connection.ordinaryUsageAllowed !== true ||
            !now.authorization ||
            !now.connection.version ||
            !supports(
              this.adapters[attempt.provider],
              now.connection.version,
              proposal.access,
              proposal.target,
              proposal.coordinator,
            )
          )
            throw new Error('Coverage unavailable');
          const { policyVersion: currentVersion, quotaFloor } = guard(
            proposal.taskId,
            proposal.target,
            proposal.access,
            proposal.role,
            attempt.id,
          );
          const current = evaluateReadOnlyAdmission(
            context,
            project,
            proposal.target,
            quotaFloor,
            Date.now(),
            undefined,
            actionFor(proposal.access),
          );
          if (
            currentVersion !== policyVersion ||
            !current.allowed ||
            current.binding.accountRef !== binding.accountRef ||
            current.binding.workspaceRef !== binding.workspaceRef ||
            current.binding.generation !== binding.generation ||
            current.binding.identityEpoch !== binding.identityEpoch
          )
            throw new Error('Context changed before launch');
          signal.throwIfAborted();
          const taskPlan = this.store.repos.taskPlans.get(project.id, proposal.taskId);
          if (taskPlan.revision !== draft.planRevision)
            throw new Error('The approved task plan changed.');
          if (
            source?.queue &&
            continuationPlan(source, [], this.store.repos.projectContext, Date.now(), taskPlan)
              ?.context !== proposal.prompt
          )
            throw new Error('Queued context changed before launch');
          if (
            source &&
            draft.transferContext &&
            checkpointContext(source, this.store.repos.projectContext, taskPlan)?.context !==
              draft.transferContext
          )
            throw new Error('Transfer context changed before launch');
          const bucket = attempt.provider === 'antigravity' ? 'gemini' : attempt.provider;
          queueReset = context?.evidence.quota
            .filter(
              (item) =>
                item.state === 'observed' &&
                item.bucket === bucket &&
                item.resetsAt &&
                (item.remainingFraction === 0 || item.usedPct === 100),
            )
            .map((item) => item.resetsAt as string)
            .sort()
            .at(-1);
          const record = this.store.db.transaction(() => {
            authorization?.consumeFuture?.();
            if (baseline)
              this.store.rememberAdmission(attempt.id, baseline.treeStateHash, {
                target: proposal.target,
                policyVersion,
                coverage: context?.evidence.composition,
                accountRef: context?.accountRef,
                plan: context?.plan,
                mode: context?.mode,
                quota: context?.evidence.quota.map(({ rawRef: _raw, ...window }) => window),
                attestations: context?.evidence.attestations.filter(
                  (item) => item.projectId === project.id,
                ),
                ...(authorization?.accountConfirmed
                  ? {
                      currentAccountConfirmation: {
                        origin: 'declared',
                        source: 'native_turn_confirmation',
                        observedAt: new Date().toISOString(),
                        value: true,
                      },
                    }
                  : {}),
                ...(authorization?.antigravityCreditConfirmedAt === undefined
                  ? {}
                  : {
                      currentCreditConfirmation: {
                        origin: 'declared',
                        source: AGY_GOOGLE_ONE_SOURCE,
                        observedAt: new Date(
                          authorization.antigravityCreditConfirmedAt,
                        ).toISOString(),
                        amount: 0,
                      },
                    }),
              });
            this.store.turnStarted(attempt, source);
            return this.store.append(attempt, 'operation.started', {
              policyVersion,
              mode: proposal.access,
              nativeResume: Boolean(native),
              promptDigest: createHash('sha256').update(proposal.prompt).digest('hex'),
              role: proposal.role,
              checkpointId: source?.checkpointId ?? null,
            });
          });
          activeBinding = current.binding;
          sent = true;
          this.notify(record);
        },
        onPolicyViolation: (kind) => {
          invalidated = true;
          if (kind === 'billing') {
            for (const { name } of REQUIRED_ATTESTATIONS[attempt.provider])
              this.store.repos.providerContexts.revokeAttestation(attempt.provider, name);
          } else {
            const version = this.observed(attempt.provider)?.connection.version;
            if (version)
              this.store.db.db
                .prepare('INSERT OR REPLACE INTO operational_model_blocks VALUES (?, ?, ?, ?, ?)')
                .run(
                  attempt.provider,
                  version,
                  JSON.stringify(proposal.target),
                  'effective_target_mismatch',
                  new Date().toISOString(),
                );
          }
          worker.abort();
        },
        onSession: (sessionRef) => {
          if (sent && !this.closed && !invalidated)
            this.store.rememberNativeSession(attempt.id, sessionRef);
        },
        onEvent: (event) => {
          if (this.closed || !sent) return;
          if (event.type === 'message') {
            partial = (partial + event.text).slice(0, 1_000_000);
            if (Date.now() - lastNotification < 250) return;
            // Publish only a redacted prefix. Retain the trailing fragment to handle split tokens.
            const boundary = partial.lastIndexOf('\n');
            if (boundary > 0)
              this.store.rememberPartial(attempt.id, redact(partial.slice(0, boundary)));
          } else if (++progressCount > 3000) return;
          const recorded = this.store.db.transaction(() =>
            this.store.recordProgress(attempt, event),
          );
          if (Date.now() - lastNotification >= 250) {
            lastNotification = Date.now();
            this.notify(recorded);
          }
        },
        ...(bridge ? { bridgeUrl: bridge.url, waitForBridge: bridge.waitForTools } : {}),
        approveTool,
      });
      failure = 'provider_reported_failure';
    } catch (error) {
      failureDetail = redact(error instanceof Error ? error.message : String(error)).slice(0, 1600);
      failure = signal.aborted
        ? 'operation_cancelled'
        : sent
          ? 'provider_connection_lost'
          : 'preflight_refused';
    } finally {
      bridge?.close();
      await transport?.close().catch(() => {
        closeFailed = true;
      });
    }
    if (this.closed) return;
    const snapshot = baseline ? await fixtureTreeSnapshot(worktree).catch(() => null) : null;
    if (this.closed) return;
    const changed = baseline && (!snapshot || baseline.treeStateHash !== snapshot.treeStateHash);
    const permittedChange =
      proposal.access === 'isolated_write' &&
      snapshot &&
      (result?.status === 'done' ||
        result?.status === 'interrupted' ||
        result?.status === 'waiting_quota');
    const uncertain =
      sent &&
      (closeFailed ||
        (changed && !permittedChange) ||
        (!result && proposal.access === 'isolated_write') ||
        (!!result?.effectsUnknown && proposal.access === 'isolated_write') ||
        !snapshot);
    if (
      sent &&
      !invalidated &&
      !signal.aborted &&
      this.adapters[attempt.provider].composesCoverage &&
      (!result ||
        result.status === 'failed' ||
        (result.status === 'waiting_quota' && !result.retryAt))
    ) {
      const refreshed = await this.readProvider(attempt.provider).catch(() => null);
      const identified = this.store.repos.providerContexts.current(attempt.provider);
      if (
        identified?.accountRef === binding.accountRef &&
        identified.workspaceRef === binding.workspaceRef
      ) {
        const saturated =
          refreshed?.quota.filter(
            (window) =>
              window.state === 'observed' &&
              window.bucket ===
                (attempt.provider === 'antigravity' ? 'gemini' : attempt.provider) &&
              (window.remainingFraction === 0 || window.usedPct === 100),
          ) ?? [];
        if (saturated.length) {
          queueReset = saturated
            .flatMap((window) => (window.resetsAt ? [window.resetsAt] : []))
            .sort()
            .at(-1);
          result = {
            effectsUnknown: result?.effectsUnknown ?? proposal.access === 'isolated_write',
            sessionRef: result?.sessionRef ?? null,
            text: result?.text ?? null,
            status: 'waiting_quota',
            retryAt: result?.retryAt,
          };
        }
      }
    }
    const status = uncertain
      ? 'reconciliation_required'
      : invalidated
        ? 'failed'
        : (result?.status ?? (signal.aborted ? 'interrupted' : 'failed'));
    const checkpoint =
      !!snapshot && !uncertain && (status === 'waiting_quota' || status === 'interrupted');
    const changedPaths =
      checkpoint && proposal.access === 'isolated_write'
        ? (await getGitStatus(worktree).catch(() => []))
            .map(({ path }) => redact(path))
            .slice(0, 100)
        : [];
    const { event, impasse } = this.store.db.transaction(() => {
      const recorded = this.store.complete(attempt, {
        status,
        snapshot,
        sessionRef: result?.sessionRef ?? null,
        text:
          result?.text || partial ? redact((result?.text ?? partial).slice(0, 1_000_000)) : null,
        error:
          status === 'done'
            ? null
            : status === 'waiting_quota'
              ? 'quota_unavailable'
              : invalidated
                ? 'provider_policy_violation'
                : (result?.failureCode ?? failure),
        failureDetail,
        checkpoint,
        changedPaths,
        effectiveTarget: status === 'done' ? result?.effectiveTarget : undefined,
        usage: result?.usage,
      });
      if (recorded && status === 'waiting_quota' && snapshot)
        this.store.queue(
          attempt,
          binding,
          result?.retryAt ?? queueReset ?? new Date(Date.now() + 300_000).toISOString(),
        );
      if (recorded && result?.contextUsedFraction !== undefined && !uncertain)
        this.store.append(attempt, 'context.pressure', { fraction: result.contextUsedFraction });
      const category =
        result?.failureCode && /^[a-z0-9_-]{1,80}$/i.test(result.failureCode)
          ? result.failureCode
          : failure;
      const signature = createHash('sha256')
        .update(JSON.stringify([attempt.runtime, proposal.target, policyVersion, status, category]))
        .digest('hex');
      const impasse =
        recorded &&
        sent &&
        !signal.aborted &&
        (status === 'failed' || status === 'reconciliation_required')
          ? this.store.recordFailure(attempt, signature)
          : null;
      return { event: recorded, impasse };
    });
    if (event) this.notify(event);
    if (impasse) this.notify(impasse);
  }

  stop(projectId: string, runId: string) {
    const attempt = this.get(projectId, runId);
    this.workers.get(runId)?.abort();
    return attempt;
  }

  stopForStorage() {
    for (const worker of this.workers.values()) worker.abort();
  }

  close() {
    this.closed = true;
    clearInterval(this.maintenance);
    for (const login of this.logins.values()) login.controller.abort();
    for (const worker of this.workers.values()) worker.abort();
    this.drafts.clear();
    this.cache.clear();
  }
}
