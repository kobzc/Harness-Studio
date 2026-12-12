import { TASK_CLASSES, type TaskClass, type TaskPlanStep } from '@hs/protocol';
export const sections = ['name', 'rules', 'needs', 'clarify', 'design', 'steps', 'accept'] as const;
export type Spec = Record<(typeof sections)[number], string> & { level: TaskClass };
export const blank: Spec = {
  name: '',
  rules: '',
  needs: '',
  clarify: '',
  design: '',
  steps: '',
  accept: '',
  level: 'N1',
};
export const specPath = 'SPEC-HS.md';
export function lines(spec: Spec) {
  return spec.steps
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}
export function validSteps(spec: Spec) {
  const steps = lines(spec);
  return steps.length > 0 && steps.length <= 24 && steps.every((line) => line.length <= 120);
}
export function compilePlan(spec: Spec): TaskPlanStep[] {
  if (!validSteps(spec)) throw new Error('INVALID_STEPS');
  const result: TaskPlanStep[] = [];
  for (const title of lines(spec)) {
    const last = result.at(-1);
    result.push({
      id: crypto.randomUUID(),
      title,
      body: `${specPath} · ${spec.accept.slice(0, 1100)}`,
      state: 'pending',
      evidence: [],
      dependencies: last ? [last.id] : [],
    });
  }
  return result;
}
// Stable section identifiers survive changes of UI language. A malformed document stays read-only.
export function renderSpec(spec: Spec, label: (key: (typeof sections)[number]) => string) {
  return `${[
    `<!-- hs-sdd:1 ${spec.level} -->`,
    ...sections.map((key) => `<!-- hs:${key} -->\n## ${label(key)}\n\n${spec[key]}`),
  ].join('\n\n')}\n`;
}
export function parseSpec(raw: string): Spec | null {
  const text = raw.replaceAll('\r\n', '\n').replace(/\n$/, '');
  const [head, ...parts] = text.split('\n\n<!-- hs:');
  const level = head?.match(/^<!-- hs-sdd:1 (\S+) -->$/)?.[1] as TaskClass;
  if (!TASK_CLASSES.includes(level) || parts.length !== sections.length) return null;
  const spec = { ...blank, level };
  for (const [i, key] of sections.entries()) {
    const part = parts[i];
    if (!part?.startsWith(`${key} -->\n## `) || !part.includes('\n\n')) return null;
    spec[key] = part.slice(part.indexOf('\n\n') + 2);
  }
  return spec;
}
