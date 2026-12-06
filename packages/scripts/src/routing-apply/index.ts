import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { type RoutingPolicy, RoutingPolicySchema } from '@hs/protocol';
import yaml from 'yaml';
import { canonicalizePath, isPathInsideRepo } from '../verify-bundle/config.js';
import {
  MAX_ACTIVE_ROUTING_CHARS,
  renderActiveRoutingMd,
  serializeRoutingYaml,
} from './render-active.js';

export {
  isSplitRouteTarget,
  MAX_ACTIVE_ROUTING_CHARS,
  renderActiveRoutingMd,
  serializeRoutingYaml,
} from './render-active.js';

export const HARNESS_STUDIO_DIR_NAME = '.harness-studio';
export const ROUTING_YAML_FILENAME = 'routing.yaml';
export const ACTIVE_ROUTING_MD_FILENAME = 'active-routing.md';

export type RoutingApplyErrorCode =
  | 'INVALID_ROUTING_POLICY'
  | 'COVERAGE_BLOCKED'
  | 'PATH_ESCAPES'
  | 'WRITE_FAILED';

/** Typed domain error thrown when routing policy parsing, validation, or atomic write fails. */
export class RoutingApplyError extends Error {
  readonly code: RoutingApplyErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    code: RoutingApplyErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'RoutingApplyError';
    this.code = code;
    this.details = details;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatZodIssues(
  issues: ReadonlyArray<{ readonly path: readonly PropertyKey[]; readonly message: string }>,
): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.map(String).join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}

/**
 * Validates a decoded JS object against `RoutingPolicySchema`.
 * Throws `RoutingApplyError('INVALID_ROUTING_POLICY', ...)` on failure.
 */
export function validateRoutingPolicy(input: unknown): RoutingPolicy {
  if (!isPlainObject(input)) {
    throw new RoutingApplyError(
      'INVALID_ROUTING_POLICY',
      'Routing policy must be a YAML/JSON mapping object',
    );
  }
  const parsed = RoutingPolicySchema.safeParse(input);
  if (!parsed.success) {
    throw new RoutingApplyError(
      'INVALID_ROUTING_POLICY',
      `Invalid routing policy: ${formatZodIssues(parsed.error.issues)}`,
      { issues: parsed.error.issues },
    );
  }
  return parsed.data;
}

/**
 * Parses YAML text and strictly validates it against `RoutingPolicySchema`.
 * Throws `RoutingApplyError('INVALID_ROUTING_POLICY', ...)` before any disk I/O.
 */
