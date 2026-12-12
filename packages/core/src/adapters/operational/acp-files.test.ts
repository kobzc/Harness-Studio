import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { projectFileTools } from '../../bridge/project-files.js';
import { acpClientFiles } from './acp-files.js';

it('binds ACP file RPCs to a session, its revision and desktop approval', async ({
  onTestFinished,
}) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hs-acp-files-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'plan.md');
  const cwd = join(root, 'scratch');
  const signal = new AbortController();
  const approve = vi.fn(async () => true);
  const activity = vi.fn();
  const files = acpClientFiles(
    cwd,
    projectFileTools(root, true, signal.signal, async () => {}, undefined, approve),
    activity,
  );
  const input = { sessionId: 'session', path: join(cwd, 'plan.md') };
  await writeFile(file, 'one\ntwo\n');
  await expect(files.handle('other', 'fs/read_text_file', input)).rejects.toThrow();
  await expect(
    files.handle('session', 'fs/read_text_file', { ...input, path: file }),
  ).rejects.toThrow();
  expect(
    await files.handle('session', 'fs/read_text_file', { ...input, line: 2, limit: 1 }),
  ).toEqual({ content: 'two\n' });
  const save = () => files.handle('session', 'fs/write_text_file', { ...input, content: 'new' });
  await expect(save()).rejects.toThrow(/changed/);
  await files.handle('session', 'fs/read_text_file', input);
  await writeFile(file, 'local edit');
  await expect(save()).rejects.toThrow(/changed/);
  expect(approve).not.toHaveBeenCalled();
  await files.handle('session', 'fs/read_text_file', input);
  await save();
  expect(approve).toHaveBeenCalledOnce();
  expect(await readFile(file, 'utf8')).toBe('new');
  expect(activity).toHaveBeenCalledWith('plan.md', 'file');
  signal.abort();
  await expect(save()).rejects.toThrow();
});
