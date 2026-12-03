export const PROVIDER_IDS = ['codex', 'antigravity', 'claude'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export type RuntimeId = 'codex-appserver' | 'agy-headless' | 'agy-acp' | 'claude-streamjson';
export type PlanId =
  | 'codex:plus'
  | 'codex:pro'
  | 'antigravity:free'
  | 'antigravity:plus'
  | 'antigravity:pro'
  | 'antigravity:ultra'
  | 'claude:pro'
  | 'claude:max'
  | 'claude:ultra'
  | 'unknown';
export const TASK_CLASSES = ['N0', 'N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;
export type TaskClass = (typeof TASK_CLASSES)[number];
