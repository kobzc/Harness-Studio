import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { DispatchBaseline } from '@hs/protocol';
import { GitError, runGit, sameFilesystemPath } from './git.js';

const configSink = process.platform === 'win32' ? 'NUL' : '/dev/null';
const localGit = () => ({
  env: {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: configSink,
  },
  disableLazyFetch: true,
});

export async function dispatchBaseline(root: string): Promise<DispatchBaseline> {
  try {
    if (!sameFilesystemPath(root, await realpath(root))) return 'unavailable';
    const options = { ...localGit(), allowNonZero: true };
    const top = await runGit(root, ['rev-parse', '--show-toplevel'], options);
    if (top.code === 0) {
      if (!sameFilesystemPath(root, await realpath(top.stdout.trim()))) return 'nested';
      const head = await runGit(root, ['rev-parse', '--verify', 'HEAD^{commit}'], options);
      if (head.code === 0) return 'ready';
      const marker = join(root, '.git');
      const info = await lstat(marker);
      return info.isDirectory() && sameFilesystemPath(marker, await realpath(marker))
        ? 'unborn'
        : 'unavailable';
    }
    const marker = await lstat(join(root, '.git')).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    return !marker && top.stderr.includes('not a git repository') ? 'missing' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export async function initializeDispatchBaseline(root: string): Promise<{ head: string }> {
  const baseline = await dispatchBaseline(root);
  const options = localGit();
  if (baseline === 'missing') {
    await runGit(root, ['init', '--template='], options);
  } else if (baseline !== 'unborn') {
    throw new GitError('INVALID_WORKTREE', 'An empty Git root is required for initialization.');
  }
  if ((await dispatchBaseline(root)) !== 'unborn') {
    throw new GitError('INVALID_WORKTREE', 'The Git baseline changed during initialization.');
  }

  const ref = (await runGit(root, ['symbolic-ref', 'HEAD'], options)).stdout.trim();
  if (!ref.startsWith('refs/heads/')) {
    throw new GitError('INVALID_REF', 'The project HEAD does not name a local branch.');
  }
  const tree = (
    await runGit(root, ['hash-object', '-w', '-t', 'tree', '--stdin'], options)
  ).stdout.trim();
  // commit-tree leaves the project index and every file outside .git alone.
  const head = (
    await runGit(
      root,
      [
        '-c',
        'user.name=Harness Studio',
        '-c',
        'user.email=harness-studio@localhost',
        '-c',
        'commit.gpgSign=false',
        'commit-tree',
        tree,
        '-m',
        'Initialize empty Harness Studio baseline',
      ],
      options,
    )
  ).stdout.trim();
  await runGit(
    root,
    [
      '-c',
      `core.hooksPath=${configSink}`,
      'update-ref',
      '--no-deref',
      ref,
      head,
      '0'.repeat(head.length),
    ],
    options,
  );
  return { head };
}
