import { realpath } from 'node:fs/promises';
import type {
  DispatchPreview,
  FixtureRunSummary,
  FixtureStartSchema,
  HandoffCapsule,
  HarnessEvent,
  Project,
  RunStopReason,
  VerifyResult,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { z } from 'zod';
import type { Repositories } from '../db/repos/index.js';
import type { DatabaseHandle } from '../db/sqlite.js';
import { sameFilesystemPath } from '../git/git.js';
import { fixtureTreeSnapshot } from '../git/tree-hash.js';
import { fixtureAdapters, waitForFixture } from './fixture-adapter.js';

type Start = z.output<typeof FixtureStartSchema>;
type StoredRun = NonNullable<ReturnType<Repositories['fixtureRuns']['get']>>;

export class FixtureRunError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function runSummary({
  headSha: _headSha,
  treeStateHash: _treeStateHash,
  sessionState: _sessionState,
  ...summary
}: StoredRun): FixtureRunSummary {
  return summary;
}

interface RoutingSnapshot {
  route: DispatchPreview;
  policyVersion: number;
}

const TOTAL_STEPS = 3;

export class FixtureRunService {
  private readonly workers = new Map<string, AbortController>();
  private readonly db: DatabaseHandle;
  private readonly repos: Repositories;
  private readonly reportError: (err: unknown) => void;
  private readonly notify: (event: HarnessEvent) => void;
  private closed = false;

  constructor(
    db: DatabaseHandle,
    repos: Repositories,
    reportError: (err: unknown) => void,
    notify: (event: HarnessEvent) => void,
  ) {
    this.db = db;
    this.repos = repos;
    this.reportError = reportError;
    this.notify = notify;
  }

  get(projectId: string, runId: string): StoredRun {
    const run = this.repos.fixtureRuns.get(projectId, runId);
    if (!run)
      throw new FixtureRunError('RUN_NOT_FOUND', 'The fixture run was not found in this project.');
    return run;
  }

  private emit(
    run: Pick<FixtureRunSummary, 'id' | 'projectId' | 'taskId' | 'provider'>,
    type: string,
    payload: unknown,
    origin: HarnessEvent['origin'] = 'core',
    causationId: string | null = null,
  ) {
    return this.repos.events.append({
      eventId: ulid(),
      ts: new Date().toISOString(),
      projectId: run.projectId,
      taskId: run.taskId,
      runId: run.id,
      turnId: null,
      providerId: run.provider,
      origin,
      type,
      causationId,
      depth: causationId === null ? 0 : 1,
      payload,
      rawRef: null,
    });
  }

  private announce(projectId: string, runId: string) {
    try {
      const [event] = this.repos.events.listRecent(1, { projectId, runId });
      if (event) this.notify(event);
    } catch (error) {
      this.reportError(error);
    }
  }

  async start(
    project: Project,
    request: Start,
    checkActive: () => void,
    routing: () => RoutingSnapshot,
  ): Promise<FixtureRunSummary> {
    const { projectId, taskId, requestId, scenario, checkpointId } = request;
    const encoded = JSON.stringify(request);
    const task = this.repos.tasks.getById(taskId);
    if (task?.projectId !== projectId) {
      throw new FixtureRunError('TASK_NOT_FOUND', 'The task was not found in this project.');
    }
    const existing = () => {
      const found = this.repos.fixtureRuns.byRequest(projectId, requestId);
      if (found && found.request !== encoded) {
        throw new FixtureRunError(
          'RUN_REQUEST_CONFLICT',
          'The request ID already belongs to another fixture input.',
        );
      }
      return found ? runSummary(found.run) : null;
    };
    const retried = existing();
    if (retried) return retried;

    const root = await realpath(project.rootPath).catch(() => null);
    if (root === null || !sameFilesystemPath(root, project.rootPath)) {
      throw new FixtureRunError('PROJECT_ROOT_CHANGED', 'The registered project folder changed.');
    }
    const snapshot = await fixtureTreeSnapshot(root).catch((error: unknown) => {
      this.reportError(error);
      throw new FixtureRunError(
        'WORKTREE_SNAPSHOT_FAILED',
        'Could not fingerprint the registered Git checkout.',
      );
    });
    if (this.closed) throw new FixtureRunError('CORE_STOPPING', 'The core is shutting down.');
    const admitted = this.db.transaction(() => {
      checkActive();
      const duplicate = existing();
      if (duplicate) return { summary: duplicate };
      if (this.repos.fixtureRuns.active(projectId, taskId).length > 0) {
        throw new FixtureRunError(
          'TASK_RUN_ACTIVE',
          'This task already has an active fixture run.',
        );
      }

      const [latest] = this.repos.fixtureRuns.list(projectId, 1, taskId);
      const predecessor = checkpointId
        ? this.repos.fixtureRuns.checkpointRun(projectId, checkpointId)
        : null;
      if (!checkpointId && latest?.checkpoint && latest.checkpoint.continuedByRunId === null) {
        throw new FixtureRunError(
          'CHECKPOINT_REQUIRED',
          'Continue this task from its saved checkpoint.',
        );
      }
      const checkpoint = predecessor?.checkpoint;
      const capsule = checkpoint?.capsule ?? null;
      if (
        checkpointId &&
        (!capsule ||
          capsule.taskId !== taskId ||
          predecessor?.id !== latest?.id ||
          checkpoint?.continuedByRunId)
      ) {
        throw new FixtureRunError(
          'CHECKPOINT_UNAVAILABLE',
          'The checkpoint is unavailable for this task.',
        );
      }
      if (
        capsule &&
        (capsule.headSha !== snapshot.headSha || capsule.treeStateHash !== snapshot.treeStateHash)
      ) {
        throw new FixtureRunError(
          'CHECKPOINT_TREE_CHANGED',
          'The checkout differs from the checkpoint. Restore its state before continuing.',
        );
      }

      const { route, policyVersion } = routing();
      const provider =
        request.target?.provider ??
        request.provider ??
        route.target?.target.provider ??
        'antigravity';
      if (capsule?.fromProvider === provider) {
        throw new FixtureRunError(
          'CHECKPOINT_SAME_PROVIDER',
          'Choose a different fixture adapter to continue.',
        );
      }
      const adapter = fixtureAdapters[provider];
      const id = ulid();
      const worktree = root;
      const requestedModel =
        request.target?.model ??
        (route.target?.target.provider === provider ? route.target.target.model : adapter.model);
      const identity = {
        id,
        projectId,
        taskId,
        provider,
        requestedModel,
        policyVersion,
        runtimeId: adapter.runtime,
        cliVersion: adapter.version,
        startedAt: new Date().toISOString(),
      };
      this.repos.fixtureRuns.insertRun(identity, worktree);
      const session = this.repos.sessions.create({
        projectId,
        provider,
        requestedModel,
        effectiveModel: adapter.model,
        role: 'implementation',
        runId: id,
        parentSessionId: predecessor?.sessionId,
        worktree,
        effort:
          request.target?.effort ??
          (route.target?.target.provider === provider ? route.target.target.effort : null),
      });
      const started = this.repos.sessions.transition(
        projectId,
        session.id,
        { state: 'queued', revision: 0 },
        'starting',
      );
      const running = this.repos.sessions.transition(
        projectId,
        session.id,
        { state: 'starting', revision: 1 },
        'running',
      );
      if (!started || !running) throw new Error('Fixture session did not enter running state');

      this.repos.fixtureRuns.attach(
        {
          id,
          projectId,
          taskId,
          scenario,
          route,
          sessionId: session.id,
          specRef: task.specRef,
          ...snapshot,
          progress: {
            stage: predecessor?.progress.stage ?? 'initialized',
            completed: capsule?.completed ?? 0,
            total: TOTAL_STEPS,
            detail: capsule?.priorResult ?? null,
          },
        },
        requestId,
        encoded,
      );
      const event = this.emit(identity, 'run.started', {
        mode: 'fixture',
        scenario,
        runtime: adapter.runtime,
        cliVersion: adapter.version,
        effectiveModel: adapter.model,
        specRef: task.specRef,
        policyVersion,
        route,
      });
      if (checkpoint && capsule) {
        if (!this.repos.fixtureRuns.consumeCheckpoint(checkpoint.id, id)) {
          throw new FixtureRunError('CHECKPOINT_UNAVAILABLE', 'The checkpoint was already used.');
        }
        this.emit(
          identity,
          'handoff.continued',
          {
            checkpointId: checkpoint.id,
            fromRunId: capsule.fromRunId,
            fromProvider: capsule.fromProvider,
            completed: capsule.completed,
            treeStateHash: capsule.treeStateHash,
          },
          'user',
          capsule.eventId,
        );
      }
      this.repos.tasks.updateStatus({
        taskId,
        toStatus: 'running',
        actor: 'core',
        evidenceRef: event.eventId,
      });
      return { summary: runSummary(this.get(projectId, id)), capsule };
    });

    if ('capsule' in admitted && admitted.capsule !== undefined) {
      this.announce(projectId, admitted.summary.id);
      const worker = new AbortController();
      this.workers.set(admitted.summary.id, worker);
      void this.replay(admitted.summary, admitted.capsule, worker.signal)
        .catch(this.reportError)
        .finally(() => this.workers.delete(admitted.summary.id));
    }
    return admitted.summary;
  }

  private async replay(
    run: FixtureRunSummary,
    capsule: HandoffCapsule | null,
    signal: AbortSignal,
  ) {
    try {
      if (run.progress.completed < 1) {
        await waitForFixture(450, signal);
        this.advance(run, 'context_loaded', 1, null);
      }
      const frames = fixtureAdapters[run.provider].replay(capsule, run.scenario === 'failure');
      const [progress, terminal] = frames;
      if (progress?.kind !== 'progress' || !terminal || terminal.kind === 'progress') {
        throw new Error('Invalid fixture playback sequence');
      }
      if (run.progress.completed < 2) {
        await waitForFixture(650, signal);
        this.advance(run, 'analysis', 2, progress.text);
      }
      await waitForFixture(run.scenario === 'extended' ? 20_000 : 1100, signal);
      this.finish(run, terminal.kind === 'result' ? 'done' : 'failed', terminal.text);
      this.announce(run.projectId, run.id);
    } catch (err) {
      if (signal.aborted) return;
      this.reportError(err);
      this.finish(run, 'failed', 'The fixture runner could not finish.');
      this.announce(run.projectId, run.id);
    }
  }

  private advance(
    run: FixtureRunSummary,
    stage: 'context_loaded' | 'analysis',
    completed: number,
    detail: string | null,
  ) {
    this.db.transaction(() => {
      const current = this.get(run.projectId, run.id);
      if (current.status !== 'running' || current.progress.completed + 1 !== completed) return;
      const progress = { stage, completed, total: TOTAL_STEPS, detail };
      this.repos.fixtureRuns.update(run.id, { ...current, progress });
      this.emit(run, 'run.progress', progress, 'adapter');
    });
    this.announce(run.projectId, run.id);
  }

  private finish(
    run: Pick<FixtureRunSummary, 'id' | 'projectId'>,
    status: 'done' | 'failed' | 'interrupted',
    text: string | null,
    reason: RunStopReason | null = null,
  ): FixtureRunSummary {
    return this.db.transaction(() => {
      const current = this.get(run.projectId, run.id);
      const task = this.repos.tasks.getById(current.taskId);
      if (current.status !== 'running' || !task) return runSummary(current);

      const endedAt = new Date().toISOString();
      const progress =
        status === 'done'
          ? { stage: 'result' as const, completed: TOTAL_STEPS, total: TOTAL_STEPS, detail: text }
          : current.progress;
      if (
        !this.repos.fixtureRuns.update(current.id, {
          status,
          endedAt,
          progress,
          stopReason: reason,
          result: status === 'done' ? text : null,
          error: status === 'failed' ? text : null,
        })
      )
        return runSummary(this.get(run.projectId, run.id));
      if (
        !this.repos.sessions.transition(
          run.projectId,
          current.sessionId,
          current.sessionState,
          status,
        )
      ) {
        throw new Error('Fixture session rejected its terminal transition');
      }

      const event = this.emit(
        current,
        `run.${status}`,
        { message: text, reason, progress },
        reason === 'core_restart' ? 'core' : reason ? 'user' : 'adapter',
      );
      let evidenceRef = event.eventId;
      if (reason === 'user_pause' || reason === 'core_restart') {
        const id = ulid();
        const checked = this.emit(
          current,
          'checkpoint.created',
          {
            checkpointId: id,
            headSha: current.headSha,
            treeStateHash: current.treeStateHash,
            completed: current.progress.completed,
          },
          'core',
          event.eventId,
        );
        const capsule: HandoffCapsule = {
          version: 2,
          mode: 'fixture',
          projectId: current.projectId,
          taskId: current.taskId,
          fromRunId: current.id,
          fromSessionId: current.sessionId,
          fromProvider: current.provider,
          objective: task.title,
          specRef: current.specRef,
          baseSha: task.baseSha,
          headSha: current.headSha,
          treeStateHash: current.treeStateHash,
          completed: current.progress.completed,
          eventId: checked.eventId,
          priorResult: current.progress.detail,
          reason,
          createdAt: endedAt,
        };
        this.repos.fixtureRuns.saveCheckpoint(id, capsule);
        evidenceRef = checked.eventId;
      }
      this.repos.tasks.updateStatus({
        taskId: current.taskId,
        actor: 'core',
        evidenceRef,
        toStatus:
          reason === 'user_pause'
            ? 'paused_user'
            : reason === 'core_restart'
              ? 'paused_recovered'
              : reason === 'user_cancel'
                ? 'cancelled'
                : status === 'done'
                  ? 'done_unverified'
                  : status,
      });
      return runSummary(this.get(run.projectId, run.id));
    });
  }

  stop(projectId: string, runId: string, action: 'cancel' | 'pause') {
    const result = this.finish(
      { projectId, id: runId },
      'interrupted',
      null,
      action === 'pause' ? 'user_pause' : 'user_cancel',
    );
    this.workers.get(runId)?.abort();
    this.announce(projectId, runId);
    return result;
  }

  /** Recover only recorded fixture work, after the core owns the IPC lease. */
  recover() {
    this.db.transaction(() => {
      for (const run of this.repos.fixtureRuns.active()) {
        this.finish(run, 'interrupted', null, 'core_restart');
      }
    });
  }

  close() {
    this.closed = true;
    for (const worker of this.workers.values()) worker.abort();
    this.workers.clear();
  }

  recordVerification(
    projectId: string,
    taskId: string | null,
    worktreePath: string,
    result: VerifyResult,
    run: FixtureRunSummary | undefined,
  ) {
    this.db.transaction(() => {
      const record = this.repos.verification.insert({ projectId, taskId, worktreePath, result });
      if (!run || taskId === null) return;
      const event = this.emit(run, 'verify.finished', {
        verificationId: record.id,
        status: result.status,
        headSha: result.headSha,
        treeStateHash: result.treeStateHash,
      });
      const [latest] = this.repos.fixtureRuns.list(projectId, 1, taskId);
      if (latest?.id === run.id) {
        this.repos.tasks.updateStatus({
          taskId,
          actor: 'core',
          evidenceRef: event.eventId,
          toStatus: result.status === 'passed' ? 'completed_verified' : 'done_unverified',
        });
      }
    });
    if (run) this.announce(projectId, run.id);
  }
}
