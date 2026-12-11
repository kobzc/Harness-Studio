import { z } from 'zod';

export const PROVIDER_IDS = ['codex', 'antigravity', 'claude'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export const ProviderSlugSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
  .max(48);
export type ProviderSlug = z.output<typeof ProviderSlugSchema>;

export const RUNTIME_IDS = [
  'codex-appserver',
  'agy-headless',
  'agy-acp',
  'claude-streamjson',
] as const;
export type RuntimeId = (typeof RUNTIME_IDS)[number];
export const RuntimeIdSchema = z.enum(RUNTIME_IDS);

export const PLAN_IDS = [
  'codex:plus',
  'codex:pro',
  'codex:team',
  'antigravity:free',
  'antigravity:plus',
  'antigravity:pro',
  'antigravity:ultra',
  'claude:pro',
  'claude:max',
  'claude:ultra',
  'unknown',
] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export const PlanIdSchema = z.enum(PLAN_IDS);

export const TASK_CLASSES = ['N0', 'N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;
export type TaskClass = (typeof TASK_CLASSES)[number];
export const TaskClassSchema = z.enum(TASK_CLASSES);
