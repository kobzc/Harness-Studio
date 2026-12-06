import type { Dirent } from 'node:fs';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import yaml from 'yaml';
import { z } from 'zod';
import { canonicalizeRepoPath, compareCodePoints, isPathInsideRoot } from '../git/git.js';

export const HARNESS_STUDIO_DIR = '.harness-studio';
export const PROJECT_CONFIG_REL_PATH = '.harness-studio/project.yaml';

export const DEFAULT_SPEC_PATTERNS = ['docs/SPEC.md', 'SPEC.md', 'docs/spec/*.md'] as const;

const WINDOWS_DRIVE_REGEX = /^[A-Za-z]:/;
const GLOB_META_REGEX = /[*?]/;
const IGNORED_WALK_DIRS = new Set(['.git', 'node_modules']);

export type ProjectConfigErrorCode = 'INVALID_CONFIG' | 'PATH_ESCAPES';

/** Domain error thrown when `.harness-studio/project.yaml` is invalid or attempts path escapes. */
export class ProjectConfigError extends Error {
  readonly code: ProjectConfigErrorCode;

  constructor(code: ProjectConfigErrorCode, message: string) {
    super(message);
    this.name = 'ProjectConfigError';
    this.code = code;
  }
}

export const ProjectConfigSchema = z
  .object({
    version: z.literal(1).default(1),
    spec: z.array(z.string().min(1)).optional(),
    specFiles: z.array(z.string().min(1)).optional(),
    map_groups: z.record(z.string().min(1), z.array(z.string().min(1))).optional(),
  })
  .strict();

export interface ProjectConfig {
  version: 1;
  spec: string[];
  hasExplicitSpec: boolean;
  mapGroups?: Record<string, string[]>;
  fromFile: boolean;
  configPath: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalKey(filePath: string): string {
  return process.platform === 'win32' ? filePath.toLowerCase() : filePath;
}

/**
 * Validates and normalizes a repository-relative spec file path or glob pattern,
 * rejecting path traversal (`..`), absolute paths, drive prefixes, colons, `.git`, and control characters.
 */
export function validateSpecPattern(rawPattern: string): string {
  if (rawPattern.length === 0) {
    throw new ProjectConfigError('PATH_ESCAPES', 'Spec path pattern must not be empty');
  }
  if (rawPattern.includes('\0') || rawPattern.includes('\r') || rawPattern.includes('\n')) {
    throw new ProjectConfigError(
      'PATH_ESCAPES',
      'Spec path pattern contains illegal control characters',
    );
  }
  if (WINDOWS_DRIVE_REGEX.test(rawPattern) || rawPattern.includes(':')) {
    throw new ProjectConfigError(
      'PATH_ESCAPES',
      `Spec path pattern must not contain drive or colon: ${rawPattern}`,
    );
  }
  if (rawPattern.startsWith('/') || rawPattern.startsWith('\\')) {
    throw new ProjectConfigError(
      'PATH_ESCAPES',
      `Spec path pattern must be relative to project root: ${rawPattern}`,
    );
  }

  let normalized = rawPattern.replace(/\\/g, '/');
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }

  const segments = normalized.split('/');
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment.toLowerCase() === '.git'
    ) {
      throw new ProjectConfigError(
        'PATH_ESCAPES',
        `Spec path pattern escapes or is not canonical: ${rawPattern}`,
      );
    }
  }

  return normalized;
}

function compileGlobRegex(pattern: string): RegExp {
  let regexStr = '^';
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }

    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }

    if (ch !== undefined) {
      regexStr += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    i += 1;
  }

  regexStr += '$';
  return new RegExp(regexStr);
}

/**
 * Loads and Zod-validates `.harness-studio/project.yaml` when present, or returns
 * default discovery configuration when the file does not exist.
 */
