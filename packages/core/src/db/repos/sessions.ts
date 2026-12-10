import { type SessionState, type SessionSummary, SessionSummarySchema } from '@hs/protocol';
import { ulid } from 'ulid';
import { canTransitionSession, isTerminalSession } from '../../sessions/lifecycle.js';
import type { CacheCalibration } from '../../sessions/warm-cache.js';
import type { DatabaseHandle } from '../sqlite.js';
import type { DbRow } from './shared.js';

type CreateSession = Pick<SessionSummary, 'projectId' | 'provider' | 'requestedModel' | 'role'> &
  Partial<
    Pick<SessionSummary, 'runId' | 'parentSessionId' | 'effectiveModel' | 'effort' | 'worktree'>
  >;

function projectSession(
  row: DbRow,
  now = 0,
  profiles: readonly CacheCalibration[] = [],
): SessionSummary {
  const read = typeof row.cache_read === 'number' ? row.cache_read : null;
  const written = typeof row.cache_write === 'number' ? row.cache_write : null;
  const total =
    typeof row.context_input === 'number' ? row.context_input + (read ?? 0) + (written ?? 0) : 0;
  const profile = profiles.find(
    (p) => p.result.passed && p.provider === row.provider && p.model === row.effective_model,
  );
  const last = typeof row.measured_at === 'string' ? Date.parse(row.measured_at) : Number.NaN;
  const remaining =
    profile && now >= last && read !== null && read > 0
      ? Math.max(0, profile.result.ttlSec - Math.floor((now - last) / 1000))
      : null;
  const state =
    remaining === null
      ? 'unknown'
      : remaining === 0
        ? 'cold'
        : remaining <= Math.max(10, (profile?.result.ttlSec ?? 0) * 0.25)
          ? 'cooling'
          : 'hot';
  const resumable =
    row.native_scope === 1 && (row.state === 'interrupted' || row.state === 'blocked');
  return SessionSummarySchema.parse({
    id: row.id,
    projectId: row.project_id,
    runId: row.run_id,
    parentSessionId: row.parent_session_id,
    provider: row.provider,
    requestedModel: row.requested_model,
    effectiveModel: row.effective_model,
    role: row.role,
    effort: row.effort,
    state: row.state,
    worktree: row.worktree,
    createdAt: row.created_at,
    endedAt: row.ended_at,
    warmth: {
      state,
      source: remaining === null ? 'none' : 'estimated_heuristic',
      ttlRemainingSec: remaining,
      hitRatio: read !== null && total > 0 ? read / total : null,
      cacheReadTokens: read,
      cacheWriteTokens: written,
      lastActivityAt: row.measured_at ?? null,
      resumable,
      ...(!resumable ? { resumableReason: 'resume_not_verified' } : {}),
      ...(row.role === 'review' ? { unsuitable: 'independent_review' } : {}),
    },
  });
}

/** Core-owned storage. The desktop may list sessions but cannot insert or change them. */
export class SessionsRepo {
  private readonly handle: DatabaseHandle;
  private readonly now: () => Date;

  constructor(handle: DatabaseHandle, now: () => Date = () => new Date()) {
    this.handle = handle;
    this.now = now;
  }

  create(input: CreateSession): SessionSummary {
    const session = projectSession({
      id: ulid(),
      project_id: input.projectId,
      run_id: input.runId ?? null,
      parent_session_id: input.parentSessionId ?? null,
      provider: input.provider,
      requested_model: input.requestedModel,
      effective_model: input.effectiveModel ?? null,
      role: input.role,
      effort: input.effort ?? null,
      state: 'queued',
      worktree: input.worktree ?? null,
      created_at: this.now().toISOString(),
      ended_at: null,
    });
    this.handle.db
      .prepare(
        `INSERT INTO sessions (
          id, project_id, run_id, parent_session_id, provider, requested_model, effective_model, role, effort,
          state, worktree, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.id,
        session.projectId,
        session.runId,
        session.parentSessionId,
        session.provider,
        session.requestedModel,
        session.effectiveModel,
        session.role,
        session.effort,
        session.state,
        session.worktree,
        session.createdAt,
      );
    return session;
  }

  list(projectId: string, profiles: readonly CacheCalibration[] = []): SessionSummary[] {
    const rows = this.handle.db
      .prepare(`SELECT s.*, t.cache_read, t.cache_write, t.context_input, t.measured_at,
        CASE WHEN a.checkpoint_id IS NOT NULL AND a.account_ref IS NOT NULL AND a.workspace_ref IS NOT NULL
          AND r.native_session_ref IS NOT NULL AND r.runtime_id = 'codex-appserver'
          AND c.generation = a.context_generation
          AND json_extract(c.context_json,'$.accountRef') = a.account_ref
          AND json_extract(c.context_json,'$.workspaceRef') = a.workspace_ref THEN 1 ELSE 0 END AS native_scope
        FROM sessions s
        LEFT JOIN operational_attempts a ON a.session_id = s.id
        LEFT JOIN runs r ON r.id = a.run_id
        LEFT JOIN provider_contexts c ON c.provider = r.provider AND c.generation = (
          SELECT MAX(cc.generation) FROM provider_contexts cc WHERE cc.provider = r.provider
        )
        LEFT JOIN (
          SELECT run_id, SUM(json_extract(payload_json,'$.cacheRead')) AS cache_read,
            SUM(json_extract(payload_json,'$.cacheWrite')) AS cache_write,
            SUM(json_extract(payload_json,'$.input')) AS context_input, max(ts) AS measured_at
          FROM events WHERE project_id = ? AND type = 'usage.turn' AND origin = 'core' GROUP BY run_id
        ) t ON t.run_id = s.run_id
        WHERE s.project_id = ? ORDER BY s.created_at DESC, s.id DESC`)
      .all(projectId, projectId);
    const now = this.now().getTime();
    return rows.map((row) => projectSession(row, now, profiles));
  }

  /** A newly created session is at revision 0. Every accepted transition advances it once. */
  transition(
    projectId: string,
    id: string,
    expected: { state: SessionState; revision: number },
    to: SessionState,
  ): boolean {
    if (!canTransitionSession(expected.state, to)) return false;
    const update = this.handle.db
      .prepare(
        `UPDATE sessions SET state = ?, ended_at = ?, revision = revision + 1
         WHERE project_id = ? AND id = ? AND state = ? AND revision = ?`,
      )
      .run(
        to,
        isTerminalSession(to) ? this.now().toISOString() : null,
        projectId,
        id,
        expected.state,
        expected.revision,
      );
    return update.changes === 1;
  }
}
