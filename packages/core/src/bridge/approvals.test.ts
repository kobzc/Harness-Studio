import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { ToolApprovals } from './approvals.js';

it('declines escaped paths and invalidates one-shot approval when scope changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hs-tool-approval-'));
  try {
    await writeFile(join(root, 'fixture.txt'), 'local');
    const approvals = new ToolApprovals();
    const signal = new AbortController().signal;
    let allowed = true;
    const args = {
      projectId: 'project',
      runId: 'run',
      worktree: root,
      operation: 'read_file' as const,
      signal,
      check: () => allowed,
      notify: vi.fn(),
    };
    await expect(approvals.ask({ ...args, paths: ['../outside.txt'] })).resolves.toBe(false);
    const requested = approvals.ask({ ...args, paths: ['fixture.txt'] });
    await vi.waitFor(() => expect(approvals.list('project', 'run')).toHaveLength(1));
    const [card] = approvals.list('project', 'run');
    if (!card) throw new Error('Missing approval');
    await expect(approvals.resolve('other-project', 'run', card.id, true)).rejects.toThrow(
      'no longer pending',
    );
    allowed = false;
    await approvals.resolve('project', 'run', card.id, true);
    await expect(requested).resolves.toBe(false);
    expect(args.notify).toHaveBeenLastCalledWith(card, 'declined');
    expect(approvals.list('project', 'run')).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('offers a write approval for a new file directly under the project root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hs-tool-approval-new-'));
  try {
    const approvals = new ToolApprovals();
    const requested = approvals.ask({
      projectId: 'project',
      runId: 'run',
      worktree: root,
      operation: 'project_patch',
      paths: ['SPEC.md'],
      signal: new AbortController().signal,
      check: () => true,
      notify: vi.fn(),
    });
    await vi.waitFor(() => expect(approvals.list('project', 'run')).toHaveLength(1));
    const [card] = approvals.list('project', 'run');
    if (!card) throw new Error('Missing approval');
    await approvals.resolve('project', 'run', card.id, true);
    await expect(requested).resolves.toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
