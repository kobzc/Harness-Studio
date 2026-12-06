import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadProjectConfig,
  PROJECT_CONFIG_REL_PATH,
  ProjectConfigError,
  resolveSpecFiles,
} from './config.js';

describe('project/config', () => {
  const tempDirs: string[] = [];

  function createProjectDir(name = 'repo'): string {
    const base = mkdtempSync(join(tmpdir(), 'hs-project-cfg-'));
    tempDirs.push(base);
    const dir = join(base, name);
    mkdirSync(dir, { recursive: true });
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

  it('loads valid .harness-studio/project.yaml and resolves configured spec files and globs', async () => {
    const root = createProjectDir('Projeto Ação');
    mkdirSync(join(root, '.harness-studio'), { recursive: true });
    mkdirSync(join(root, 'docs', 'spec'), { recursive: true });

    writeFileSync(
      join(root, PROJECT_CONFIG_REL_PATH),
      [
        'version: 1',
        'spec:',
        '  - docs/SPEC.md',
        '  - docs/spec/*.md',
        'map_groups:',
        '  specs: ["**/*.md", "docs/**"]',
        '',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(join(root, 'docs', 'SPEC.md'), '- [ ] Item principal\n', 'utf8');
    writeFileSync(join(root, 'docs', 'spec', 'especificação.md'), '- [x] Item acentuado\n', 'utf8');
    writeFileSync(join(root, 'docs', 'spec', 'notes.txt'), 'not markdown\n', 'utf8');

    const config = await loadProjectConfig(root);
    expect(config.version).toBe(1);
    expect(config.fromFile).toBe(true);
    expect(config.spec).toEqual(['docs/SPEC.md', 'docs/spec/*.md']);
    expect(config.mapGroups).toEqual({ specs: ['**/*.md', 'docs/**'] });

    const files = await resolveSpecFiles(root, config);
    expect(files).toEqual(['docs/SPEC.md', 'docs/spec/especificação.md']);
  });

  it('falls back to sensible default spec discovery when project.yaml is absent', async () => {
    const root = createProjectDir('default-discovery');
    mkdirSync(join(root, 'docs', 'spec'), { recursive: true });
    writeFileSync(join(root, 'SPEC.md'), '- [ ] Root spec\n', 'utf8');
    writeFileSync(join(root, 'docs', 'SPEC.md'), '- [ ] Docs spec\n', 'utf8');
    writeFileSync(join(root, 'docs', 'spec', 'parte-1.md'), '- [ ] Sub spec\n', 'utf8');

    const config = await loadProjectConfig(root);
    expect(config.version).toBe(1);
    expect(config.fromFile).toBe(false);
    expect(config.configPath).toBeNull();

    const files = await resolveSpecFiles(root, config);
    expect(files).toEqual(['SPEC.md', 'docs/SPEC.md', 'docs/spec/parte-1.md']);
  });

  it('respects explicit empty spec list without falling back to defaults', async () => {
    const root = createProjectDir('explicit-empty');
    mkdirSync(join(root, '.harness-studio'), { recursive: true });
    writeFileSync(join(root, 'SPEC.md'), '- [ ] Should not be discovered\n', 'utf8');
    writeFileSync(join(root, PROJECT_CONFIG_REL_PATH), 'version: 1\nspec: []\n', 'utf8');

    const config = await loadProjectConfig(root);
    expect(config.fromFile).toBe(true);
    expect(config.spec).toEqual([]);

    const files = await resolveSpecFiles(root, config);
    expect(files).toEqual([]);
  });

  it('rejects path escapes in spec configuration', async () => {
    const escapingPatterns = [
      '../outside.md',
      'docs/../../secret.md',
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      '.git/config',
    ];

    for (const pattern of escapingPatterns) {
      const root = createProjectDir('escape-test');
      mkdirSync(join(root, '.harness-studio'), { recursive: true });
      writeFileSync(
        join(root, PROJECT_CONFIG_REL_PATH),
        `version: 1\nspec:\n  - ${JSON.stringify(pattern)}\n`,
        'utf8',
      );

      await expect(loadProjectConfig(root)).rejects.toMatchObject({
        name: 'ProjectConfigError',
        code: 'PATH_ESCAPES',
      });
    }
  });

  it('rejects malformed YAML and invalid project.yaml schemas', async () => {
    const badYamlRoot = createProjectDir('bad-yaml');
    mkdirSync(join(badYamlRoot, '.harness-studio'), { recursive: true });
    writeFileSync(join(badYamlRoot, PROJECT_CONFIG_REL_PATH), 'version: [unclosed\n', 'utf8');

    await expect(loadProjectConfig(badYamlRoot)).rejects.toBeInstanceOf(ProjectConfigError);
    await expect(loadProjectConfig(badYamlRoot)).rejects.toMatchObject({
      code: 'INVALID_CONFIG',
    });

    const badSchemaRoot = createProjectDir('bad-schema');
    mkdirSync(join(badSchemaRoot, '.harness-studio'), { recursive: true });
    writeFileSync(
      join(badSchemaRoot, PROJECT_CONFIG_REL_PATH),
      'version: 2\nspec: ["docs/SPEC.md"]\n',
      'utf8',
    );

    await expect(loadProjectConfig(badSchemaRoot)).rejects.toMatchObject({
      name: 'ProjectConfigError',
      code: 'INVALID_CONFIG',
    });
  });
});
