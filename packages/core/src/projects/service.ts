import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type { Project } from '@hs/protocol';
import type { ProjectsRepo } from '../db/repos/projects.js';
import type { SettingsRepo } from '../db/repos/settings.js';
import type { DatabaseHandle } from '../db/sqlite.js';
import { buildChildEnv } from '../proc/env.js';
import { resolveCommand } from '../proc/resolve-command.js';
import { spawnSafe } from '../proc/run.js';

export const ACTIVE_PROJECT_SETTING_KEY = 'active_project_id';

export type ProjectServiceErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'E_PATH_NOT_FOUND'
  | 'E_NOT_A_DIRECTORY'
  | 'E_PERMISSION_DENIED'
  | 'E_PROJECT_ROOT_CHANGED'
  | 'E_ALREADY_REGISTERED'
  | 'E_PROJECT_IN_USE';

/** Domain error thrown by `ProjectsService` with a stable machine-readable `code` and optional `data`. */
export class ProjectServiceError extends Error {
  readonly code: ProjectServiceErrorCode;
  readonly data?: Record<string, unknown>;

  constructor(code: ProjectServiceErrorCode, message: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'ProjectServiceError';
    this.code = code;
    this.data = data;
  }
}

export interface ProjectClockOptions {
  now?: () => string;
  exactRoot?: boolean;
}

const DEFAULT_RECENT_LIMIT = 10;
const defaultNow = (): string => new Date().toISOString();

export interface ProjectsServiceDeps {
  db: DatabaseHandle;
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
  private readonly db: DatabaseHandle;
  private readonly projectsRepo: ProjectsRepo;
  private readonly settingsRepo: SettingsRepo;
  private readonly env: NodeJS.ProcessEnv;

  constructor(deps: ProjectsServiceDeps) {
    this.db = deps.db;
    this.projectsRepo = deps.projectsRepo;
    this.settingsRepo = deps.settingsRepo;
    this.env = deps.env ?? process.env;
  }

  async add(rootPath: string, options?: ProjectClockOptions): Promise<Project> {
    const trimmed = rootPath.trim();
    if (trimmed.length === 0) {
      throw new ProjectServiceError('E_PATH_NOT_FOUND', 'E_PATH_NOT_FOUND: Project path is empty', {
        path: rootPath,
      });
    }

    const resolvedInput = resolve(trimmed);
    await this.assertReadableDirectory(resolvedInput);

    const canonicalRoot = await this.resolveProjectRoot(resolvedInput);
    if (options?.exactRoot && !samePath(resolvedInput, canonicalRoot)) {
      throw new ProjectServiceError(
        'E_PROJECT_ROOT_CHANGED',
        'E_PROJECT_ROOT_CHANGED: Select the project root directly in the native folder dialog',
        { path: canonicalRoot },
      );
    }
    const existing =
      this.projectsRepo.getByRootPath(canonicalRoot) ??
      this.projectsRepo.list().find((project) => samePath(project.rootPath, canonicalRoot));
    if (existing) {
      throw new ProjectServiceError(
        'E_ALREADY_REGISTERED',
        `E_ALREADY_REGISTERED: Project is already registered: ${canonicalRoot}`,
        { path: canonicalRoot, project: existing },
      );
    }

    return this.projectsRepo.add({
      rootPath: canonicalRoot,
      name: basename(canonicalRoot) || canonicalRoot,
      lastOpenedAt: (options?.now ?? defaultNow)(),
    });
  }

