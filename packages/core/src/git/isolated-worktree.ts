import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from './git.js';

export async function isolatedGitConfig(root: string, dataDir: string) {
  const filters = await runGit(root, ['config', '--name-only', '--get-regexp', '^filter\\.'], {
    allowNonZero: true,
  });
  if (filters.truncated || (filters.code !== 0 && filters.code !== 1))
    throw new Error('Cannot inspect Git filter configuration');
  const names = new Set(
    filters.stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((key) => {
        const match = /^filter\.([a-z0-9][a-z0-9._-]{0,80})\.[a-z]+$/i.exec(key);
        if (!match?.[1]) throw new Error('Cannot safely suppress an unrecognized Git filter');
        return match[1];
      }),
  );
  const disableFilters = [...names].flatMap((name) =>
    ['process=', 'smudge=', 'clean=', 'required=false'].flatMap((option) => [
      '-c',
      `filter.${name}.${option}`,
    ]),
  );
  const noHooks = join(dataDir, 'empty-hooks');
  await mkdir(noHooks, { recursive: true });
  return [
    '--no-replace-objects',
    '-c',
    `core.hooksPath=${noHooks}`,
    '-c',
    'core.fsmonitor=false',
    ...disableFilters,
  ];
}

export async function createIsolatedWorktree(
  root: string,
  dataDir: string,
  worktree: string,
  baseSha: string,
) {
  const config = await isolatedGitConfig(root, dataDir);
  await runGit(root, [...config, 'worktree', 'add', '--detach', '--', worktree, baseSha], {
    disableLazyFetch: true,
  });
}
