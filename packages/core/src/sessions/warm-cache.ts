import { createHash } from 'node:crypto';
import type { ProviderId } from '@hs/protocol';
import type { Repositories } from '../db/repos/index.js';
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
  scope: {
    accountRef: string;
    workspaceRef: string;
    generation: number;
    runtime: string;
    version: string;
    target: string;
  };
  result: NonNullable<ReturnType<typeof calibrateWarmCache>>;
  pairs: Array<{ freshRunId: string; resumedRunId: string }>;
}

export function activeCacheProfiles(repos: Repositories, projectId: string): CacheCalibration[] {
  const current = new Map<ProviderId, ReturnType<Repositories['providerContexts']['current']>>();
  return (repos.settings.get<CacheCalibration[]>(`cache_calibration:${projectId}`) ?? []).filter(
    (profile) => {
      if (!profile.scope) return false; // Legacy profiles combined incompatible contexts.
      if (!current.has(profile.provider))
        current.set(profile.provider, repos.providerContexts.current(profile.provider));
      const context = current.get(profile.provider);
      return (
        context?.mode === 'subscription' &&
        context.accountRef === profile.scope.accountRef &&
        context.workspaceRef === profile.scope.workspaceRef &&
        context.generation === profile.scope.generation
      );
    },
  );
}

/** Pairs use real, attributed turns with the same sanitized prompt, policy, task, target and base. */
export function calibrateProjectCache(db: DatabaseHandle, projectId: string): CacheCalibration[] {
  const records = db.db
    .prepare(`SELECT r.id, r.provider, r.task_id, r.model_ref_json, r.policy_version,
        a.base_sha, s.effective_model, s.role, p.ended_at AS parent_ended,
        a.account_ref, a.workspace_ref, a.context_generation, r.runtime_id, r.cli_version,
        pa.account_ref AS parent_account, pa.workspace_ref AS parent_workspace,
        pa.context_generation AS parent_generation,
        pr.runtime_id AS parent_runtime, pr.cli_version AS parent_version,
        pr.model_ref_json AS parent_target,
        st.ts AS turn_time, json_extract(st.payload_json,'$.promptDigest') AS prompt_digest,
        json_extract(st.payload_json,'$.nativeResume') AS resumed,
        json_extract(u.payload_json,'$.input') AS input, json_extract(u.payload_json,'$.cacheRead') AS hits,
        json_extract(u.payload_json,'$.cacheWrite') AS written
      FROM operational_attempts a JOIN runs r ON r.id=a.run_id
      JOIN sessions s ON s.id=a.session_id LEFT JOIN sessions p ON p.id=s.parent_session_id
      LEFT JOIN operational_attempts pa ON pa.session_id=p.id AND pa.project_id=a.project_id AND pa.task_id=a.task_id
      LEFT JOIN runs pr ON pr.id=pa.run_id
      JOIN events st ON st.run_id=r.id AND st.type='operation.started' AND st.origin='core'
      JOIN events u ON u.run_id=r.id AND u.type='usage.turn' AND u.origin='core'
      WHERE a.project_id=? AND r.permission_profile='read-only' AND s.role='implementation'
      AND a.account_ref IS NOT NULL AND a.workspace_ref IS NOT NULL AND a.context_generation IS NOT NULL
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
    const scope = {
      accountRef: String(row.account_ref),
      workspaceRef: String(row.workspace_ref),
      generation: Number(row.context_generation),
      runtime: String(row.runtime_id),
      version: String(row.cli_version),
      target: String(row.model_ref_json),
    };
    const group = JSON.stringify([row.provider, row.effective_model, scope]);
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
    } else if (
      row.resumed === 1 &&
      row.parent_ended &&
      row.parent_account === row.account_ref &&
      row.parent_workspace === row.workspace_ref &&
      row.parent_generation === row.context_generation &&
      row.parent_runtime === row.runtime_id &&
      row.parent_version === row.cli_version &&
      row.parent_target === row.model_ref_json
    ) {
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
    const [provider, model, scope] = JSON.parse(key) as [
      ProviderId,
      string,
      CacheCalibration['scope'],
    ];
    return [
      {
        provider,
        model,
        scope,
        result,
        pairs: pairs.map(({ freshRunId, resumedRunId }) => ({ freshRunId, resumedRunId })),
      },
    ];
  });
}
