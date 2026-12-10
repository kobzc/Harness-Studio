import { createHash } from 'node:crypto';
import type { ProviderId } from '@hs/protocol';
import type { DatabaseHandle } from '../db/sqlite.js';

export interface CachePair {
  fresh: number;
  resumed: number;
  ageSec: number;
  freshRunId: string;
  resumedRunId: string;
}

const minimumPairs = 10;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

export function calibrateWarmCache(pairs: readonly CachePair[], seed: number) {
  if (pairs.length < minimumPairs) return null;
  const differences = pairs.map((p) => p.resumed - p.fresh);
  let random = seed >>> 0 || 1;
  const estimate = median(differences);
  const sample = Array.from({ length: 1500 }, () =>
    median(
      differences.map(() => {
        random ^= random << 13;
        random ^= random >>> 17;
        random ^= random << 5;
        return differences[(random >>> 0) % differences.length] ?? 0;
      }),
    ),
  ).sort((a, b) => a - b);
  const lower = sample[Math.floor(sample.length * 0.025)] ?? 0;
  const upper = sample[Math.floor(sample.length * 0.975)] ?? 0;
  const ttlSec = Math.floor(
    Math.min(...pairs.filter((p) => p.resumed > p.fresh).map((p) => p.ageSec), 3600),
  );
  return {
    seed,
    pairs: pairs.length,
    estimate,
    lower,
    upper,
    ttlSec,
    passed: lower > 0 && ttlSec > 0,
  };
}

export interface CacheCalibration {
  provider: ProviderId;
  model: string;
  result: NonNullable<ReturnType<typeof calibrateWarmCache>>;
  pairs: Array<{ freshRunId: string; resumedRunId: string }>;
}

/** Pairs use real, attributed turns with the same sanitized prompt, policy, task, target and base. */
export function calibrateProjectCache(db: DatabaseHandle, projectId: string): CacheCalibration[] {
  const records = db.db
    .prepare(`SELECT r.id, r.provider, r.task_id, r.model_ref_json, r.policy_version,
        a.base_sha, s.effective_model, s.role, p.ended_at AS parent_ended,
        st.ts AS turn_time, json_extract(st.payload_json,'$.promptDigest') AS prompt_digest,
        json_extract(st.payload_json,'$.nativeResume') AS resumed,
        json_extract(u.payload_json,'$.input') AS input, json_extract(u.payload_json,'$.cacheRead') AS hits,
        json_extract(u.payload_json,'$.cacheWrite') AS written
      FROM operational_attempts a JOIN runs r ON r.id=a.run_id
      JOIN sessions s ON s.id=a.session_id LEFT JOIN sessions p ON p.id=s.parent_session_id
      JOIN events st ON st.run_id=r.id AND st.type='operation.started' AND st.origin='core'
      JOIN events u ON u.run_id=r.id AND u.type='usage.turn' AND u.origin='core'
      WHERE a.project_id=? AND r.permission_profile='read-only' AND s.role='implementation'
      AND a.account_ref IS NOT NULL AND a.workspace_ref IS NOT NULL
      AND s.effective_model=json_extract(u.payload_json,'$.model')
      AND json_extract(u.payload_json,'$.isSubagent')=0
      AND json_extract(st.payload_json,'$.promptDigest') IS NOT NULL
      GROUP BY r.id HAVING count(*)=1 ORDER BY st.ts DESC LIMIT 600`)
    .all(projectId);
  const fresh = new Map<string, { fraction: number; id: string }[]>();
  const resumed: Array<{
    key: string;
    group: string;
    fraction: number;
    id: string;
    ageSec: number;
  }> = [];
  for (const row of records) {
    const amount = Number(row.input) + Number(row.hits) + Number(row.written);
    if (!amount || typeof row.hits !== 'number') continue;
    const group = `${row.provider}:${row.effective_model}`;
    const key = JSON.stringify([
      group,
      row.task_id,
      row.model_ref_json,
      row.base_sha,
      row.policy_version,
      row.prompt_digest,
    ]);
    const sample = { fraction: row.hits / amount, id: String(row.id) };
    if (row.resumed === 0) {
      const bucket = fresh.get(key) ?? [];
      bucket.push(sample);
      fresh.set(key, bucket);
    } else if (row.resumed === 1 && row.parent_ended) {
      const ageSec =
        (Date.parse(String(row.turn_time)) - Date.parse(String(row.parent_ended))) / 1000;
      if (ageSec > 0 && ageSec <= 3600) resumed.push({ ...sample, ageSec, key, group });
    }
  }
  const groups = new Map<string, CachePair[]>();
  for (const hot of resumed) {
    const cold = fresh.get(hot.key)?.pop();
    if (!cold) continue;
    const bucket = groups.get(hot.group) ?? [];
    bucket.push({
      fresh: cold.fraction,
      resumed: hot.fraction,
      ageSec: hot.ageSec,
      freshRunId: cold.id,
      resumedRunId: hot.id,
    });
    groups.set(hot.group, bucket);
  }
  return [...groups].flatMap(([key, pairs]) => {
    const seed = createHash('sha256').update(JSON.stringify(pairs)).digest().readUInt32LE();
    const result = calibrateWarmCache(pairs, seed);
    if (!result) return [];
    const [provider, model] = key.split(':') as [ProviderId, string];
    return [
      {
        provider,
        model,
        result,
        pairs: pairs.map(({ freshRunId, resumedRunId }) => ({ freshRunId, resumedRunId })),
      },
    ];
  });
}
