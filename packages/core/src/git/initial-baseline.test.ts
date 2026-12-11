import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runGit } from './git.js';
import { dispatchBaseline, initializeDispatchBaseline } from './initial-baseline.js';

let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'hs-first-baseline-')));
  await writeFile(join(root, 'original.txt'), 'existing bytes');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('creates an empty local commit and leaves existing files outside the worktree baseline', async () => {
  expect(await dispatchBaseline(root)).toBe('missing');
  const { head } = await initializeDispatchBaseline(root);
  expect(await dispatchBaseline(root)).toBe('ready');
  expect((await runGit(root, ['rev-parse', 'HEAD'])).stdout.trim()).toBe(head);
  expect((await runGit(root, ['ls-tree', '-r', 'HEAD'])).stdout).toBe('');
  expect((await runGit(root, ['status', '--porcelain'])).stdout.trim()).toBe('?? original.txt');
  expect(await readFile(join(root, 'original.txt'), 'utf8')).toBe('existing bytes');
  await expect(initializeDispatchBaseline(root)).rejects.toMatchObject({
    code: 'INVALID_WORKTREE',
  });
});

it('preserves the index of an unborn repository and refuses its nested directory', async () => {
  await runGit(root, ['init', '--template=']);
  await runGit(root, ['add', 'original.txt']);
  const nested = join(root, 'nested');
  await mkdir(nested);
  expect(await dispatchBaseline(root)).toBe('unborn');
  expect(await dispatchBaseline(nested)).toBe('nested');
  await expect(initializeDispatchBaseline(nested)).rejects.toMatchObject({
    code: 'INVALID_WORKTREE',
  });
  const before = await readFile(join(root, '.git', 'index'));
  await initializeDispatchBaseline(root);
  expect((await runGit(root, ['ls-tree', '-r', 'HEAD'])).stdout).toBe('');
  expect(await readFile(join(root, '.git', 'index'))).toEqual(before);
  expect((await runGit(root, ['diff', '--cached', '--name-only'])).stdout.trim()).toBe(
    'original.txt',
  );
});
