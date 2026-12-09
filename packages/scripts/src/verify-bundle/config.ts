import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import yaml from 'yaml';
import { z } from 'zod';

export const VERIFY_CONFIG_REL_PATH = '.harness-studio/verify.yaml';
export const DEFAULT_STEP_TIMEOUT_S = 300;

const WINDOWS_DRIVE_REGEX = /^[A-Za-z]:/;

export type VerifyConfigErrorCode =
  | 'VERIFY_CONFIG_MISSING'
  | 'INVALID_VERIFY_CONFIG'
  | 'VERIFY_CONFIG_CHANGED'
  | 'PATH_ESCAPES';

/** Domain error thrown when `.harness-studio/verify.yaml` is missing, malformed, or escapes repo root. */
export class VerifyConfigError extends Error {
  readonly code: VerifyConfigErrorCode;

  constructor(code: VerifyConfigErrorCode, message: string) {
    super(message);
    this.name = 'VerifyConfigError';
    this.code = code;
  }
}

export interface VerifyStepConfig {
  id: string;
  cmd: string;
  args: string[];
  cwd?: string;
  timeoutS: number;
  junit?: string;
  env?: Record<string, string>;
}

export interface VerifyAcceptanceMapping {
  step: string;
  test: string;
}

export interface VerifyConfig {
  version: 1;
  failFast: boolean;
  steps: VerifyStepConfig[];
  acceptance?: Record<string, VerifyAcceptanceMapping>;
  configPath: string;
}

export function verifyConfigDigest(config: VerifyConfig): string {
  return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

const VerifyStepRawSchema = z
  .object({
    id: z.string().trim().min(1, 'Step id must not be empty'),
    run: z.array(z.string()).min(1, 'Step run array must not be empty').optional(),
    cmd: z.string().trim().min(1, 'Step cmd must not be empty').optional(),
    command: z.string().trim().min(1, 'Step command must not be empty').optional(),
    args: z.array(z.string()).optional(),
    cwd: z.string().min(1).optional(),
    timeout_s: z.number().finite().positive().default(DEFAULT_STEP_TIMEOUT_S),
    junit: z.string().min(1).optional(),
    env: z.record(z.string().min(1), z.string()).optional(),
  })
  .strict()
  .superRefine((step, ctx) => {
    const sources = [
      step.run !== undefined ? 'run' : null,
      step.cmd !== undefined ? 'cmd' : null,
      step.command !== undefined ? 'command' : null,
    ].filter((v): v is string => v !== null);

    if (sources.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: `Step "${step.id}" must define one of "run", "cmd", or "command"`,
      });
      return;
    }

    if (sources.length > 1) {
      ctx.addIssue({
        code: 'custom',
        message: `Step "${step.id}" must not combine multiple command fields (${sources.join(', ')})`,
      });
      return;
    }

    if (step.run !== undefined) {
      if (step.args !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: `Step "${step.id}" cannot specify "args" together with "run"`,
        });
      }
      const first = step.run[0];
      if (first === undefined || first.trim().length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: `Step "${step.id}" run[0] executable must not be empty`,
        });
      } else if (first.includes('\0') || first.includes('\r') || first.includes('\n')) {
        ctx.addIssue({
          code: 'custom',
          message: `Step "${step.id}" executable contains illegal control characters`,
        });
      }
    }

    const explicitCmd = step.cmd ?? step.command;
    if (
      explicitCmd !== undefined &&
      (explicitCmd.includes('\0') || explicitCmd.includes('\r') || explicitCmd.includes('\n'))
    ) {
      ctx.addIssue({
        code: 'custom',
        message: `Step "${step.id}" command contains illegal control characters`,
      });
    }
  });

const VerifyAcceptanceSchema = z
  .object({
    step: z.string().trim().min(1),
    test: z.string().trim().min(1),
  })
  .strict();

