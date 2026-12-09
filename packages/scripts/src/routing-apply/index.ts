import { createHash, randomBytes } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  type RoutingPolicy,
  RoutingPolicySchema,
  type RoutingPolicyV2,
  RoutingPolicyV2Schema,
} from '@hs/protocol';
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
export const ROUTING_V1_BACKUP_FILENAME = 'routing.v1.bak.yaml';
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
  return validateRoutingPolicy(decodeRoutingYaml(yamlText));
}

function decodeRoutingYaml(yamlText: string): unknown {
  try {
    return yaml.parse(yamlText);
  } catch (err) {
    throw new RoutingApplyError(
      'INVALID_ROUTING_POLICY',
      `Malformed routing YAML: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function parseStoredRoutingYaml(yamlText: string): RoutingPolicy | RoutingPolicyV2 {
  const decoded = decodeRoutingYaml(yamlText);
  if (!isPlainObject(decoded) || decoded.version !== 2) return validateRoutingPolicy(decoded);
  return RoutingPolicyV2Schema.parse(decoded);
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

export interface ApplyRoutingFilesResult<Policy = RoutingPolicy> {
  policyVersion: number;
  policy: Policy;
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
  mode?: number,
): Promise<string> {
  const nonce = randomBytes(8).toString('hex');
  const tmpName = `.${targetName}.${process.pid}.${nonce}.tmp`;
  const tmpPath = join(dir, tmpName);
  const handle = await open(tmpPath, 'wx', mode);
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
  const policy =
    typeof options.policy === 'string'
      ? parseRoutingYaml(options.policy)
      : validateRoutingPolicy(options.policy);
  await options.validateCoverage?.(policy);
  return writeRoutingFiles(options, policy, renderActiveRoutingMd(policy, options.version));
}

export async function applyRoutingFilesV2(
  options: Pick<ApplyRoutingFilesOptions, 'projectRoot' | 'version' | 'beforeRename'> & {
    policy: RoutingPolicyV2;
    expectedYaml: string | null;
    commit?: (files: ApplyRoutingFilesResult<RoutingPolicyV2>) => void;
  },
): Promise<ApplyRoutingFilesResult<RoutingPolicyV2>> {
  const policy = RoutingPolicyV2Schema.parse(options.policy);
  const markdown = [
    `# Active Routing Policy (v${options.version})`,
    '',
    'The role matrix, alternatives, allowed models and budgets are in `.harness-studio/routing.yaml` (schema v2).',
    'A separate review session, human approval, and an isolated worktree with one writer are mandatory.',
    '',
  ].join('\n');
  return writeRoutingFiles(options, policy, markdown, options.expectedYaml, options.commit);
}

async function writeRoutingFiles<Policy extends RoutingPolicy | RoutingPolicyV2>(
  options: Pick<ApplyRoutingFilesOptions, 'projectRoot' | 'version' | 'beforeRename'>,
  policy: Policy,
  activeRoutingMd: string,
  expectedYaml?: string | null,
  commit?: (files: ApplyRoutingFilesResult<Policy>) => void,
): Promise<ApplyRoutingFilesResult<Policy>> {
  if (!Number.isInteger(options.version) || options.version < 1) {
    throw new RoutingApplyError(
      'INVALID_ROUTING_POLICY',
      `Routing policy version must be a positive integer, got ${String(options.version)}`,
    );
  }

  if (activeRoutingMd.length > MAX_ACTIVE_ROUTING_CHARS) {
    throw new RoutingApplyError(
      'WRITE_FAILED',
      `active-routing.md exceeded hard ${MAX_ACTIVE_ROUTING_CHARS}-character cap`,
    );
  }
  const routingYaml = serializeRoutingYaml(policy);
  const yamlSha256 = createHash('sha256').update(routingYaml, 'utf8').digest('hex');

  // 4. Canonicalize root & verify `.harness-studio/` cannot escape projectRoot via symlinks.
  const canonicalRoot =
    policy.version === 2
      ? await realpath(options.projectRoot)
      : await canonicalizePath(options.projectRoot);
  const hsDir = resolve(canonicalRoot, HARNESS_STUDIO_DIR_NAME);
  if (!isPathInsideRepo(canonicalRoot, hsDir, false)) {
    throw new RoutingApplyError(
      'PATH_ESCAPES',
      `${HARNESS_STUDIO_DIR_NAME} escapes project root: ${hsDir}`,
    );
  }

  let hsDirStat = await assertNotSymlinkEscape(canonicalRoot, hsDir, HARNESS_STUDIO_DIR_NAME);
  if (hsDirStat !== null && !hsDirStat.isDirectory()) {
    throw new RoutingApplyError(
      'PATH_ESCAPES',
      `${HARNESS_STUDIO_DIR_NAME} exists and is not a directory`,
    );
  }

  const routingYamlPath = join(hsDir, ROUTING_YAML_FILENAME);
  const activeRoutingMdPath = join(hsDir, ACTIVE_ROUTING_MD_FILENAME);

  let priorYamlBytes: Buffer | null = null;
  let priorMdBytes: Buffer | null = null;
  let yamlMode: number | undefined;
  let mdMode: number | undefined;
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
      yamlMode = yamlStat.mode & 0o777;
      if (
        policy.version === 1 &&
        parseStoredRoutingYaml(priorYamlBytes.toString('utf8')).version === 2
      ) {
        throw new RoutingApplyError('WRITE_FAILED', 'The project already uses routing schema v2');
      }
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
    if (mdStat && policy.version === 2) {
      priorMdBytes = await readFile(activeRoutingMdPath);
      mdMode = mdStat.mode & 0o777;
    }
  } else {
    await mkdir(hsDir, { recursive: policy.version === 1 });
    const realHsDir = await realpath(hsDir);
    if (!isPathInsideRepo(canonicalRoot, realHsDir, false)) {
      throw new RoutingApplyError(
        'PATH_ESCAPES',
        `${HARNESS_STUDIO_DIR_NAME} resolved outside project root after creation`,
      );
    }
    hsDirStat = await assertNotSymlinkEscape(canonicalRoot, hsDir, HARNESS_STUDIO_DIR_NAME);
  }

  const files = {
    policyVersion: options.version,
    policy,
    routingYaml,
    yamlSha256,
    activeRoutingMd,
    routingYamlPath,
    activeRoutingMdPath,
  };
  const verifyDirectory = async () => {
    const checked = await assertNotSymlinkEscape(canonicalRoot, hsDir, HARNESS_STUDIO_DIR_NAME);
    if (
      !checked?.isDirectory() ||
      checked.dev !== hsDirStat?.dev ||
      checked.ino !== hsDirStat.ino
    ) {
      throw new RoutingApplyError('PATH_ESCAPES', 'Routing directory identity changed');
    }
  };

  // 5. Stage both temp files with fsync, then rename atomically.
  // If the second rename fails after routing.yaml succeeded, roll back routing.yaml best-effort
  // and always clean up all un-renamed .tmp files in finally.
  const pendingTemps = new Set<string>();
  let yamlRenamed = false;
  let mdRenamed = false;
  try {
    const expected = typeof expectedYaml === 'string' ? Buffer.from(expectedYaml) : expectedYaml;
    if (
      expected !== undefined &&
      (expected === null ? priorYamlBytes !== null : !priorYamlBytes?.equals(expected))
    ) {
      throw new RoutingApplyError(
        'WRITE_FAILED',
        'routing.yaml changed on disk since the policy was loaded',
      );
    }
    if (policy.version === 2) {
      await verifyDirectory();
      const original = priorYamlBytes;
      if (original !== null && parseStoredRoutingYaml(original.toString('utf8')).version === 1) {
        const backupPath = join(hsDir, ROUTING_V1_BACKUP_FILENAME);
        const state = await assertNotSymlinkEscape(
          canonicalRoot,
          backupPath,
          ROUTING_V1_BACKUP_FILENAME,
        );
        if (state === null) {
          const tmp = await stageTempFile(hsDir, ROUTING_V1_BACKUP_FILENAME, original, 0o600);
          pendingTemps.add(tmp);
          await link(tmp, backupPath);
        } else if (!state.isFile() || !(await readFile(backupPath)).equals(original)) {
          throw new RoutingApplyError(
            'WRITE_FAILED',
            'The routing v1 backup already exists with different content',
          );
        }
      }
    }
    const yamlTmpPath = await stageTempFile(hsDir, ROUTING_YAML_FILENAME, routingYaml, yamlMode);
    pendingTemps.add(yamlTmpPath);

    const mdTmpPath = await stageTempFile(
      hsDir,
      ACTIVE_ROUTING_MD_FILENAME,
      activeRoutingMd,
      mdMode,
    );
    pendingTemps.add(mdTmpPath);

    if (options.beforeRename) {
      await options.beforeRename(
        `${HARNESS_STUDIO_DIR_NAME}/${ROUTING_YAML_FILENAME}`,
        yamlTmpPath,
      );
    }
    if (expected !== undefined) {
      await verifyDirectory();
      const current = await assertNotSymlinkEscape(
        canonicalRoot,
        routingYamlPath,
        ROUTING_YAML_FILENAME,
      );
      const unchanged =
        expected === null
          ? current === null
          : current?.isFile() && (await readFile(routingYamlPath)).equals(expected);
      if (!unchanged)
        throw new RoutingApplyError('WRITE_FAILED', 'routing.yaml changed before commit');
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
    if (policy.version === 2) {
      await verifyDirectory();
      const current = await assertNotSymlinkEscape(
        canonicalRoot,
        activeRoutingMdPath,
        ACTIVE_ROUTING_MD_FILENAME,
      );
      const unchanged =
        priorMdBytes === null
          ? current === null
          : current?.isFile() && (await readFile(activeRoutingMdPath)).equals(priorMdBytes);
      if (!unchanged)
        throw new RoutingApplyError('WRITE_FAILED', 'active-routing.md changed before commit');
    }
    await rename(mdTmpPath, activeRoutingMdPath);
    pendingTemps.delete(mdTmpPath);
    mdRenamed = true;
    commit?.(files);
  } catch (err) {
    if (policy.version === 2) {
      const restore = async (
        path: string,
        name: string,
        written: string,
        original: Buffer | null,
        mode: number | undefined,
      ) => {
        await verifyDirectory();
        const stat = await assertNotSymlinkEscape(canonicalRoot, path, name);
        if (!stat?.isFile() || !(await readFile(path)).equals(Buffer.from(written))) return;
        if (original === null) {
          await rm(path);
          return;
        }
        const tmp = await stageTempFile(hsDir, name, original, mode);
        pendingTemps.add(tmp);
        await rename(tmp, path);
        pendingTemps.delete(tmp);
      };
      if (mdRenamed)
        await restore(
          activeRoutingMdPath,
          ACTIVE_ROUTING_MD_FILENAME,
          activeRoutingMd,
          priorMdBytes,
          mdMode,
        ).catch(() => undefined);
      if (yamlRenamed)
        await restore(
          routingYamlPath,
          ROUTING_YAML_FILENAME,
          routingYaml,
          priorYamlBytes,
          yamlMode,
        ).catch(() => undefined);
    } else if (yamlRenamed) {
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

  return files;
}
