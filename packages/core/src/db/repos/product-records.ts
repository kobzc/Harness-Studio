import { createHash } from 'node:crypto';
import type {
  CatalogStatus,
  DeliveryFeedback,
  DispatchTarget,
  FeedbackVoteSchema,
  PersonalSignals,
  PromptLabEntry,
  PromptLabSchema,
  ProviderConnection,
  TaskNature,
} from '@hs/protocol';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { redact } from '../../raw/redact.js';
import type { DatabaseHandle } from '../sqlite.js';

export class ProductRecordsRepo {
  readonly handle: DatabaseHandle;
  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  cacheCounters() {
    const row = this.handle.db
      .prepare(`SELECT count(*) AS count, max(ts) AS measured_at,
      sum(json_extract(payload_json,'$.input')) AS input,
      sum(json_extract(payload_json,'$.cacheRead')) AS cache_read,
      sum(json_extract(payload_json,'$.cacheWrite')) AS cache_write
      FROM events WHERE type='usage.turn' AND origin='core'`)
      .get();
    const resumed = this.handle.db
      .prepare(`SELECT count(*) AS count FROM events
      WHERE type='operation.started' AND origin='core' AND json_extract(payload_json,'$.nativeResume')=1`)
      .get();
    if (!row?.count || typeof row.measured_at !== 'string') return null;
    return {
      input: Number(row.input),
      cacheRead: Number(row.cache_read),
      cacheWrite: Number(row.cache_write),
      at: row.measured_at,
      resumed: Number(resumed?.count ?? 0),
    };
  }

