import { z } from 'zod';

export const TaskPlanKeySchema = z.strictObject({
  projectId: z.string().min(1).max(80),
  taskId: z.string().min(1).max(80),
});
export const TaskPlanEvidenceSchema = z.strictObject({
  kind: z.enum(['event', 'verification']),
  id: z.string().min(1).max(80),
});
export const TaskPlanStepSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(1200),
  state: z.enum(['pending', 'active', 'done', 'blocked']),
  dependencies: z.array(z.uuid()).max(12),
  evidence: z.array(TaskPlanEvidenceSchema).max(16),
});
export const TaskPlanSaveSchema = TaskPlanKeySchema.extend({
  revision: z.int().nonnegative(),
  steps: z.array(TaskPlanStepSchema).max(24),
});
export type TaskPlanStep = z.output<typeof TaskPlanStepSchema>;
export type TaskPlan = z.output<typeof TaskPlanSaveSchema> & { updatedAt: string | null };
