import type { Task, TaskClass } from '@hs/protocol';
import type { ProjectsRepo } from '../db/repos/projects.js';
import type { TasksRepo } from '../db/repos/tasks.js';
import { getHeadSha } from '../git/git.js';
import { isProjectGitRoot } from '../git/project-workspace.js';
import { getGitStatus } from '../git/status.js';

export type TasksServiceErrorCode = 'PROJECT_NOT_FOUND' | 'INVALID_TASK_TITLE';

/** Domain error thrown by `TasksService` with a stable machine-readable `code`. */
export class TasksServiceError extends Error {
  readonly code: TasksServiceErrorCode;

  constructor(code: TasksServiceErrorCode, message: string) {
    super(message);
    this.name = 'TasksServiceError';
    this.code = code;
  }
}

export interface TasksServiceDeps {
  tasksRepo: TasksRepo;
  projectsRepo: ProjectsRepo;
  env?: NodeJS.ProcessEnv;
}

export interface CreateTaskParams {
  projectId: string;
  title: string;
  specRef?: string;
  class?: TaskClass;
}

/**
 * Manages project tasks, capturing current Git `HEAD` SHA and working-tree dirty baseline
 * into `baseline_changes_json` at task creation time.
 */
export class TasksService {
  private readonly tasksRepo: TasksRepo;
  private readonly projectsRepo: ProjectsRepo;
  private readonly env?: NodeJS.ProcessEnv;

  constructor(deps: TasksServiceDeps) {
    this.tasksRepo = deps.tasksRepo;
    this.projectsRepo = deps.projectsRepo;
    this.env = deps.env;
  }

  async create(params: CreateTaskParams): Promise<Task> {
    const project = this.projectsRepo.getById(params.projectId);
    if (!project) {
      throw new TasksServiceError('PROJECT_NOT_FOUND', `Project not found: ${params.projectId}`);
    }

    const title = params.title.trim();
    if (title.length === 0) {
      throw new TasksServiceError('INVALID_TASK_TITLE', 'Task title must not be empty');
    }

    const gitOptions = { env: this.env };
    const [headSha, baselineChanges] = (await isProjectGitRoot(project.rootPath, gitOptions))
      ? await Promise.all([
          getHeadSha(project.rootPath, gitOptions),
          getGitStatus(project.rootPath, gitOptions),
        ])
      : [null, []];

    return this.tasksRepo.create({
      projectId: project.id,
      title,
      specRef: params.specRef ?? null,
      class: params.class ?? null,
      baseSha: headSha ?? 'UNBORN',
      baselineChanges,
    });
  }

  list(projectId: string): Task[] {
    const project = this.projectsRepo.getById(projectId);
    if (!project) {
      throw new TasksServiceError('PROJECT_NOT_FOUND', `Project not found: ${projectId}`);
    }
    return this.tasksRepo.listByProject(project.id);
  }

  get(taskId: string): Task | null {
    return this.tasksRepo.getById(taskId);
  }
}
