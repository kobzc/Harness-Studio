import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { ToolApproval } from '@hs/protocol';
import { OperationError } from '../runs/errors.js';

interface Pending {
  projectId: string;
  card: ToolApproval;
  claimed?: boolean;
  finish: (approved: boolean, result?: string) => void;
  revalidate: () => Promise<boolean>;
}

export async function confinedPaths(worktree: string, paths: readonly string[], write: boolean) {
  if (paths.length === 0 || paths.length > 12) return null;
  const root = await realpath(worktree);
  const scoped: string[] = [];
  for (const path of paths) {
    if (path.length > 512 || [...path].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))
      return null;
    const absolute = resolve(root, path);
    const rel = relative(root, absolute);
    if (
      !rel ||
      rel.includes(':') ||
      isAbsolute(rel) ||
      rel === '..' ||
      rel.startsWith(`..${sep}`) ||
      rel
        .split(sep)
        .some((p) => /^(?:\.git(?:modules|config)?|\.env(?:\..*)?|\.harness-studio)$/i.test(p))
    )
      return null;
    // Reject resolution through links, including writes to existing linked files.
    const actual = await realpath(absolute)
      .catch(async (error: NodeJS.ErrnoException) => {
        if (write && error.code === 'ENOENT') {
          let parent = dirname(absolute);
          while (true) {
            const canonical = await realpath(parent).catch((failure: NodeJS.ErrnoException) => {
              if (failure.code === 'ENOENT') return null;
              throw failure;
            });
            if (canonical) return resolve(canonical) === parent ? absolute : null;
            if (parent === root) break;
            parent = dirname(parent);
          }
          return null;
        }
        throw error;
      })
      .catch(() => null);
    if (!actual || actual !== absolute || (!write && !(await stat(actual)).isFile())) return null;
    scoped.push(rel.split(sep).join('/'));
  }
  return scoped;
}

export class ToolApprovals {
  private readonly pending = new Map<string, Pending>();

  list(projectId: string, runId: string) {
    return [...this.pending.values()]
      .filter((item) => item.projectId === projectId && item.card.runId === runId)
      .map((item) => item.card);
  }

  forProject(projectId: string) {
    return [...this.pending.values()]
      .filter((item) => item.projectId === projectId)
      .map((item) => item.card);
  }
  recommend(projectId: string, runId: string, id: string) {
    const card = this.describe(projectId, runId, id);
    card.remoteReview = true;
  }
  describe(projectId: string, runId: string, id: string) {
    const item = this.pending.get(id);
    if (!item || item.projectId !== projectId || item.card.runId !== runId)
      throw new OperationError('APPROVAL_EXPIRED', 'The tool request is no longer pending.');
    return item.card;
  }

  async claimBrowser(projectId: string, runId: string, id: string) {
    const card = this.describe(projectId, runId, id);
    const item = this.pending.get(id);
    if (
      !item ||
      item.claimed ||
      card.operation !== 'browser' ||
      !(await item.revalidate()) ||
      item.claimed ||
      !this.pending.has(id)
    )
      throw new OperationError('APPROVAL_EXPIRED', 'Browser action expired.');
    item.claimed = true;
    return card;
  }

  async resolve(projectId: string, runId: string, id: string, approve: boolean, result?: string) {
    this.describe(projectId, runId, id);
    const item = this.pending.get(id);
    if (!item) return {};
    const allowed = approve && (await item.revalidate().catch(() => false));
    item.finish(allowed && (item.card.operation !== 'browser' || item.claimed === true), result);
    return {};
  }

  async ask({
    projectId,
    runId,
    worktree,
    operation,
    paths,
    detail,
    onResult,
    signal,
    check,
    notify,
  }: {
    projectId: string;
    runId: string;
    worktree: string;
    operation: ToolApproval['operation'];
    paths: string[];
    detail?: string;
    onResult?: (value: string) => void;
    signal: AbortSignal;
    check(): boolean;
    notify(card: ToolApproval, state: 'pending' | 'approved' | 'declined'): void;
  }): Promise<boolean> {
    const write = operation !== 'read_file';
    const validate = async () => {
      if (operation !== 'project_command' && operation !== 'browser')
        return confinedPaths(worktree, paths, write);
      if (paths.length || !detail || (await realpath(worktree)) !== worktree) return null;
      return [worktree];
    };
    const safe = await validate().catch(() => null);
    if (!safe || signal.aborted || !check() || this.list(projectId, runId).length) return false;
    const id = randomUUID();
    const card = {
      id,
      runId,
      operation,
      paths: safe,
      ...(detail ? { detail } : {}),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    return new Promise((resolve) => {
      function abort() {
        finish(false);
      }
      const finish = (approved: boolean, result?: string) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        try {
          notify(card, approved ? 'approved' : 'declined');
          if (approved && result !== undefined) onResult?.(result);
          resolve(approved);
        } catch {
          resolve(false);
        }
      };
      const timer = setTimeout(abort, 60_000);
      this.pending.set(id, {
        projectId,
        card,
        finish,
        revalidate: async () => {
          const pathsNow = await validate();
          return !signal.aborted && check() && JSON.stringify(pathsNow) === JSON.stringify(safe);
        },
      });
      signal.addEventListener('abort', abort, { once: true });
      try {
        notify(card, 'pending');
      } catch {
        finish(false);
      }
    });
  }
}
