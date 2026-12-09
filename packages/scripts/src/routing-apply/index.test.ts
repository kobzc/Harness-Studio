import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_POLICY_YAML, migrateRoutingPolicy, type RoutingPolicy } from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyRoutingFiles,
  applyRoutingFilesV2,
  MAX_ACTIVE_ROUTING_CHARS,
  parseRoutingYaml,
  RoutingApplyError,
  renderActiveRoutingMd,
} from './index.js';

function listTmpFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).filter((name) => name.endsWith('.tmp'));
}

describe('packages/scripts/routing-apply', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('rejects invalid YAML syntax and invalid policy schema without writing any files or .tmp leftovers', async () => {
    const projectRoot = makeTempDir('hs-routing-invalid-');
    const hsDir = join(projectRoot, '.harness-studio');

    // 1. Malformed YAML syntax
    await expect(
      applyRoutingFiles({
        projectRoot,
        policy: 'version: 1\nclasses:\n  N1: [unclosed',
        version: 1,
      }),
    ).rejects.toThrow(RoutingApplyError);

    expect(existsSync(hsDir)).toBe(false);
    expect(existsSync(join(hsDir, 'routing.yaml'))).toBe(false);
    expect(existsSync(join(hsDir, 'active-routing.md'))).toBe(false);
    expect(listTmpFiles(hsDir)).toEqual([]);

    // 2. Valid YAML syntax, invalid RoutingPolicy schema
    await expect(
      applyRoutingFiles({
        projectRoot,
        policy: 'version: 2\nallowed_providers: [invalid-provider]\n',
        version: 1,
      }),
    ).rejects.toMatchObject({
      name: 'RoutingApplyError',
      code: 'INVALID_ROUTING_POLICY',
    });

    expect(existsSync(hsDir)).toBe(false);
    expect(listTmpFiles(hsDir)).toEqual([]);
  });

  it('renders active-routing.md <= 1200 chars with v1 header and enforces cap even for verbose policies', () => {
    const defaultPolicy = parseRoutingYaml(DEFAULT_POLICY_YAML);
    const md = renderActiveRoutingMd(defaultPolicy, 1);

    expect(md).toContain('v1');
    expect(md.length).toBeLessThanOrEqual(MAX_ACTIVE_ROUTING_CHARS);
    expect(md).toContain('N1');
    expect(md).toContain('N2+');
    expect(md).toContain('EXC');

    // Stress test with excessively long custom model names + N1+ row
    const longModel = 'super-verbose-enterprise-reasoning-model-identifier-v99-extended-edition';
    const verbosePolicy: RoutingPolicy = {
      ...defaultPolicy,
      orchestrator: {
        provider: 'claude',
        model: longModel,
        effort: 'xhigh',
        mode: 'semi_autonomous',
      },
      classes: {
        N1: {
          codex: { model: longModel, effort: 'low' },
          antigravity: { model: longModel, effort: 'low' },
          claude: { model: longModel, effort: 'low' },
        },
        'N1+': {
          codex: { model: longModel, effort: 'medium' },
          antigravity: { model: longModel, effort: 'medium' },
          claude: { model: longModel, effort: 'medium' },
        },
        N2: {
          codex: { model: longModel, effort: 'high' },
          antigravity: { model: longModel, effort: 'high' },
          claude: { model: longModel, effort: 'high' },
        },
        'N2+': {
          codex: {
            localized: { model: longModel, effort: 'xhigh' },
            cross_module: { model: longModel, effort: 'medium' },
          },
          antigravity: { model: longModel, effort: 'high' },
          claude: { model: longModel, effort: 'high' },
        },
        N3: {
          codex: { model: longModel, effort: 'high' },
          antigravity: { model: longModel, effort: 'high' },
          claude: { model: longModel, effort: 'high' },
        },
        'N3+': {
          codex: { model: longModel, effort: 'xhigh', requires_justification: true },
          antigravity: { model: longModel, effort: 'high' },
          claude: { model: longModel, effort: 'high' },
        },
        EXC: {
          codex: { model: longModel, effort: 'high' },
          antigravity: { model: longModel, effort: 'high' },
          claude: { model: longModel, effort: 'xhigh', requires_confirmation: true },
        },
      },
    };

    const cappedMd = renderActiveRoutingMd(verbosePolicy, 42);
    expect(cappedMd).toContain('v42');
    expect(cappedMd.length).toBeLessThanOrEqual(1200);
  });

  it('writes routing.yaml and active-routing.md atomically on accented paths with zero .tmp leftovers', async () => {
    const baseDir = makeTempDir('hs-routing-accent-');
    const projectRoot = join(baseDir, 'Projeto Ação — Roteamento');
    mkdirSync(projectRoot, { recursive: true });

    const policy = parseRoutingYaml(DEFAULT_POLICY_YAML);
    const result = await applyRoutingFiles({
      projectRoot,
      policy,
      version: 1,
    });

    expect(result.policyVersion).toBe(1);
    expect(result.activeRoutingMd).toContain('v1');
    expect(result.activeRoutingMd.length).toBeLessThanOrEqual(1200);

    const hsDir = join(projectRoot, '.harness-studio');
    expect(existsSync(join(hsDir, 'routing.yaml'))).toBe(true);
    expect(existsSync(join(hsDir, 'active-routing.md'))).toBe(true);
    expect(listTmpFiles(hsDir)).toEqual([]);

    const savedYaml = readFileSync(join(hsDir, 'routing.yaml'), 'utf8');
    const reparsed = parseRoutingYaml(savedYaml);
    expect(reparsed).toEqual(policy);

    const savedMd = readFileSync(join(hsDir, 'active-routing.md'), 'utf8');
    expect(savedMd).toBe(result.activeRoutingMd);
  });

  it('cleans up all .tmp files when coverage hook or atomic rename fails', async () => {
    const projectRoot = makeTempDir('hs-routing-err-');
    const hsDir = join(projectRoot, '.harness-studio');
    const policy = parseRoutingYaml(DEFAULT_POLICY_YAML);

    // 1. validateCoverage failure writes ZERO files and leaves ZERO .tmp
    await expect(
      applyRoutingFiles({
        projectRoot,
        policy,
        version: 1,
        validateCoverage: () => {
          throw new RoutingApplyError('COVERAGE_BLOCKED', 'fable_on_pro');
        },
      }),
    ).rejects.toMatchObject({ code: 'COVERAGE_BLOCKED' });

    expect(existsSync(hsDir)).toBe(false);
    expect(listTmpFiles(hsDir)).toEqual([]);

    // 2. Failure right before rename cleans up staged .tmp files cleanly
    await expect(
      applyRoutingFiles({
        projectRoot,
        policy,
        version: 1,
        beforeRename: () => {
          throw new Error('simulated disk error before rename');
        },
      }),
    ).rejects.toThrow(/simulated disk error/);

    expect(existsSync(join(hsDir, 'routing.yaml'))).toBe(false);
    expect(existsSync(join(hsDir, 'active-routing.md'))).toBe(false);
    expect(listTmpFiles(hsDir)).toEqual([]);
  });

  it('rolls back routing.yaml and leaves zero .tmp files when second rename (active-routing.md) fails', async () => {
    const basePolicy = parseRoutingYaml(DEFAULT_POLICY_YAML);
    const v2Policy: RoutingPolicy = {
      ...basePolicy,
      classes: {
        ...basePolicy.classes,
        N1: {
          ...basePolicy.classes.N1,
          codex: { model: 'gpt-6-luna', effort: 'low' },
        },
      },
    };

    // Case A: brand-new repo (routing.yaml did not previously exist)
    const freshRoot = makeTempDir('hs-routing-rollback-fresh-');
    const freshHsDir = join(freshRoot, '.harness-studio');
    await expect(
      applyRoutingFiles({
        projectRoot: freshRoot,
        policy: basePolicy,
        version: 1,
        beforeRename: (relPath) => {
          if (relPath === '.harness-studio/active-routing.md') {
            throw new Error('simulated failure on second file rename');
          }
        },
      }),
    ).rejects.toThrow(/simulated failure on second file rename/);

    expect(existsSync(join(freshHsDir, 'routing.yaml'))).toBe(false);
    expect(existsSync(join(freshHsDir, 'active-routing.md'))).toBe(false);
    expect(listTmpFiles(freshHsDir)).toEqual([]);

    // Case B: previously-applied repo (v1 exists, v2 fails on active-routing.md rename)
    const existingRoot = makeTempDir('hs-routing-rollback-existing-');
    const existingHsDir = join(existingRoot, '.harness-studio');
    const v1 = await applyRoutingFiles({
      projectRoot: existingRoot,
      policy: basePolicy,
      version: 1,
    });
    const priorYamlBytes = readFileSync(join(existingHsDir, 'routing.yaml'), 'utf8');
    const priorMdBytes = readFileSync(join(existingHsDir, 'active-routing.md'), 'utf8');
    expect(priorMdBytes).toBe(v1.activeRoutingMd);

    await expect(
      applyRoutingFiles({
        projectRoot: existingRoot,
        policy: v2Policy,
        version: 2,
        beforeRename: (relPath) => {
          if (relPath === '.harness-studio/active-routing.md') {
            throw new Error('simulated v2 failure on second file rename');
          }
        },
      }),
    ).rejects.toThrow(/simulated v2 failure on second file rename/);

    expect(readFileSync(join(existingHsDir, 'routing.yaml'), 'utf8')).toBe(priorYamlBytes);
    expect(readFileSync(join(existingHsDir, 'active-routing.md'), 'utf8')).toBe(priorMdBytes);
    expect(listTmpFiles(existingHsDir)).toEqual([]);
  });

  it('guards against symlink escape on .harness-studio directory', async () => {
    const baseDir = makeTempDir('hs-routing-symlink-');
    const projectRoot = join(baseDir, 'repo');
    const outsideDir = join(baseDir, 'outside');
    mkdirSync(projectRoot, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    let symlinkCreated = false;
    try {
      symlinkSync(outsideDir, join(projectRoot, '.harness-studio'), 'junction');
      symlinkCreated = true;
    } catch {
      // Some Windows environments without Developer Mode may disallow symlinks; junctions normally work.
    }

    if (!symlinkCreated) {
      return;
    }

    const policy = parseRoutingYaml(DEFAULT_POLICY_YAML);
    await expect(
      applyRoutingFiles({
        projectRoot,
        policy,
        version: 1,
      }),
    ).rejects.toMatchObject({
      name: 'RoutingApplyError',
      code: 'PATH_ESCAPES',
    });

    expect(existsSync(join(outsideDir, 'routing.yaml'))).toBe(false);
    expect(existsSync(join(outsideDir, 'active-routing.md'))).toBe(false);
    expect(listTmpFiles(outsideDir)).toEqual([]);
  });

  it('preserves an external Markdown edit and restores the policy if it changes before commit', async () => {
    const projectRoot = makeTempDir('hs-routing-md-conflict-');
    const legacy = await applyRoutingFiles({
      projectRoot,
      policy: DEFAULT_POLICY_YAML,
      version: 1,
    });
    const external = '# Edited externally\n';
    await expect(
      applyRoutingFilesV2({
        projectRoot,
        version: 2,
        policy: migrateRoutingPolicy(legacy.policy),
        expectedYaml: legacy.routingYaml,
        beforeRename: (path) => {
          if (path.endsWith('active-routing.md'))
            writeFileSync(legacy.activeRoutingMdPath, external);
        },
      }),
    ).rejects.toMatchObject({ code: 'WRITE_FAILED' });
    expect(readFileSync(legacy.activeRoutingMdPath, 'utf8')).toBe(external);
    expect(readFileSync(legacy.routingYamlPath, 'utf8')).toBe(legacy.routingYaml);
  });
});