export async function loadProjectConfig(projectRoot: string): Promise<ProjectConfig> {
  const canonicalRoot = await canonicalizeRepoPath(projectRoot);
  const candidateConfigPath = resolve(canonicalRoot, PROJECT_CONFIG_REL_PATH);

  if (!isPathInsideRoot(canonicalRoot, candidateConfigPath)) {
    throw new ProjectConfigError(
      'PATH_ESCAPES',
      `Project config path escapes root: ${candidateConfigPath}`,
    );
  }

  let realConfigPath: string;
  try {
    await lstat(candidateConfigPath);
    realConfigPath = await realpath(candidateConfigPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        version: 1,
        spec: [...DEFAULT_SPEC_PATTERNS],
        hasExplicitSpec: false,
        fromFile: false,
        configPath: null,
      };
    }
    throw new ProjectConfigError(
      'INVALID_CONFIG',
      `Failed to read ${PROJECT_CONFIG_REL_PATH}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isPathInsideRoot(canonicalRoot, realConfigPath)) {
    throw new ProjectConfigError(
      'PATH_ESCAPES',
      `Project config symlink escapes project root: ${PROJECT_CONFIG_REL_PATH}`,
    );
  }

  const rawText = await readFile(realConfigPath, 'utf8');
  let parsedYaml: unknown;
  try {
    parsedYaml = yaml.parse(rawText);
  } catch (err) {
    throw new ProjectConfigError(
      'INVALID_CONFIG',
      `Malformed YAML in ${PROJECT_CONFIG_REL_PATH}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const normalizedInput = parsedYaml === null || parsedYaml === undefined ? {} : parsedYaml;
  if (!isPlainObject(normalizedInput)) {
    throw new ProjectConfigError(
      'INVALID_CONFIG',
      `${PROJECT_CONFIG_REL_PATH} must contain a YAML mapping object`,
    );
  }

  const validated = ProjectConfigSchema.safeParse(normalizedInput);
  if (!validated.success) {
    throw new ProjectConfigError(
      'INVALID_CONFIG',
      `Invalid ${PROJECT_CONFIG_REL_PATH}: ${validated.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }

  const configuredSpec = validated.data.spec ?? validated.data.specFiles;
  const hasExplicitSpec = configuredSpec !== undefined;
  const validatedSpec = hasExplicitSpec
    ? configuredSpec.map((pattern) => validateSpecPattern(pattern))
    : [...DEFAULT_SPEC_PATTERNS];

  return {
    version: validated.data.version,
    spec: validatedSpec,
    hasExplicitSpec,
    ...(validated.data.map_groups !== undefined ? { mapGroups: validated.data.map_groups } : {}),
    fromFile: true,
    configPath: realConfigPath,
  };
}

async function walkProjectFiles(
  canonicalRoot: string,
  currentDir: string,
  collected: Array<{ relPath: string; realPath: string }>,
): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (IGNORED_WALK_DIRS.has(entry.name)) {
      continue;
    }

    const fullPath = resolve(currentDir, entry.name);
    if (!isPathInsideRoot(canonicalRoot, fullPath)) {
      continue;
    }

    const relForward = relative(canonicalRoot, fullPath).replace(/\\/g, '/');
    if (relForward === '.harness-studio/out') {
      continue;
    }

    let realTarget: string;
    try {
      realTarget = await realpath(fullPath);
    } catch {
      continue;
    }
    if (!isPathInsideRoot(canonicalRoot, realTarget)) {
      continue;
    }

    if (entry.isDirectory()) {
      await walkProjectFiles(canonicalRoot, fullPath, collected);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      try {
        const info = await lstat(realTarget);
        if (info.isFile()) {
          collected.push({ relPath: relForward, realPath: realTarget });
        }
      } catch {
        // Skip unreadable entries
      }
    }
  }
}

/**
 * Resolves configured (or default-discovered) spec Markdown files inside `projectRoot`,
 * returning deduplicated, deterministically sorted repo-relative forward-slash paths.
 */
export async function resolveSpecFiles(
  projectRoot: string,
  providedConfig?: ProjectConfig,
): Promise<string[]> {
  const config = providedConfig ?? (await loadProjectConfig(projectRoot));
  const patterns = config.hasExplicitSpec ? config.spec : [...DEFAULT_SPEC_PATTERNS];
  const validatedPatterns = patterns.map((pattern) => validateSpecPattern(pattern));

  if (validatedPatterns.length === 0) {
    return [];
  }

  const canonicalRoot = await canonicalizeRepoPath(projectRoot);
  const seenRealPaths = new Set<string>();
  const resolvedRelPaths: string[] = [];
  let walkedFiles: Array<{ relPath: string; realPath: string }> | null = null;

  const addFile = (relPath: string, realPath: string): void => {
    const key = canonicalKey(realPath);
    if (!seenRealPaths.has(key)) {
      seenRealPaths.add(key);
      resolvedRelPaths.push(relPath);
    }
  };

  for (const pattern of validatedPatterns) {
    if (!GLOB_META_REGEX.test(pattern)) {
      const targetPath = resolve(canonicalRoot, pattern);
      if (!isPathInsideRoot(canonicalRoot, targetPath)) {
        throw new ProjectConfigError('PATH_ESCAPES', `Spec file escapes project root: ${pattern}`);
      }

      let realTarget: string;
      try {
        await lstat(targetPath);
        realTarget = await realpath(targetPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          continue;
        }
        throw err;
      }

      if (!isPathInsideRoot(canonicalRoot, realTarget)) {
        throw new ProjectConfigError(
          'PATH_ESCAPES',
          `Spec file symlink escapes project root: ${pattern}`,
        );
      }

      const info = await lstat(realTarget);
      if (info.isFile()) {
        addFile(pattern, realTarget);
      }
      continue;
    }

    if (walkedFiles === null) {
      walkedFiles = [];
      await walkProjectFiles(canonicalRoot, canonicalRoot, walkedFiles);
    }

    const matcher = compileGlobRegex(pattern);
    for (const file of walkedFiles) {
      if (matcher.test(file.relPath)) {
        addFile(file.relPath, file.realPath);
      }
    }
  }

  resolvedRelPaths.sort(compareCodePoints);
  return resolvedRelPaths;
}
