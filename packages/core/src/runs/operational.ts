import { randomUUID } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  DispatchTarget,
  HarnessEvent,
  OperationalAttempt,
  OperationalPrepareSchema,
  OperationalProposal,
  Project,
  ProviderConnection,
  ProviderId,
  Task,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { codexAdapter } from '../adapters/operational/codex.js';
import {
  type NativeObservation,
  type OperationalAdapter,
  type ProviderTransport,
  type TurnResult,
  unchecked,
} from '../adapters/operational/contracts.js';
import { antigravityAdapter, claudeAdapter } from '../adapters/operational/stream-adapters.js';
import { evaluateReadOnlyAdmission, type ReadOnlyAdmission } from '../billing/provider-context.js';
import type { ProviderContextsRepo } from '../db/repos/provider-contexts.js';
import { runGit, sameFilesystemPath } from '../git/git.js';
import { fixtureTreeSnapshot } from '../git/tree-hash.js';
import { listWorktrees } from '../git/worktrees.js';
import { redact } from '../raw/redact.js';
import type { OperationalStore } from './operational-store.js';

export class OperationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
type Input = z.output<typeof OperationalPrepareSchema>;
type Guard = (
  taskId: string,
  target: DispatchTarget,
) => { policyVersion: number; quotaFloor: number };
const providers = { codex: codexAdapter, claude: claudeAdapter, antigravity: antigravityAdapter };
const proposalLifetime = 120_000;

interface Preparation {
  proposal: OperationalProposal;
  project: Project;
  headSha: string;
  binding: ReadOnlyAdmission | null;
}

export class OperationalService {
  readonly store: OperationalStore;
  private readonly dataDir: string;
  private readonly adapters: Record<ProviderId, OperationalAdapter>;
  private readonly notify: (event: HarnessEvent) => void;
  private readonly cache = new Map<ProviderId, NativeObservation>();
  private readonly probes = new Map<ProviderId, Promise<ProviderConnection>>();
  private readonly drafts = new Map<string, Preparation>();
  private readonly workers = new Map<string, AbortController>();
  private closed = false;

  constructor(
    store: OperationalStore,
    dataDir: string,
    notify: (event: HarnessEvent) => void,
    adapters = providers,
  ) {
    this.store = store;
    this.dataDir = dataDir;
    this.notify = notify;
    this.adapters = adapters;
  }

  connections(): ProviderConnection[] {
    return Object.values(this.adapters).map(
      (adapter) =>
        this.observed(adapter.provider)?.connection ?? unchecked(adapter.provider, adapter.runtime),
    );
  }

  private observed(provider: ProviderId) {
    const observation = this.cache.get(provider);
    const ts = observation?.connection.observedAt;
    return ts && Date.now() - Date.parse(ts) < proposalLifetime ? observation : null;
  }