  /** Marks the project as opened now and makes it the active project. */
  open(id: string, options?: ProjectClockOptions): Project {
    this.setActive(id);
    const opened = this.projectsRepo.markOpened(id, (options?.now ?? defaultNow)());
    if (!opened) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project not found: ${id}`);
    }
    return opened;
  }

  recent(limit = DEFAULT_RECENT_LIMIT): Project[] {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), DEFAULT_RECENT_LIMIT);
    return this.projectsRepo.listRecent(bounded);
  }

  /**
   * Drops the project from `recent` (sets `last_opened_at` to NULL) and clears the active selection
   * if it was active. Never deletes rows or files.
   */
  clearRecent(id: string): void {
    if (!this.projectsRepo.clearOpened(id)) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project not found: ${id}`);
    }
    this.clearActiveIf(id);
  }

  /**
   * Removes only the registration row (never touches files). Refused with `E_PROJECT_IN_USE` while
   * tasks, runs, routing policies, verification runs or drafts still reference the project, so user
   * data is never cascade-deleted silently.
   */
  remove(id: string): Project {
    return this.db.transaction(() => {
      const project = this.projectsRepo.getById(id);
      if (!project) {
        throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project not found: ${id}`);
      }
      if (this.projectsRepo.hasReferences(id)) {
        throw new ProjectServiceError(
          'E_PROJECT_IN_USE',
          `E_PROJECT_IN_USE: Project has recorded data and cannot be removed: ${project.rootPath}`,
          { path: project.rootPath, project },
        );
      }
      this.projectsRepo.remove(id);
      this.clearActiveIf(id);
      return project;
    });
  }

  private clearActiveIf(id: string): void {
    if (this.settingsRepo.get<unknown>(ACTIVE_PROJECT_SETTING_KEY) === id) {
      this.settingsRepo.delete(ACTIVE_PROJECT_SETTING_KEY);
    }
  }

  private async assertReadableDirectory(resolvedInput: string): Promise<void> {
    try {
      const info = await stat(resolvedInput);
      if (!info.isDirectory()) {
        throw new ProjectServiceError(
          'E_NOT_A_DIRECTORY',
          `E_NOT_A_DIRECTORY: Path is not a directory: ${resolvedInput}`,
          { path: resolvedInput },
        );
      }
      await access(resolvedInput, constants.R_OK);
    } catch (err) {
      if (err instanceof ProjectServiceError) {
        throw err;
      }
      const errno = (err as NodeJS.ErrnoException).code;
      const data = { path: resolvedInput };
      if (errno === 'ENOENT') {
        throw new ProjectServiceError(
          'E_PATH_NOT_FOUND',
          `E_PATH_NOT_FOUND: Path does not exist: ${resolvedInput}`,
          data,
        );
      }
      if (errno === 'ENOTDIR') {
        throw new ProjectServiceError(
          'E_NOT_A_DIRECTORY',
          `E_NOT_A_DIRECTORY: Path is not a directory: ${resolvedInput}`,
          data,
        );
      }
      if (errno === 'EACCES' || errno === 'EPERM') {
        throw new ProjectServiceError(
          'E_PERMISSION_DENIED',
          `E_PERMISSION_DENIED: Permission denied: ${resolvedInput}`,
          data,
        );
      }
      throw err;
    }
  }

  /** Git top-level when the folder is inside a repository, otherwise the folder itself (D-02). */
  private async resolveProjectRoot(resolvedInput: string): Promise<string> {
    const childEnv = buildChildEnv(this.env);
    try {
      const gitCmd = await resolveCommand('git', childEnv);
      const child = spawnSafe(
        gitCmd,
        // Same hardening as runGit: a bare-repo layout inside the folder must never be discovered
        // (its core.worktree could redirect the project root anywhere on disk).
        [
          '-c',
          'core.quotepath=false',
          '-c',
          'safe.bareRepository=explicit',
          'rev-parse',
          '--show-toplevel',
        ],
        { cwd: resolvedInput, env: childEnv, timeoutMs: 10_000 },
      );
      const runResult = await child.result;
      const rawTopLevel = runResult.stdout.trim();
      if (runResult.code === 0 && !runResult.timedOut && rawTopLevel.length > 0) {
        return await canonicalizePath(rawTopLevel);
      }
    } catch {
      // git unavailable: fall back to the plain folder.
    }
    return canonicalizePath(resolvedInput);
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
