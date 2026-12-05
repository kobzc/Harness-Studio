import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';
import { createRepositories } from '../db/repos/index.js';
import { type DatabaseHandle, openDatabase } from '../db/sqlite.js';
import { ProjectServiceError, ProjectsService } from './service.js';

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '--quiet'], { cwd: dir, windowsHide: true });
}

describe('projects/service', () => {
  const tempDirs: string[] = [];
  const dbs: DatabaseHandle[] = [];

  function createService(): { service: ProjectsService; sandboxRoot: string } {
    const sandboxRoot = mkdtempSync(join(tmpdir(), 'hs-projects-test-'));
    tempDirs.push(sandboxRoot);
    const db = openDatabase(':memory:');
    dbs.push(db);
    migrate(db);
    const repos = createRepositories(db);
    const service = new ProjectsService({
      projectsRepo: repos.projects,
      settingsRepo: repos.settings,
    });
    return { service, sandboxRoot };
  }

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('rejects directories outside Git and nonexistent paths with NOT_A_GIT_REPO', async () => {
    const { service, sandboxRoot } = createService();
    const nonGitDir = join(sandboxRoot, 'plain-folder');
    mkdirSync(nonGitDir, { recursive: true });

    await expect(service.add(nonGitDir)).rejects.toMatchObject({
      name: 'ProjectServiceError',
      code: 'NOT_A_GIT_REPO',
    });

    await expect(service.add(join(sandboxRoot, 'missing-folder'))).rejects.toBeInstanceOf(
      ProjectServiceError,
    );
    await expect(service.add(join(sandboxRoot, 'missing-folder'))).rejects.toMatchObject({
      code: 'NOT_A_GIT_REPO',
    });
  });

  it('adds a valid Git repo idempotently, including from a nested subdirectory', async () => {
    const { service, sandboxRoot } = createService();
    const repoDir = join(sandboxRoot, 'demo-repo');
    initGitRepo(repoDir);
    const nestedDir = join(repoDir, 'packages', 'sub');
    mkdirSync(nestedDir, { recursive: true });

    const first = await service.add(repoDir);
    const second = await service.add(repoDir);
    const fromNested = await service.add(nestedDir);

    expect(first.id).toBeTruthy();
    expect(second.id).toBe(first.id);
    expect(fromNested.id).toBe(first.id);
    expect(service.list()).toHaveLength(1);
    expect(first.name).toBe('demo-repo');
  });

  it('accepts Git repository paths containing spaces and Portuguese accents', async () => {
    const { service, sandboxRoot } = createService();
    const accentedRepo = join(sandboxRoot, 'Relatórios de planejamento', 'Projeto Ação Único');
    initGitRepo(accentedRepo);

    const added = await service.add(accentedRepo);
    expect(added.name).toBe('Projeto Ação Único');
    expect(added.rootPath).toContain('Relatórios de planejamento');
    expect(added.rootPath).toContain('Projeto Ação Único');

    const repeated = await service.add(accentedRepo);
    expect(repeated.id).toBe(added.id);
  });

  it('persists active project selection and rejects unknown project IDs', async () => {
    const { service, sandboxRoot } = createService();
    const repoA = join(sandboxRoot, 'repo-a');
    initGitRepo(repoA);

    const projectA = await service.add(repoA);
    expect(service.getActive()).toBeNull();

    service.setActive(projectA.id);
    expect(service.getActive()?.id).toBe(projectA.id);

    expect(() => service.setActive('nonexistent-id')).toThrowError(ProjectServiceError);
    try {
      service.setActive('nonexistent-id');
    } catch (err) {
      expect((err as ProjectServiceError).code).toBe('PROJECT_NOT_FOUND');
    }
  });
});