  recordCatalog(connection: ProviderConnection) {
    if (
      connection.state !== 'connected' ||
      !connection.version ||
      !connection.observedAt ||
      !connection.models.length
    )
      return;
    const models = connection.models
      .map((model) => ({ ...model, efforts: [...new Set(model.efforts)].sort() }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const data = JSON.stringify(models);
    const digest = createHash('sha256')
      .update(JSON.stringify([connection.runtime, connection.version, models]))
      .digest('hex');
    this.handle.db
      .prepare(`INSERT INTO provider_catalog_snapshots VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, digest) DO UPDATE SET last_observed_at = MAX(last_observed_at, excluded.last_observed_at)`)
      .run(
        connection.provider,
        digest,
        connection.runtime,
        connection.version,
        data,
        connection.observedAt,
        connection.observedAt,
      );
  }

  catalogs(automatic: boolean): CatalogStatus {
    const snapshots = this.handle.db
      .prepare(`SELECT s.provider, s.digest, s.runtime, s.version,
      s.last_observed_at AS observedAt, json_array_length(s.data_json) AS models
      FROM provider_catalog_snapshots s WHERE s.rowid = (
        SELECT p.rowid FROM provider_catalog_snapshots p WHERE p.provider = s.provider
        ORDER BY last_observed_at DESC, p.rowid DESC LIMIT 1
      ) ORDER BY s.provider`)
      .all();
    return { automatic, snapshots: snapshots as unknown as CatalogStatus['snapshots'] };
  }

  feedback(projectId: string, taskId: string): DeliveryFeedback | null {
    const row = this.handle.db
      .prepare(`SELECT run_id AS runId, nature, vote, revision FROM recommendation_feedback
      WHERE project_id = ? AND task_id = ?`)
      .get(projectId, taskId);
    return (row as unknown as DeliveryFeedback | undefined) ?? null;
  }

  vote(input: z.output<typeof FeedbackVoteSchema>): DeliveryFeedback {
    const { projectId, taskId, runId, nature, vote } = input;
    return this.handle.transaction(() => {
      const prior = this.feedback(projectId, taskId);
      if (
        prior?.runId === runId &&
        prior.nature === nature &&
        prior.vote === vote &&
        (prior.revision === input.revision || prior.revision === input.revision + 1)
      )
        return prior;
      if ((prior?.revision ?? 0) !== input.revision) throw new Error('Feedback revision changed.');
      const row = this.handle.db
        .prepare(`SELECT r.model_ref_json, s.effective_model
        FROM runs r JOIN operational_attempts a ON a.run_id = r.id
        JOIN sessions s ON s.id = a.session_id
        WHERE r.project_id = ? AND r.task_id = ? AND r.id = ? AND r.status = 'done'`)
        .get(projectId, taskId, runId);
      if (!row?.effective_model || typeof row.model_ref_json !== 'string')
        throw new Error('This delivery has no verified effective model.');
      const target = JSON.parse(row.model_ref_json) as DispatchTarget;
      if (target.model !== row.effective_model)
        throw new Error('The delivery model differs from its verified target.');
      const revision = input.revision + 1;
      this.handle.db
        .prepare(`INSERT INTO recommendation_feedback VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, task_id) DO UPDATE SET run_id = excluded.run_id, nature = excluded.nature,
        target_json = excluded.target_json, vote = excluded.vote, revision = excluded.revision,
        changed_at = excluded.changed_at`)
        .run(
          projectId,
          taskId,
          runId,
          nature,
          row.model_ref_json,
          vote,
          revision,
          new Date().toISOString(),
        );
      return { runId, nature, vote, revision };
    });
  }

  reset(projectId: string) {
    this.handle.db
      .prepare(`UPDATE recommendation_feedback SET vote = 0, revision = revision + 1, changed_at = ?
      WHERE project_id = ?`)
      .run(new Date().toISOString(), projectId);
  }

  signals(
    target: DispatchTarget,
    nature: TaskNature,
    scope: 'off' | 'project' | 'profile',
    projectId: string,
  ): PersonalSignals {
    if (scope === 'off') return { positive: 0, negative: 0, adjustment: 0 };
    const rows = this.handle.db
      .prepare(`SELECT vote, count(*) AS count FROM recommendation_feedback
      WHERE (? = 'profile' OR project_id = ?) AND nature = ? AND vote != 0
      AND json_extract(target_json,'$.provider') = ? AND json_extract(target_json,'$.model') = ?
      AND json_extract(target_json,'$.effort') IS ? AND json_extract(target_json,'$.speed') = ?
      AND json_extract(target_json,'$.serviceTier') IS ? GROUP BY vote`)
      .all(
        scope,
        projectId,
        nature,
        target.provider,
        target.model,
        target.effort,
        target.speed,
        target.serviceTier,
      );
    const positive = Number(rows.find((row) => row.vote === 1)?.count ?? 0);
    const negative = Number(rows.find((row) => row.vote === -1)?.count ?? 0);
    return {
      positive,
      negative,
      adjustment: (0.08 * (positive - negative)) / (positive + negative + 5),
    };
  }

  prompts(projectId: string): PromptLabEntry[] {
    return this.handle.db
      .prepare(`SELECT id, title, body, updated_at AS updatedAt FROM prompt_lab_entries
      WHERE project_id = ? ORDER BY updated_at DESC, id DESC LIMIT 30`)
      .all(projectId) as unknown as PromptLabEntry[];
  }

  prompt(input: z.output<typeof PromptLabSchema>): PromptLabEntry {
    const { projectId, title, body } = input;
    const record = {
      id: input.id ?? ulid(),
      title: redact(title),
      body: redact(body),
      updatedAt: new Date().toISOString(),
    };
    if (input.id) {
      const update = this.handle.db
        .prepare(`UPDATE prompt_lab_entries SET title = ?, body = ?, updated_at = ?
        WHERE project_id = ? AND id = ?`)
        .run(record.title, record.body, record.updatedAt, projectId, record.id);
      if (!update.changes) throw new Error('Prompt not found in this project.');
    } else {
      this.handle.db
        .prepare('INSERT INTO prompt_lab_entries VALUES (?, ?, ?, ?, ?)')
        .run(record.id, projectId, record.title, record.body, record.updatedAt);
    }
    return record;
  }
}
