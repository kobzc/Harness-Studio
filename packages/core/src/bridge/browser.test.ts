import { realpath } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { ToolApprovals } from './approvals.js';
import { previewTool } from './browser.js';

it('never forwards non-local URLs, credentials, script input or interaction without a grant', async () => {
  const ask = vi.fn(async () => 'ok');
  const url = 'http://127.0.0.1:4000/';
  const read = previewTool('read', ask);
  for (const args of [
    { url, action: 'click', label: 'Next' },
    { url, action: 'read', js: 'bad' },
    { url: 'http://127.0.0.1:4000/?key=a', action: 'open' },
    { url: 'http://example.org/', action: 'open' },
  ])
    await expect(read.call(args)).rejects.toThrow();
  expect(ask).not.toHaveBeenCalled();
  await previewTool('interact', ask).call({ url, action: 'click', label: 'Next' });
  expect(ask).toHaveBeenCalledWith(JSON.stringify({ url, action: 'click', label: 'Next' }));
});

it('requires one desktop claim even after a remote recommendation and rechecks revocation', async () => {
  const approvals = new ToolApprovals();
  const worktree = await realpath(process.cwd());
  const signal = new AbortController().signal;
  const answer = vi.fn();
  let active = true;
  const request = async () => {
    const result = approvals.ask({
      projectId: 'fixture',
      runId: 'run',
      operation: 'browser',
      paths: [],
      detail: '{"action":"read","url":"http://127.0.0.1:4000/"}',
      worktree,
      signal,
      check: () => active,
      notify: () => {},
      onResult: answer,
    });
    await vi.waitFor(() => expect(approvals.forProject('fixture')).toHaveLength(1));
    const card = approvals.forProject('fixture')[0];
    if (!card) throw new Error('Missing request');
    return { id: card.id, result };
  };
  const first = await request();
  approvals.recommend('fixture', 'run', first.id);
  expect(approvals.describe('fixture', 'run', first.id).remoteReview).toBe(true);
  await approvals.resolve('fixture', 'run', first.id, true, 'unclaimed');
  expect(await first.result).toBe(false);
  expect(answer).not.toHaveBeenCalled();
  const second = await request();
  await expect(approvals.claimBrowser('foreign', 'run', second.id)).rejects.toThrow();
  const claims = await Promise.allSettled([
    approvals.claimBrowser('fixture', 'run', second.id),
    approvals.claimBrowser('fixture', 'run', second.id),
  ]);
  expect(claims.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
  await approvals.resolve('fixture', 'run', second.id, true, 'local result');
  expect(await second.result).toBe(true);
  expect(answer).toHaveBeenCalledWith('local result');
  const third = await request();
  active = false;
  await expect(approvals.claimBrowser('fixture', 'run', third.id)).rejects.toThrow();
  await approvals.resolve('fixture', 'run', third.id, false);
  expect(await third.result).toBe(false);
  expect(answer).toHaveBeenCalledOnce();
});
