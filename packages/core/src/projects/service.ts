import { realpath, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type { Project } from '@hs/protocol';
import type { ProjectsRepo } from '../db/repos/projects.js';
import type { SettingsRepo } from '../db/repos/settings.js';
import { buildChildEnv } from '../proc/env.js';
import { resolveCommand } from '../proc/resolve-command.js';
import { spawnSafe } from '../proc/run.js';

export const ACTIVE_PROJECT_SETTING_KEY = 'active_project_id';

export type ProjectServiceErrorCode = 'NOT_A_GIT_REPO' | 'PROJECT_NOT_FOUND';

/** Domain error thrown by `ProjectsService` with a stable machine-readable `code`. */
export class ProjectServiceError extends Error {
  readonly code: ProjectServiceErrorCode;

  constructor(code: ProjectServiceErrorCode, message: string) {
    super(message);
    this.name = 'ProjectServiceError';
    this.code = code;
  }
}

export interface ProjectsServiceDeps {
  projectsRepo: ProjectsRepo;
  settingsRepo: SettingsRepo;
  env?: NodeJS.ProcessEnv;
}

async function canonicalizePath(targetPath: string): Promise<string> {
  const resolved = resolve(targetPath);
  try {
    return await realpath(resolved);
  } catch {
    return resolved;
  }
}

function samePath(a: string, b: string): boolean {
  if (process.platform === 'win32') {
    return a.toLowerCase() === b.toLowerCase();
  }
  return a === b;
}

/**
 * Manages registered Git projects, enforcing repository validation via shell-free `git rev-parse`
 * and persisting the active project selection in `settings`.
 */
export class ProjectsService {
  private readonly projectsRepo: ProjectsRepo;
  private readonly settingsRepo: SettingsRepo;
  private readonly env: NodeJS.ProcessEnv;

  constructor(deps: ProjectsServiceDeps) {
    this.projectsRepo = deps.projectsRepo;
    this.settingsRepo = deps.settingsRepo;
    this.env = deps.env ?? process.env;
  }

  async add(rootPath: string): Promise<Project> {
    const trimmed = rootPath.trim();
    if (trimmed.length === 0) {
      throw new ProjectServiceError('NOT_A_GIT_REPO', 'NOT_A_GIT_REPO: Project path is empty');
    }

    const resolvedInput = resolve(trimmed);
    let isDir = false;
    try {
      const info = await stat(resolvedInput);
      isDir = info.isDirectory();
    } catch {
      isDir = false;
    }

    if (!isDir) {
      throw new ProjectServiceError(
        'NOT_A_GIT_REPO',
        `NOT_A_GIT_REPO: Directory does not exist: ${resolvedInput}`,
      );
    }

    const childEnv = buildChildEnv(this.env);
    let gitCmd: Awaited<ReturnType<typeof resolveCommand>>;
    try {
      gitCmd = await resolveCommand('git', childEnv);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new ProjectServiceError(
        'NOT_A_GIT_REPO',
        `NOT_A_GIT_REPO: Unable to resolve git executable (${detail})`,
      );
    }

    const child = spawnSafe(
      gitCmd,
      ['-c', 'core.quotepath=false', 'rev-parse', '--show-toplevel'],
      {
        cwd: resolvedInput,
        env: childEnv,
        timeoutMs: 10_000,
      },
    );
    const runResult = await child.result;
    const rawTopLevel = runResult.stdout.trim();

    if (runResult.code !== 0 || runResult.timedOut || rawTopLevel.length === 0) {
      throw new ProjectServiceError(
        'NOT_A_GIT_REPO',
        `NOT_A_GIT_REPO: Path is not inside a Git repository: ${resolvedInput}`,
      );
    }

    const canonicalRoot = await canonicalizePath(rawTopLevel);
    const existing = this.projectsRepo.getByRootPath(canonicalRoot);
    if (existing) {
      return existing;
    }

    if (process.platform === 'win32') {
      const caseMatch = this.projectsRepo
        .list()
        .find((project) => samePath(project.rootPath, canonicalRoot));
      if (caseMatch) {
        return caseMatch;
      }
    }

    return this.projectsRepo.add({
      rootPath: canonicalRoot,
      name: basename(canonicalRoot) || canonicalRoot,
    });
  }

  list(): Project[] {
    return this.projectsRepo.list();
  }

  setActive(id: string): void {
    const project = this.projectsRepo.getById(id);
    if (!project) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project not found: ${id}`);
    }
    this.settingsRepo.set(ACTIVE_PROJECT_SETTING_KEY, project.id);
  }

  getActive(): Project | null {
    const activeId = this.settingsRepo.get<unknown>(ACTIVE_PROJECT_SETTING_KEY);
    if (typeof activeId !== 'string' || activeId.trim().length === 0) {
      return null;
    }
    return this.projectsRepo.getById(activeId);
  }
}