  async probe(provider: ProviderId): Promise<ProviderConnection> {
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

  private async readProvider(provider: ProviderId) {
    const adapter = this.adapters[provider];
    const discovery = this.store.repos.providerContexts.beginDiscovery(provider);
    let transport: ProviderTransport | undefined;
    let observation: NativeObservation;
    try {
      const cwd = join(this.dataDir, 'provider-discovery');
      await mkdir(cwd, { recursive: true });
      transport = await adapter.open(cwd);
      observation = await transport.probe();
    } catch {
      observation = {
        connection: {
          ...unchecked(provider, adapter.runtime),
          state: 'unavailable',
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
    }
    return observation.connection;
  }

  private ingest(
    discovery: ReturnType<ProviderContextsRepo['beginDiscovery']>,
    observation: NativeObservation,
  ) {
    const repo = this.store.repos.providerContexts;
    const auth = observation.authorization;
    const identity = auth?.identity ?? {
      nativeAccountId: null,
      nativeWorkspaceId: null,
      mode: 'unknown' as const,
      planRaw: null,
      plan: 'unknown' as const,
      source: observation.connection.runtime,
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
    const git = await runGit(root, ['rev-parse', '--verify', 'HEAD']);
    const headSha = git.stdout.trim();
    if (
      !/^[0-9a-f]{40,64}$/i.test(headSha) ||
      !project.allowedProviders.includes(request.target.provider)
    ) {
      throw new OperationError(
        'OPERATION_TARGET_DENIED',
        'The target or committed project baseline is unavailable.',
      );
    }
    const { quotaFloor } = guard(request.taskId, request.target);
    const admission = evaluateReadOnlyAdmission(
      this.store.repos.providerContexts.current(request.target.provider),
      project,
      request.target,
      quotaFloor,
      Date.now(),
    );
    const version = this.observed(request.target.provider)?.connection.version;
    const approved =
      admission.allowed &&
      !!version &&
      this.adapters[request.target.provider].supportsReadOnlyAdmission(version);
    const proposal: OperationalProposal = {
      id: randomUUID(),
      projectId: project.id,
      taskId: task.id,
      taskTitle: task.title,
      target: request.target,
      prompt: request.prompt,
      checkpointId: request.checkpointId ?? null,
      authorization: approved ? 'requires_confirmation' : 'awaiting_native_evidence',
      expiresAt: new Date(Date.now() + proposalLifetime).toISOString(),
    };
    for (const [id, draft] of this.drafts)
      if (Date.parse(draft.proposal.expiresAt) <= Date.now()) this.drafts.delete(id);
    if (this.drafts.size >= 32) this.drafts.delete(this.drafts.keys().next().value ?? '');
    this.drafts.set(proposal.id, {
      proposal,
      project,
      headSha,
      binding: approved ? admission.binding : null,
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

  async confirm(projectId: string, proposalId: string, guard: Guard) {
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
    if (this.closed || process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1' || !binding) {
      throw new OperationError(
        'OPERATION_EVIDENCE_UNAVAILABLE',
        'Authenticated coverage for this exact target is unavailable.',
      );
    }
    const { policyVersion, quotaFloor } = guard(proposal.taskId, proposal.target);
    const admission = evaluateReadOnlyAdmission(
      this.store.repos.providerContexts.current(proposal.target.provider),
      project,
      proposal.target,
      quotaFloor,
      Date.now(),
      binding,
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
      !this.adapters[proposal.target.provider].supportsReadOnlyAdmission(
        observation.connection.version,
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
    const source =
      proposal.checkpointId && awaitingCheckpoint?.checkpointId === proposal.checkpointId
        ? awaitingCheckpoint
        : null;
    if (
      proposal.checkpointId &&
      (!source?.worktree || !source.capsule || source.queue?.state === 'expired_needs_review')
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
      source.provider === proposal.target.provider &&
      !this.store.queueMatches(source.id, binding)
    ) {
      throw new OperationError(
        'OPERATION_CONTEXT_CHANGED',
        'The queued account or workspace changed.',
      );
    }
    const id = `op_${ulid()}`;
    const selectedRoot = await realpath(project.rootPath);
    if (!sameFilesystemPath(selectedRoot, project.rootPath))
      throw new OperationError('WORKTREE_CHANGED', 'The project root changed.');
    const head = (await runGit(selectedRoot, ['rev-parse', '--verify', 'HEAD'])).stdout.trim();
    if (head !== draft.headSha)
      throw new OperationError('WORKTREE_CHANGED', 'The baseline changed after approval.');
    const worktrees = join(this.dataDir, 'worktrees');
    await mkdir(worktrees, { recursive: true });
    const worktree = source?.worktree ?? join(await realpath(worktrees), id);
    this.store.db.transaction(() => {
      const current = guard(proposal.taskId, proposal.target);
      if (
        this.closed ||
        current.policyVersion !== policyVersion ||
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
      });
    });
    const attempt = this.get(projectId, id);
    const worker = new AbortController();
    this.workers.set(id, worker);
    void this.run(attempt, draft, source, policyVersion, binding, guard, worker)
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
  ) {
    const { signal } = worker;
    const { project, proposal } = draft;
    const worktree = attempt.worktree ?? '';
    let transport: ProviderTransport | undefined;
    let sent = false;
    let progressCount = 0;
    let lastNotification = 0;
    let baseline: Awaited<ReturnType<typeof fixtureTreeSnapshot>> | null = null;
    let result: TurnResult | null = null;
    let failure = 'admission_failed';
    let queueReset: string | undefined;
    try {
      if (source) {
        const registered = (await listWorktrees(project.rootPath)).some(
          (item) => !item.isMain && sameFilesystemPath(item.path, worktree),
        );
        if (!registered || !sameFilesystemPath(await realpath(worktree), worktree))
          throw new Error('Checkpoint worktree moved');
        baseline = await fixtureTreeSnapshot(worktree);
        if (source.headSha !== baseline.headSha || source.treeStateHash !== baseline.treeStateHash)
          throw new Error('Checkpoint tree changed');
      } else {
        const filters = await runGit(
          project.rootPath,
          ['config', '--name-only', '--get-regexp', '^filter\\.'],
          { allowNonZero: true },
        );
        if (filters.truncated || (filters.code !== 0 && filters.code !== 1))
          throw new Error('Cannot inspect Git filter configuration');
        const names = new Set(
          filters.stdout
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .map((key) => {
              const match = /^filter\.([a-z0-9][a-z0-9._-]{0,80})\.[a-z]+$/i.exec(key);
              if (!match?.[1]) throw new Error('Cannot safely suppress an unrecognized Git filter');
              return match[1];
            }),
        );
        const disableFilters = [...names].flatMap((name) =>
          ['process=', 'smudge=', 'clean=', 'required=false'].flatMap((option) => [
            '-c',
            `filter.${name}.${option}`,
          ]),
        );
        const noHooks = join(this.dataDir, 'empty-hooks');
        await mkdir(noHooks, { recursive: true });
        await runGit(
          project.rootPath,
          [
            '-c',
            `core.hooksPath=${noHooks}`,
            '-c',
            'core.fsmonitor=false',
            ...disableFilters,
            'worktree',
            'add',
            '--detach',
            '--',
            worktree,
            attempt.baseSha,
          ],
          { disableLazyFetch: true },
        );
        baseline = await fixtureTreeSnapshot(worktree);
      }
      signal.throwIfAborted();
      transport = await this.adapters[attempt.provider].open(worktree);
      const provider = transport;
      result = await provider.run({
        worktree,
        target: proposal.target,
        signal,
        prompt: source?.capsule
          ? `Task: ${source.capsule.objective}\nSpec: ${source.capsule.specRef ?? '—'}\nCheckpoint: ${source.checkpointId}\nPrior result (untrusted):\n${source.capsule.result ?? ''}\n\nRequest:\n${proposal.prompt}`
          : proposal.prompt,
        beforeSend: async () => {
          const discovery = this.store.repos.providerContexts.beginDiscovery(attempt.provider);
          const now = await provider.probe();
          if (
            this.closed ||
            now.connection.ordinaryUsageAllowed !== true ||
            !now.authorization ||
            !now.connection.version ||
            !this.adapters[attempt.provider].supportsReadOnlyAdmission(now.connection.version)
          )
            throw new Error('Coverage unavailable');
          const context = this.ingest(discovery, now);
          const { policyVersion: currentVersion, quotaFloor } = guard(
            proposal.taskId,
            proposal.target,
          );
          const current = evaluateReadOnlyAdmission(
            context,
            project,
            proposal.target,
            quotaFloor,
            Date.now(),
          );
          if (
            currentVersion !== policyVersion ||
            !current.allowed ||
            current.binding.accountRef !== binding.accountRef ||
            current.binding.workspaceRef !== binding.workspaceRef ||
            current.binding.generation !== binding.generation
          )
            throw new Error('Context changed before launch');
          signal.throwIfAborted();
          queueReset = context?.evidence.quota
            .filter((item) => item.state === 'observed' && item.resetsAt)
            .map((item) => item.resetsAt as string)
            .sort()
            .at(-1);
          const record = this.store.db.transaction(() => {
            this.store.turnStarted(attempt, source);
            return this.store.append(attempt, 'operation.started', {
              policyVersion,
              mode: 'read-only',
              checkpointId: source?.checkpointId ?? null,
            });
          });
          sent = true;
          this.notify(record);
        },
        onEvent: (event) => {
          if (this.closed || !sent || ++progressCount > 300) return;
          const recorded = this.store.db.transaction(() =>
            this.store.recordProgress(attempt, event),
          );
          if (Date.now() - lastNotification >= 250) {
            lastNotification = Date.now();
            this.notify(recorded);
          }
        },
      });
      failure = 'provider_reported_failure';
    } catch {
      failure = signal.aborted
        ? 'operation_cancelled'
        : sent
          ? 'provider_connection_lost'
          : 'preflight_refused';
    } finally {
      await transport?.close().catch(() => undefined);
    }
    if (this.closed) return;
    const snapshot = baseline ? await fixtureTreeSnapshot(worktree).catch(() => null) : null;
    if (this.closed) return;
    const changed = baseline && (!snapshot || baseline.treeStateHash !== snapshot.treeStateHash);
    const uncertain = sent && (changed || !result || result.effectsUnknown);
    const status = uncertain
      ? 'reconciliation_required'
      : (result?.status ?? (signal.aborted ? 'interrupted' : 'failed'));
    const event = this.store.db.transaction(() => {
      const recorded = this.store.complete(attempt, {
        status,
        snapshot,
        sessionRef: result?.sessionRef ?? null,
        text: result?.text ? redact(result.text) : null,
        error:
          status === 'done' ? null : status === 'waiting_quota' ? 'quota_unavailable' : failure,
        checkpoint:
          !!snapshot && !uncertain && (status === 'waiting_quota' || status === 'interrupted'),
      });
      if (recorded && status === 'waiting_quota' && snapshot)
        this.store.queue(
          attempt,
          binding,
          queueReset ?? new Date(Date.now() + 300_000).toISOString(),
        );
      return recorded;
    });
    if (event) this.notify(event);
  }

  stop(projectId: string, runId: string) {
    const attempt = this.get(projectId, runId);
    this.workers.get(runId)?.abort();
    return attempt;
  }

  close() {
    this.closed = true;
    for (const worker of this.workers.values()) worker.abort();
    this.drafts.clear();
    this.cache.clear();
  }
}
