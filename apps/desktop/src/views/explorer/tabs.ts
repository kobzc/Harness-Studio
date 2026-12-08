import type { TabRef } from '../../store/layout';

/** Last segment of a project-relative path. */
export function baseName(path: string): string {
  const clean = path.replace(/\/+$/, '');
  return clean.slice(clean.lastIndexOf('/') + 1) || clean;
}

/** The `file` tab of a project file (one per path). */
export function fileTab(path: string): TabRef {
  return { id: `file:${path}`, kind: 'file', title: baseName(path), path };
}

/** The `diff` tab (HEAD vs working tree) of a changed file. */
export function diffTab(path: string): TabRef {
  return { id: `diff:${path}`, kind: 'diff', title: baseName(path), path };
}
