import { type TaskPlan, type TaskPlanStep, TaskPlanStepSchema } from '@hs/protocol';
import { redact } from '../../raw/redact.js';
import type { DatabaseHandle } from '../sqlite.js';

export class TaskPlansRepo {
  private readonly handle: DatabaseHandle;

  constructor(handle: DatabaseHandle) {
    this.handle = handle;
  }

  get(projectId: string, taskId: string): TaskPlan {
    const { db } = this.handle;
    const header = db
      .prepare('SELECT revision,updated_at FROM task_plans WHERE project_id=? AND task_id=?')
      .get(projectId, taskId);
    const steps = db
      .prepare('SELECT * FROM task_plan_steps WHERE project_id=? AND task_id=? ORDER BY ordinal')
      .all(projectId, taskId);
    return {
      projectId,
      taskId,
      revision: Number(header?.revision ?? 0),
      updatedAt: header ? String(header.updated_at) : null,
      steps: steps.map((row) =>
        TaskPlanStepSchema.parse({
          id: row.id,
          title: row.title,
          body: row.body,
          state: row.state,
          dependencies: JSON.parse(String(row.dependencies_json)),
          evidence: JSON.parse(String(row.evidence_json)),
        }),
      ),
    };
  }

  save(projectId: string, taskId: string, revision: number, steps: TaskPlanStep[]) {
    const { db } = this.handle;
    return this.handle.transaction(() => {
      if (!db.prepare('SELECT 1 FROM tasks WHERE project_id=? AND id=?').get(projectId, taskId))
        throw new Error('The plan task is unavailable in this project.');
      if (this.get(projectId, taskId).revision !== revision)
        throw new Error('The plan changed. Reload it before editing.');
      const seen = new Map<string, TaskPlanStep>();
      for (const step of steps) {
        if (
          seen.has(step.id) ||
          new Set(step.dependencies).size !== step.dependencies.length ||
          step.dependencies.some((required) => !seen.has(required))
        )
          throw new Error('Dependencies must refer to distinct preceding steps of this plan.');
        if (
          step.state === 'done' &&
          (!step.evidence.length ||
            step.dependencies.some((required) => seen.get(required)?.state !== 'done'))
        )
          throw new Error('Complete dependencies and attach evidence before closing this step.');
        for (const evidence of step.evidence) {
          const row =
            evidence.kind === 'event'
              ? db
                  .prepare('SELECT 1 FROM events WHERE project_id=? AND task_id=? AND event_id=?')
                  .get(projectId, taskId, evidence.id)
              : db
                  .prepare(
                    'SELECT 1 FROM verification_runs WHERE project_id=? AND task_id=? AND id=?',
                  )
                  .get(projectId, taskId, evidence.id);
          if (!row) throw new Error('Evidence does not belong to this task.');
        }
        seen.set(step.id, step);
      }
      db.prepare(
        'INSERT INTO task_plans VALUES (?,?,?,?) ON CONFLICT(project_id,task_id) DO UPDATE SET revision=excluded.revision,updated_at=excluded.updated_at',
      ).run(projectId, taskId, revision + 1, new Date().toISOString());
      db.prepare('DELETE FROM task_plan_steps WHERE project_id=? AND task_id=?').run(
        projectId,
        taskId,
      );
      const insert = db.prepare('INSERT INTO task_plan_steps VALUES (?,?,?,?,?,?,?,?,?)');
      for (const [ordinal, step] of steps.entries())
        insert.run(
          step.id,
          projectId,
          taskId,
          ordinal,
          redact(step.title),
          redact(step.body),
          step.state,
          JSON.stringify(step.dependencies),
          JSON.stringify(step.evidence),
        );
      return this.get(projectId, taskId);
    });
  }

  recordEvent(projectId: string, taskId: string, stepId: string, eventId: string) {
    const plan = this.get(projectId, taskId);
    const step = plan.steps.find((item) => item.id === stepId);
    if (!step || step.evidence.length >= 16 || step.evidence.some((item) => item.id === eventId))
      return;
    step.evidence.push({ kind: 'event', id: eventId });
    this.save(projectId, taskId, plan.revision, plan.steps);
  }
}