export function parseRoutingYaml(yamlText: string): RoutingPolicy {
  let decoded: unknown;
  try {
    decoded = yaml.parse(yamlText);
  } catch (err) {
    throw new RoutingApplyError(
      'INVALID_ROUTING_POLICY',
      `Malformed routing YAML: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return validateRoutingPolicy(decoded);
}

export interface ApplyRoutingFilesOptions {
  projectRoot: string;
  policy: RoutingPolicy | string | unknown;
  version: number;
  /** Optional billing/coverage validation hook executed BEFORE any disk writes. */
  validateCoverage?: (policy: RoutingPolicy) => void | Promise<void>;
  /** Optional fault-injection hook invoked after temp files are fsynced and before rename. */
  beforeRename?: (targetRelPath: string, tmpPath: string) => void | Promise<void>;
}

export interface ApplyRoutingFilesResult {
  policyVersion: number;
  policy: RoutingPolicy;
  routingYaml: string;
  yamlSha256: string;
  activeRoutingMd: string;
  routingYamlPath: string;
  activeRoutingMdPath: string;
}

async function assertNotSymlinkEscape(canonicalRoot: string, targetPath: string, label: string) {
  try {
    const stat = await lstat(targetPath);
    if (stat.isSymbolicLink()) {
      throw new RoutingApplyError(
        'PATH_ESCAPES',
        `${label} must not be a symbolic link: ${targetPath}`,
      );
    }
    const resolvedReal = await realpath(targetPath);
    if (!isPathInsideRepo(canonicalRoot, resolvedReal, false)) {
      throw new RoutingApplyError(
        'PATH_ESCAPES',
        `${label} resolves outside project root: ${targetPath}`,
      );
    }
    return stat;
  } catch (err) {
    if (err instanceof RoutingApplyError) {
      throw err;
    }
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return null;
    }
    throw new RoutingApplyError(
      'WRITE_FAILED',
      `Failed to inspect ${label}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function stageTempFile(
  dir: string,
  targetName: string,
  content: string | Buffer,
): Promise<string> {
  const nonce = randomBytes(8).toString('hex');
  const tmpName = `.${targetName}.${process.pid}.${nonce}.tmp`;
  const tmpPath = join(dir, tmpName);
  const handle = await open(tmpPath, 'wx');
  let closed = false;
  try {
    if (typeof content === 'string') {
      await handle.writeFile(content, 'utf8');
    } else {
      await handle.writeFile(content);
    }
    await handle.sync();
    await handle.close();
    closed = true;
  } catch (err) {
    if (!closed) {
      await handle.close().catch(() => {});
    }
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
  return tmpPath;
}

/**
 * Validates a `RoutingPolicy`, renders canonical `.harness-studio/routing.yaml` and
 * `.harness-studio/active-routing.md` (`<= 1200` chars), and writes both atomically
 * via fsynced temp files + rename with guaranteed `.tmp` cleanup in `finally`.
 */
export async function applyRoutingFiles(
  options: ApplyRoutingFilesOptions,
): Promise<ApplyRoutingFilesResult> {
  if (!Number.isInteger(options.version) || options.version < 1) {
    throw new RoutingApplyError(
      'INVALID_ROUTING_POLICY',
      `Routing policy version must be a positive integer, got ${String(options.version)}`,
    );
  }

  // 1. Validate schema BEFORE touching disk.
  const validatedPolicy =
    typeof options.policy === 'string'
      ? parseRoutingYaml(options.policy)
      : validateRoutingPolicy(options.policy);

  // 2. Execute coverage hook BEFORE touching disk.
  if (options.validateCoverage) {
    await options.validateCoverage(validatedPolicy);
  }

  // 3. Deterministically render outputs in memory.
  const activeRoutingMd = renderActiveRoutingMd(validatedPolicy, options.version);
  if (activeRoutingMd.length > MAX_ACTIVE_ROUTING_CHARS) {
    throw new RoutingApplyError(
      'WRITE_FAILED',
      `active-routing.md exceeded hard ${MAX_ACTIVE_ROUTING_CHARS}-character cap`,
    );
  }
  const routingYaml = serializeRoutingYaml(validatedPolicy);
  const yamlSha256 = createHash('sha256').update(routingYaml, 'utf8').digest('hex');

  // 4. Canonicalize root & verify `.harness-studio/` cannot escape projectRoot via symlinks.
  const canonicalRoot = await canonicalizePath(options.projectRoot);
  const hsDir = resolve(canonicalRoot, HARNESS_STUDIO_DIR_NAME);
  if (!isPathInsideRepo(canonicalRoot, hsDir, false)) {
    throw new RoutingApplyError(
      'PATH_ESCAPES',
      `${HARNESS_STUDIO_DIR_NAME} escapes project root: ${hsDir}`,
    );
  }

  const hsDirStat = await assertNotSymlinkEscape(canonicalRoot, hsDir, HARNESS_STUDIO_DIR_NAME);
  if (hsDirStat !== null && !hsDirStat.isDirectory()) {
    throw new RoutingApplyError(
      'PATH_ESCAPES',
      `${HARNESS_STUDIO_DIR_NAME} exists and is not a directory`,
    );
  }

  const routingYamlPath = join(hsDir, ROUTING_YAML_FILENAME);
  const activeRoutingMdPath = join(hsDir, ACTIVE_ROUTING_MD_FILENAME);

  let priorYamlBytes: Buffer | null = null;
  if (hsDirStat !== null) {
    const yamlStat = await assertNotSymlinkEscape(
      canonicalRoot,
      routingYamlPath,
      `${HARNESS_STUDIO_DIR_NAME}/${ROUTING_YAML_FILENAME}`,
    );
    if (yamlStat !== null) {
      if (!yamlStat.isFile()) {
        throw new RoutingApplyError(
          'PATH_ESCAPES',
          `${ROUTING_YAML_FILENAME} is not a regular file`,
        );
      }
      priorYamlBytes = await readFile(routingYamlPath);
    }
    const mdStat = await assertNotSymlinkEscape(
      canonicalRoot,
      activeRoutingMdPath,
      `${HARNESS_STUDIO_DIR_NAME}/${ACTIVE_ROUTING_MD_FILENAME}`,
    );
    if (mdStat !== null && !mdStat.isFile()) {
      throw new RoutingApplyError(
        'PATH_ESCAPES',
        `${ACTIVE_ROUTING_MD_FILENAME} is not a regular file`,
      );
    }
  } else {
    await mkdir(hsDir, { recursive: true });
    const realHsDir = await realpath(hsDir);
    if (!isPathInsideRepo(canonicalRoot, realHsDir, false)) {
      throw new RoutingApplyError(
        'PATH_ESCAPES',
        `${HARNESS_STUDIO_DIR_NAME} resolved outside project root after creation`,
      );
    }
  }

  // 5. Stage both temp files with fsync, then rename atomically.
  // If the second rename fails after routing.yaml succeeded, roll back routing.yaml best-effort
  // and always clean up all un-renamed .tmp files in finally.
  const pendingTemps = new Set<string>();
  let yamlRenamed = false;
  try {
    const yamlTmpPath = await stageTempFile(hsDir, ROUTING_YAML_FILENAME, routingYaml);
    pendingTemps.add(yamlTmpPath);

    const mdTmpPath = await stageTempFile(hsDir, ACTIVE_ROUTING_MD_FILENAME, activeRoutingMd);
    pendingTemps.add(mdTmpPath);

    if (options.beforeRename) {
      await options.beforeRename(
        `${HARNESS_STUDIO_DIR_NAME}/${ROUTING_YAML_FILENAME}`,
        yamlTmpPath,
      );
    }
    await rename(yamlTmpPath, routingYamlPath);
    pendingTemps.delete(yamlTmpPath);
    yamlRenamed = true;

    if (options.beforeRename) {
      await options.beforeRename(
        `${HARNESS_STUDIO_DIR_NAME}/${ACTIVE_ROUTING_MD_FILENAME}`,
        mdTmpPath,
      );
    }
    await rename(mdTmpPath, activeRoutingMdPath);
    pendingTemps.delete(mdTmpPath);
  } catch (err) {
    if (yamlRenamed) {
      if (priorYamlBytes !== null) {
        try {
          const rollbackTmp = await stageTempFile(hsDir, ROUTING_YAML_FILENAME, priorYamlBytes);
          pendingTemps.add(rollbackTmp);
          await rename(rollbackTmp, routingYamlPath);
          pendingTemps.delete(rollbackTmp);
        } catch {
          // Best-effort rollback; preserve original error.
        }
      } else {
        await rm(routingYamlPath, { force: true }).catch(() => {});
      }
    }
    throw err;
  } finally {
    for (const leftoverTmp of pendingTemps) {
      await rm(leftoverTmp, { force: true }).catch(() => {});
    }
  }

  return {
    policyVersion: options.version,
    policy: validatedPolicy,
    routingYaml,
    yamlSha256,
    activeRoutingMd,
    routingYamlPath,
    activeRoutingMdPath,
  };
}
