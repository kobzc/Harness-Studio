import { lstat, opendir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  STORAGE_CLASSES,
  type StorageAlert,
  type StorageAudit,
  type StorageClass,
} from '@hs/protocol';
import { sameFilesystemPath } from '../git/git.js';
import { relativeFile } from './files.js';
import type { StorageCatalog } from './protection.js';

type Owner = { class: StorageClass; project: string | null; session: string | null };
const shared = (kind: StorageClass): Owner => ({ class: kind, project: null, session: null });
const unindexed = shared('unindexed_other');
const alert = (bytes: number, warning: number, critical: number): StorageAlert =>
  bytes >= critical ? 'critical' : bytes >= warning ? 'warning' : 'normal';

export async function auditStorage(catalog: StorageCatalog): Promise<StorageAudit> {
  const owners = new Map<string, Owner>(
    catalog.physicalOwners().map((owner) => [owner.path.toLowerCase(), owner]),
  );
  const names = new Map(catalog.repos.projects.list().map((p) => [p.id, p.name]));
  const ownedTrees = catalog.handle.db
    .prepare(`SELECT worktree AS path,project_id AS project,session_id AS session
    FROM operational_attempts WHERE worktree IS NOT NULL
    UNION SELECT worktree AS path,project_id AS project,NULL AS session FROM workspace_drafts`)
    .all();
  const trees = ownedTrees.flatMap((row) => {
    try {
      return [
        {
          path: relativeFile(catalog.root, resolve(String(row.path))).toLowerCase(),
          owner: {
            class: 'handoff_and_checkpoint_blobs' as const,
            project: String(row.project),
            session: typeof row.session === 'string' ? row.session : null,
          },
        },
      ];
    } catch {
      return [];
    }
  });
  const bins = new Map<string, { bytes: number; owner: Owner; indexed: boolean }>();
  let budget = 200_000;
  let skipped = 0;
  const pending = [''];
  while (pending.length) {
    const dir = pending.pop() ?? '';
    const absolute = join(catalog.root, dir);
    try {
      if (!sameFilesystemPath(absolute, await realpath(absolute))) {
        skipped++;
        continue;
      }
      const entries = await opendir(absolute);
      for await (const entry of entries) {
        if (--budget < 0) {
          skipped += pending.length + 1;
          pending.length = 0;
          break;
        }
        const file = join(absolute, entry.name);
        try {
          const st = await lstat(file, { bigint: true });
          if (st.isSymbolicLink()) {
            skipped++;
            continue;
          }
          if (st.isDirectory()) {
            pending.push(relativeFile(catalog.root, file));
            continue;
          }
          if (!st.isFile()) continue;
          const rel = relativeFile(catalog.root, file).toLowerCase();
          const owner =
            owners.get(rel) ??
            (/^harness\.db(?:-(?:wal|shm|journal))?$/.test(rel)
              ? shared('sqlite_main_and_wal')
              : rel.startsWith('logs/')
                ? shared('app_perf_and_diagnostics')
                : (trees.find((tree) => rel.startsWith(`${tree.path}/`))?.owner ?? unindexed));
          const identity = st.ino ? `${st.dev}:${st.ino}` : rel;
          const previous = bins.get(identity);
          const indexed = owner.class !== 'unindexed_other';
          if (!previous || (!previous.indexed && indexed))
            bins.set(identity, { bytes: Number(st.size), owner, indexed });
        } catch {
          skipped++;
        }
      }
    } catch {
      skipped++;
    }
  }
  const byProject = new Map<string, number>();
  const bySession = new Map<string, number>();
  const categories = Object.fromEntries(
    STORAGE_CLASSES.map((kind) => [kind, 0]),
  ) as StorageAudit['categories'];
  let total = 0;
  let sharedBytes = 0;
  for (const { bytes, owner } of bins.values()) {
    total += bytes;
    categories[owner.class] += bytes;
    if (owner.project && names.has(owner.project))
      byProject.set(owner.project, (byProject.get(owner.project) ?? 0) + bytes);
    else sharedBytes += bytes;
    if (owner.session) bySession.set(owner.session, (bySession.get(owner.session) ?? 0) + bytes);
  }
  const policy = catalog.policy();
  return {
    asOf: catalog.now().toISOString(),
    physicalTotalBytes: total,
    sharedGlobalBytes: sharedBytes,
    unindexedBytes: categories.unindexed_other,
    categories,
    skipped,
    globalAlert: alert(total, policy.globalWarningBytes, policy.globalCriticalBytes),
    projects: [...names]
      .map(([projectId, name]) => {
        const bytes = byProject.get(projectId) ?? 0;
        return {
          projectId,
          name,
          bytes,
          alert: alert(bytes, policy.projectWarningBytes, policy.projectCriticalBytes),
        };
      })
      .sort((a, b) => b.bytes - a.bytes),
    sessions: [...bySession].map(([sessionId, bytes]) => ({ sessionId, bytes })),
  };
}
