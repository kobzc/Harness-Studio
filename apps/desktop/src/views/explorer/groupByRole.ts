export type FileRole = 'specs' | 'tests' | 'config' | 'interface' | 'core' | 'other';

export const FILE_ROLE_ORDER: readonly FileRole[] = [
  'specs',
  'core',
  'interface',
  'tests',
  'config',
  'other',
] as const;

export interface RoleGroup<T> {
  role: FileRole;
  items: T[];
}

export interface GroupByRoleOptions {
  includeEmpty?: boolean;
}

const TEST_DIR_SEGMENTS = new Set(['__tests__', '__mocks__', 'test', 'tests', 'fixtures', 'e2e']);
const SPEC_DIR_SEGMENTS = new Set(['docs', 'doc', 'adr', 'adrs', 'rfc', 'rfcs', 'specs', 'plans']);
const CONFIG_DIR_SEGMENTS = new Set(['.github', '.vscode', '.husky', 'config', 'configs']);
const INTERFACE_DIR_SEGMENTS = new Set(['components', 'views', 'pages', 'styles', 'ui']);

const CONFIG_EXACT_NAMES = new Set([
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'biome.json',
  'biome.jsonc',
  'cargo.toml',
  'cargo.lock',
  'tauri.conf.json',
  'dockerfile',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.nvmrc',
  '.npmrc',
  '.prettierrc',
  '.eslintrc',
]);

const INTERFACE_EXTENSIONS = new Set(['.tsx', '.jsx', '.css', '.scss', '.less', '.html', '.htm']);
const CORE_EXTENSIONS = new Set([
  '.ts',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
  '.rs',
  '.py',
  '.go',
  '.sql',
]);
const CONFIG_EXTENSIONS = new Set(['.toml', '.yaml', '.yml', '.ini', '.lock']);

function getExtension(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx <= 0) {
    return '';
  }
  return fileName.slice(dotIdx);
}

export function classifyFileRole(rawPath: string): FileRole {
  const normalized = rawPath
    .replaceAll('\\', '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .toLowerCase();

  if (!normalized) {
    return 'other';
  }

  const segments = normalized.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] ?? '';
  const dirSegments = segments.slice(0, -1);
  const ext = getExtension(fileName);

  // 1. Tests (directories or test/spec file patterns — never stealing docs/spec/*.md)
  if (
    dirSegments.some((seg) => TEST_DIR_SEGMENTS.has(seg)) ||
    /\.(test|spec|stories)\.[a-z0-9]+$/i.test(fileName) ||
    /_test\.rs$/i.test(fileName)
  ) {
    return 'tests';
  }

  // 2. Specs & documentation
  if (dirSegments.some((seg) => SPEC_DIR_SEGMENTS.has(seg)) || ext === '.md' || ext === '.mdx') {
    return 'specs';
  }

  // 3. Configuration & manifests
  if (
    dirSegments.some((seg) => CONFIG_DIR_SEGMENTS.has(seg)) ||
    CONFIG_EXACT_NAMES.has(fileName) ||
    /^tsconfig(\..+)?\.json$/i.test(fileName) ||
    /\.config\.[a-z0-9]+$/i.test(fileName) ||
    /^docker-compose.*\.ya?ml$/i.test(fileName) ||
    fileName.startsWith('.env') ||
    CONFIG_EXTENSIONS.has(ext)
  ) {
    return 'config';
  }

  // 4. Interface (UI components, views, styles, protocol contracts)
  if (
    normalized.startsWith('packages/protocol/') ||
    dirSegments.some((seg) => INTERFACE_DIR_SEGMENTS.has(seg)) ||
    INTERFACE_EXTENSIONS.has(ext)
  ) {
    return 'interface';
  }

  // 5. Core (backend, domain logic, Rust, desktop libs/store)
  if (
    normalized.startsWith('packages/core/') ||
    normalized.includes('src-tauri/src/') ||
    CORE_EXTENSIONS.has(ext)
  ) {
    return 'core';
  }

  return 'other';
}

export function groupByRole<T extends string | { path: string }>(
  items: readonly T[],
  options: GroupByRoleOptions = {},
): RoleGroup<T>[] {
  const buckets = new Map<FileRole, T[]>();
  for (const role of FILE_ROLE_ORDER) {
    buckets.set(role, []);
  }

  for (const item of items) {
    const filePath = typeof item === 'string' ? item : item.path;
    const role = classifyFileRole(filePath);
    buckets.get(role)?.push(item);
  }

  const result: RoleGroup<T>[] = [];
  for (const role of FILE_ROLE_ORDER) {
    const groupedItems = buckets.get(role) ?? [];
    if (options.includeEmpty || groupedItems.length > 0) {
      result.push({ role, items: groupedItems });
    }
  }
  return result;
}