export const VerifyConfigRawSchema = z
  .object({
    version: z.literal(1).default(1),
    fail_fast: z.boolean().default(false),
    steps: z.array(VerifyStepRawSchema).min(1, 'verify.yaml must define at least one step'),
    acceptance: z.record(z.string().min(1), VerifyAcceptanceSchema).optional(),
  })
  .strict();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns true when `candidatePath` is strictly inside `rootDir` (or equal when `allowEqual` is true). */
export function isPathInsideRepo(
  rootDir: string,
  candidatePath: string,
  allowEqual = false,
): boolean {
  const rel = relative(rootDir, candidatePath);
  if (rel.length === 0) {
    return allowEqual;
  }
  if (rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../')) {
    return false;
  }
  return !isAbsolute(rel);
}

/** Canonicalizes a filesystem path via `realpath`, falling back to `resolve` if not yet created. */
export async function canonicalizePath(targetPath: string): Promise<string> {
  const resolved = resolve(targetPath);
  try {
    return await realpath(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Validates and normalizes a repository-relative path in `verify.yaml` (`cwd` or `junit`),
 * rejecting traversal (`..`), absolute paths, drive prefixes, colons, `.git`, and control characters.
 */
export function validateVerifyRelativePath(
  rawPath: string,
  label: string,
  allowDot: boolean,
): string {
  if (rawPath.length === 0) {
    throw new VerifyConfigError('PATH_ESCAPES', `${label} must not be empty`);
  }
  if (rawPath.includes('\0') || rawPath.includes('\r') || rawPath.includes('\n')) {
    throw new VerifyConfigError('PATH_ESCAPES', `${label} contains illegal control characters`);
  }
  if (WINDOWS_DRIVE_REGEX.test(rawPath) || rawPath.includes(':')) {
    throw new VerifyConfigError(
      'PATH_ESCAPES',
      `${label} must not contain drive or colon: ${rawPath}`,
    );
  }
  if (rawPath.startsWith('/') || rawPath.startsWith('\\')) {
    throw new VerifyConfigError(
      'PATH_ESCAPES',
      `${label} must be relative to repository root: ${rawPath}`,
    );
  }

  let normalized = rawPath.replace(/\\/g, '/');
  if (normalized === '.' || normalized === './') {
    if (allowDot) {
      return '.';
    }
    throw new VerifyConfigError('PATH_ESCAPES', `${label} must point to a file inside repository`);
  }

  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  while (normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  const segments = normalized.split('/');
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment.toLowerCase() === '.git'
    ) {
      throw new VerifyConfigError(
        'PATH_ESCAPES',
        `${label} escapes repository root or is not canonical: ${rawPath}`,
      );
    }
  }

  return normalized;
}

/**
 * Loads and Zod-validates `.harness-studio/verify.yaml` inside `repoRoot`.
 * Throws `VerifyConfigError('VERIFY_CONFIG_MISSING', ...)` if the file is absent.
 */
export async function loadVerifyConfig(repoRoot: string): Promise<VerifyConfig> {
  const canonicalRoot = await canonicalizePath(repoRoot);
  const candidateConfigPath = resolve(canonicalRoot, VERIFY_CONFIG_REL_PATH);

  if (!isPathInsideRepo(canonicalRoot, candidateConfigPath, false)) {
    throw new VerifyConfigError(
      'PATH_ESCAPES',
      `Verify config path escapes repository root: ${candidateConfigPath}`,
    );
  }

  let realConfigPath: string;
  try {
    await lstat(candidateConfigPath);
    realConfigPath = await realpath(candidateConfigPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new VerifyConfigError(
        'VERIFY_CONFIG_MISSING',
        `Missing verification config: ${VERIFY_CONFIG_REL_PATH}`,
      );
    }
    throw new VerifyConfigError(
      'INVALID_VERIFY_CONFIG',
      `Failed to read ${VERIFY_CONFIG_REL_PATH}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isPathInsideRepo(canonicalRoot, realConfigPath, false)) {
    throw new VerifyConfigError(
      'PATH_ESCAPES',
      `Verify config symlink escapes repository root: ${VERIFY_CONFIG_REL_PATH}`,
    );
  }

  const statInfo = await lstat(realConfigPath);
  if (!statInfo.isFile()) {
    throw new VerifyConfigError(
      'INVALID_VERIFY_CONFIG',
      `${VERIFY_CONFIG_REL_PATH} must be a regular file`,
    );
  }

  const rawText = await readFile(realConfigPath, 'utf8');
  let parsedYaml: unknown;
  try {
    parsedYaml = yaml.parse(rawText);
  } catch (err) {
    throw new VerifyConfigError(
      'INVALID_VERIFY_CONFIG',
      `Malformed YAML in ${VERIFY_CONFIG_REL_PATH}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isPlainObject(parsedYaml)) {
    throw new VerifyConfigError(
      'INVALID_VERIFY_CONFIG',
      `${VERIFY_CONFIG_REL_PATH} must contain a YAML mapping object`,
    );
  }

  const validated = VerifyConfigRawSchema.safeParse(parsedYaml);
  if (!validated.success) {
    const details = validated.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `${path}${issue.message}`;
      })
      .join('; ');
    throw new VerifyConfigError(
      'INVALID_VERIFY_CONFIG',
      `Invalid ${VERIFY_CONFIG_REL_PATH}: ${details}`,
    );
  }

  const seenStepIds = new Set<string>();
  const steps: VerifyStepConfig[] = [];

  for (const rawStep of validated.data.steps) {
    if (seenStepIds.has(rawStep.id)) {
      throw new VerifyConfigError(
        'INVALID_VERIFY_CONFIG',
        `Duplicate step id in ${VERIFY_CONFIG_REL_PATH}: ${rawStep.id}`,
      );
    }
    seenStepIds.add(rawStep.id);

    const cmd =
      rawStep.run !== undefined ? (rawStep.run[0] ?? '') : (rawStep.cmd ?? rawStep.command ?? '');
    const args = rawStep.run !== undefined ? rawStep.run.slice(1) : [...(rawStep.args ?? [])];

    let normalizedCwd: string | undefined;
    if (rawStep.cwd !== undefined) {
      normalizedCwd = validateVerifyRelativePath(rawStep.cwd, `Step "${rawStep.id}" cwd`, true);
      const candidateCwd = resolve(canonicalRoot, normalizedCwd);
      if (!isPathInsideRepo(canonicalRoot, candidateCwd, true)) {
        throw new VerifyConfigError(
          'PATH_ESCAPES',
          `Step "${rawStep.id}" cwd escapes repository root: ${rawStep.cwd}`,
        );
      }
    }

    let normalizedJunit: string | undefined;
    if (rawStep.junit !== undefined) {
      normalizedJunit = validateVerifyRelativePath(
        rawStep.junit,
        `Step "${rawStep.id}" junit`,
        false,
      );
      const candidateJunit = resolve(canonicalRoot, normalizedJunit);
      if (!isPathInsideRepo(canonicalRoot, candidateJunit, false)) {
        throw new VerifyConfigError(
          'PATH_ESCAPES',
          `Step "${rawStep.id}" junit path escapes repository root: ${rawStep.junit}`,
        );
      }
    }

    steps.push({
      id: rawStep.id,
      cmd,
      args,
      timeoutS: rawStep.timeout_s,
      ...(normalizedCwd !== undefined ? { cwd: normalizedCwd } : {}),
      ...(normalizedJunit !== undefined ? { junit: normalizedJunit } : {}),
      ...(rawStep.env !== undefined ? { env: { ...rawStep.env } } : {}),
    });
  }

  return {
    version: validated.data.version,
    failFast: validated.data.fail_fast,
    steps,
    ...(validated.data.acceptance !== undefined ? { acceptance: validated.data.acceptance } : {}),
    configPath: realConfigPath,
  };
}
