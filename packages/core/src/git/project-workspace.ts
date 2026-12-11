import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Project } from '@hs/protocol';
import {
  getHeadSha,
  isPathInsideRoot,
  type RunGitOptions,
  runGit,
  sameFilesystemPath,
} from './git.js';
import { isolatedGitConfig } from './isolated-worktree.js';
import { listWorktrees } from './worktrees.js';

type WorkspaceProject = Pick<Project, 'id' | 'rootPath'>;

const sha = /^[a-f0-9]{40,64}$/i;
const isMissing = (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return null;
  throw error;
};

function privateRepository(project: WorkspaceProject, dataDir: string) {
  const identity = createHash('sha256').update(JSON.stringify([project.id, project.rootPath]));
  return join(dataDir, 'project-repositories', identity.digest('hex'));
}

async function realDirectory(path: string) {
  const info = await lstat(path).catch(isMissing);
  if (!info) return false;
  if (!info.isDirectory() || !sameFilesystemPath(await realpath(path), path))
    throw new Error('Project workspace path changed.');
  return true;
}

export async function isProjectGitRoot(root: string, options?: RunGitOptions) {
  if (!(await realDirectory(root))) throw new Error('Project folder is missing.');
  const top = await runGit(root, ['rev-parse', '--show-toplevel'], {
    ...options,
    allowNonZero: true,
  });
  return top.code === 0 && sameFilesystemPath(await realpath(top.stdout.trim()), root);
}

/** Keep a Git audit baseline even when the opened folder has no Git history. */
export async function operationalBaseline(project: WorkspaceProject, dataDir: string) {
  if (await isProjectGitRoot(project.rootPath)) {
    const head = await getHeadSha(project.rootPath);
    if (head) return { repository: project.rootPath, head };
  }
  const repository = privateRepository(project, dataDir);
  if (!(await realDirectory(repository))) {
    const directory = join(dataDir, 'project-repositories');
    await mkdir(directory, { recursive: true });
    await realDirectory(directory);
    const temp = await mkdtemp(join(directory, '.init-'));
    try {
      await runGit(temp, ['init', '--initial-branch=workspace', '--template=']);
      const config = await isolatedGitConfig(temp, dataDir);
      await runGit(temp, [
        ...config,
        '-c',
        'user.name=Harness Studio',
        '-c',
        'user.email=workspace@harness.invalid',
        'commit',
        '--no-gpg-sign',
        '--allow-empty',
        '-m',
        'Workspace audit baseline',
      ]);
      try {
        await rename(temp, repository);
      } catch (error) {
        if (!(await realDirectory(repository))) throw error;
      }
    } finally {
      // The temporary directory is exclusively owned by this operation.
      await rm(temp, { recursive: true, force: true });
    }
  }
  const result = await runGit(repository, ['rev-parse', '--verify', 'refs/heads/workspace']);
  const head = result.stdout.trim();
  if (!sha.test(head)) throw new Error('Private audit baseline is invalid.');
  return { repository, head };
}

export async function projectWorktreeRepositories(project: WorkspaceProject, dataDir: string) {
  const repositories: string[] = [];
  if (await isProjectGitRoot(project.rootPath)) repositories.push(project.rootPath);
  const repository = privateRepository(project, dataDir);
  if (await realDirectory(repository)) repositories.push(repository);
  return repositories;
}

export async function registeredOperationalWorktree(
  project: WorkspaceProject,
  dataDir: string,
  path: string,
) {
  if (!isPathInsideRoot(join(dataDir, 'worktrees'), path) || !(await realDirectory(path)))
    return null;
  for (const repository of await projectWorktreeRepositories(project, dataDir)) {
    const tree = (await listWorktrees(repository)).find(
      (entry) => !entry.isMain && sameFilesystemPath(entry.path, path),
    );
    if (tree) return { repository, tree };
  }
  return null;
}
