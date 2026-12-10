import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

  function createService(): {
    service: ProjectsService;
    sandboxRoot: string;
    repos: ReturnType<typeof createRepositories>;
  } {
    const sandboxRoot = mkdtempSync(join(tmpdir(), 'hs-projects-test-'));
    tempDirs.push(sandboxRoot);
    const db = openDatabase(':memory:');
    dbs.push(db);
    migrate(db);
    const repos = createRepositories(db);
    const service = new ProjectsService({
      db,
      projectsRepo: repos.projects,
      settingsRepo: repos.settings,
    });
    return { service, sandboxRoot, repos };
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

  it('accepts a folder without Git (D-02) and marks it opened', async () => {
    const { service, sandboxRoot } = createService();
    const plain = join(sandboxRoot, 'Área de Trabalho', 'projeto ç');
    mkdirSync(plain, { recursive: true });

    const added = await service.add(plain);
    expect(added.name).toBe('projeto ç');
    expect(added.lastOpenedAt).toEqual(expect.any(String));
    expect(service.list()).toHaveLength(1);
  });

  it('rejects a missing path with E_PATH_NOT_FOUND carrying data.path', async () => {
    const { service, sandboxRoot } = createService();
    const missing = join(sandboxRoot, 'missing-folder');
    await expect(service.add(missing)).rejects.toMatchObject({
      name: 'ProjectServiceError',
      code: 'E_PATH_NOT_FOUND',
      data: { path: missing },
    });
    await expect(service.add('   ')).rejects.toMatchObject({ code: 'E_PATH_NOT_FOUND' });
  });

  it('rejects a file with E_NOT_A_DIRECTORY', async () => {
    const { service, sandboxRoot } = createService();
    const file = join(sandboxRoot, 'a-file.txt');
    writeFileSync(file, 'x');
    await expect(service.add(file)).rejects.toMatchObject({
      code: 'E_NOT_A_DIRECTORY',
      data: { path: file },
    });
  });

  it('rejects duplicates with E_ALREADY_REGISTERED carrying the existing project', async () => {
    const { service, sandboxRoot } = createService();
    const dir = join(sandboxRoot, 'dup');
    mkdirSync(dir, { recursive: true });
    const first = await service.add(dir);

    const err = await service.add(dir).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProjectServiceError);
    expect((err as ProjectServiceError).code).toBe('E_ALREADY_REGISTERED');
    expect((err as ProjectServiceError).data).toMatchObject({
      path: expect.any(String),
      project: { id: first.id },
    });
    if (process.platform === 'win32') {
      await expect(service.add(dir.toUpperCase())).rejects.toMatchObject({
        code: 'E_ALREADY_REGISTERED',
      });
    }
    expect(service.list()).toHaveLength(1);
  });

  it('open updates last_opened_at and sets the active project; unknown id fails', async () => {
    const { service, sandboxRoot } = createService();
    const dir = join(sandboxRoot, 'p');
    mkdirSync(dir, { recursive: true });
    const project = await service.add(dir, { now: () => '2026-01-01T00:00:00.000Z' });
    expect(project.lastOpenedAt).toBe('2026-01-01T00:00:00.000Z');

    const opened = service.open(project.id, { now: () => '2026-02-02T00:00:00.000Z' });
    expect(opened.lastOpenedAt).toBe('2026-02-02T00:00:00.000Z');
    expect(service.getActive()?.id).toBe(project.id);
    expect(() => service.open('nope')).toThrowError(ProjectServiceError);
  });

  it('recent orders by last_opened_at desc, caps at 10 and skips never-opened', async () => {
    const { service, sandboxRoot } = createService();
    const ids: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const dir = join(sandboxRoot, `p${i}`);
      mkdirSync(dir, { recursive: true });
      const p = await service.add(dir, {
        now: () => `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      });
      ids.push(p.id);
    }
    const recent = service.recent();
    expect(recent).toHaveLength(10);
    expect(recent[0]?.id).toBe(ids[11]);
    expect(recent[9]?.id).toBe(ids[2]);
    expect(service.recent(3).map((p) => p.id)).toEqual([ids[11], ids[10], ids[9]]);
  });

  it('remove deletes only the registration, clears active, never touches files', async () => {
    const { service, sandboxRoot } = createService();
    const dir = join(sandboxRoot, 'keep-me');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'file.txt'), 'data');
    const project = await service.add(dir);
    service.setActive(project.id);

    service.remove(project.id);
    expect(service.list()).toHaveLength(0);
    expect(service.getActive()).toBeNull();
    expect(existsSync(join(dir, 'file.txt'))).toBe(true);
    expect(() => service.remove(project.id)).toThrowError(ProjectServiceError);
  });

  it('remove refuses with E_PROJECT_IN_USE when other records reference the project', async () => {
    const { service, sandboxRoot, repos } = createService();
    const dir = join(sandboxRoot, 'used');
    mkdirSync(dir, { recursive: true });
    const project = await service.add(dir);
    repos.projects.appendRoutingPolicy({
      projectId: project.id,
      yaml: 'x: 1',
      yamlSha256: 'abc',
    });
    expect(() => service.remove(project.id)).toThrowError(
      expect.objectContaining({ code: 'E_PROJECT_IN_USE' }),
    );
    expect(service.list()).toHaveLength(1);
  });

  it('preserves the project registration when a session is its only recorded data', async () => {
    const { service, sandboxRoot, repos } = createService();
    const dir = join(sandboxRoot, 'with-session');
    mkdirSync(dir);
    const project = await service.add(dir);
    repos.sessions.create({
      projectId: project.id,
      provider: 'codex',
      requestedModel: 'fixture-model',
      role: 'implementer',
    });
    expect(() => service.remove(project.id)).toThrowError(
      expect.objectContaining({ code: 'E_PROJECT_IN_USE' }),
    );
    expect(service.list()).toHaveLength(1);
  });

  it('accepts Git repository paths containing spaces and Portuguese accents', async () => {
    const { service, sandboxRoot } = createService();
    const accentedRepo = join(sandboxRoot, 'Relatórios de planejamento', 'Projeto Ação Único');
    initGitRepo(accentedRepo);

    const added = await service.add(accentedRepo);
    expect(added.name).toBe('Projeto Ação Único');
    expect(added.rootPath).toContain('Relatórios de planejamento');
    expect(added.rootPath).toContain('Projeto Ação Único');

    await expect(service.add(accentedRepo)).rejects.toMatchObject({
      code: 'E_ALREADY_REGISTERED',
      data: { project: { id: added.id } },
    });
  });

  it('does not expand a native folder selection to the top-level Git directory', async () => {
    const { service, sandboxRoot } = createService();
    const repository = join(sandboxRoot, 'Projeto Ação');
    const selected = join(repository, 'subpasta');
    initGitRepo(repository);
    mkdirSync(selected);
    await expect(service.add(selected, { exactRoot: true })).rejects.toMatchObject({
      code: 'E_PROJECT_ROOT_CHANGED',
    });
    expect(service.list()).toEqual([]);
    expect((await service.add(repository, { exactRoot: true })).name).toBe('Projeto Ação');
  });

  it('does not let a bare-repo layout redirect the project root (safe.bareRepository=explicit)', async () => {
    const { service, sandboxRoot } = createService();
    const decoyWorktree = join(sandboxRoot, 'decoy-worktree');
    mkdirSync(decoyWorktree, { recursive: true });
    const folder = join(sandboxRoot, 'pasta-com-bare');
    execFileSync('git', ['init', '--bare', '--quiet', folder], { windowsHide: true });
    execFileSync('git', ['--git-dir', folder, 'config', 'core.bare', 'false'], {
      windowsHide: true,
    });
    execFileSync('git', ['--git-dir', folder, 'config', 'core.worktree', decoyWorktree], {
      windowsHide: true,
    });

    const added = await service.add(folder);
    expect(added.name).toBe('pasta-com-bare');
    expect(added.rootPath).not.toContain('decoy-worktree');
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

  it('clearRecent drops the project from recent, keeps row and history, clears active', async () => {
    const { service, sandboxRoot, repos } = createService();
    const dir = join(sandboxRoot, 'recent-clear');
    mkdirSync(dir, { recursive: true });
    const project = await service.add(dir);
    repos.projects.appendRoutingPolicy({ projectId: project.id, yaml: 'x: 1', yamlSha256: 'abc' });
    service.open(project.id);
    expect(service.recent().map((p) => p.id)).toEqual([project.id]);

    service.clearRecent(project.id);

    expect(service.recent()).toHaveLength(0);
    expect(service.list().map((p) => p.id)).toEqual([project.id]);
    expect(service.list()[0]?.lastOpenedAt).toBeNull();
    expect(repos.projects.listRoutingPolicies(project.id)).toHaveLength(1);
    expect(service.getActive()).toBeNull();
    expect(() => service.clearRecent('nope')).toThrowError(
      expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }),
    );
  });
});
