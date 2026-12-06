import { describe, expect, it } from 'vitest';
import { classifyFileRole, FILE_ROLE_ORDER, groupByRole } from './groupByRole';

describe('classifyFileRole', () => {
  it('classifies specs and documentation files into specs', () => {
    expect(classifyFileRole('docs/spec/Harness-Studio-Relatorio-Mestre.md')).toBe('specs');
    expect(classifyFileRole('README.md')).toBe('specs');
    expect(classifyFileRole('docs/adr/0001-ipc.md')).toBe('specs');
    expect(classifyFileRole('AGENTS.md')).toBe('specs');
  });

  it('classifies test and fixture files into tests', () => {
    expect(classifyFileRole('packages/core/src/git/status.test.ts')).toBe('tests');
    expect(classifyFileRole('apps/desktop/src/views/explorer/ExplorerView.spec.tsx')).toBe('tests');
    expect(classifyFileRole('packages/core/__tests__/smoke.ts')).toBe('tests');
    expect(classifyFileRole('fixtures/codex/sample.json')).toBe('tests');
    expect(classifyFileRole('apps/desktop/src-tauri/tests/integration.rs')).toBe('tests');
  });

  it('classifies configuration and manifest files into config', () => {
    expect(classifyFileRole('package.json')).toBe('config');
    expect(classifyFileRole('tsconfig.base.json')).toBe('config');
    expect(classifyFileRole('apps/desktop/vite.config.ts')).toBe('config');
    expect(classifyFileRole('apps/desktop/src-tauri/Cargo.toml')).toBe('config');
    expect(classifyFileRole('apps/desktop/src-tauri/tauri.conf.json')).toBe('config');
    expect(classifyFileRole('.github/workflows/ci.yml')).toBe('config');
    expect(classifyFileRole('biome.json')).toBe('config');
    expect(classifyFileRole('.gitignore')).toBe('config');
  });

  it('classifies UI and protocol interface files into interface', () => {
    expect(classifyFileRole('apps/desktop/src/views/explorer/ExplorerView.tsx')).toBe('interface');
    expect(classifyFileRole('apps/desktop/src/components/Sidebar.tsx')).toBe('interface');
    expect(classifyFileRole('apps/desktop/src/index.css')).toBe('interface');
    expect(classifyFileRole('apps/desktop/index.html')).toBe('interface');
    expect(classifyFileRole('packages/protocol/src/rpc.ts')).toBe('interface');
  });

  it('classifies backend, core logic, and Rust source files into core', () => {
    expect(classifyFileRole('packages/core/src/git/status.ts')).toBe('core');
    expect(classifyFileRole('apps/desktop/src-tauri/src/fs/mod.rs')).toBe('core');
    expect(classifyFileRole('apps/desktop/src/lib/core.ts')).toBe('core');
    expect(classifyFileRole('apps/desktop/src/store/ui.ts')).toBe('core');
  });

  it('classifies unrecognized assets and misc files into other', () => {
    expect(classifyFileRole('apps/desktop/src-tauri/icons/icon.ico')).toBe('other');
    expect(classifyFileRole('assets/logo.png')).toBe('other');
    expect(classifyFileRole('LICENSE')).toBe('other');
  });

  it('normalizes Windows backslashes before classification', () => {
    expect(classifyFileRole('docs\\spec\\architecture.md')).toBe('specs');
    expect(classifyFileRole('packages\\core\\src\\db\\migrations.ts')).toBe('core');
  });
});

describe('groupByRole', () => {
  it('groups items into all 6 buckets following deterministic FILE_ROLE_ORDER', () => {
    const items = [
      { path: 'LICENSE' },
      { path: 'packages/core/src/server.ts' },
      { path: 'apps/desktop/src/components/Sidebar.tsx' },
      { path: 'package.json' },
      { path: 'packages/core/src/server.test.ts' },
      { path: 'docs/spec/v3.md' },
    ];

    const grouped = groupByRole(items);
    expect(grouped.map((g) => g.role)).toEqual([...FILE_ROLE_ORDER]);
    expect(grouped.find((g) => g.role === 'specs')?.items).toEqual([{ path: 'docs/spec/v3.md' }]);
    expect(grouped.find((g) => g.role === 'tests')?.items).toEqual([
      { path: 'packages/core/src/server.test.ts' },
    ]);
    expect(grouped.find((g) => g.role === 'config')?.items).toEqual([{ path: 'package.json' }]);
    expect(grouped.find((g) => g.role === 'interface')?.items).toEqual([
      { path: 'apps/desktop/src/components/Sidebar.tsx' },
    ]);
    expect(grouped.find((g) => g.role === 'core')?.items).toEqual([
      { path: 'packages/core/src/server.ts' },
    ]);
    expect(grouped.find((g) => g.role === 'other')?.items).toEqual([{ path: 'LICENSE' }]);
  });

  it('omits empty buckets by default and includes all 6 when includeEmpty is true', () => {
    const partial = [{ path: 'README.md' }, { path: 'packages/core/src/index.ts' }];
    expect(groupByRole(partial).map((g) => g.role)).toEqual(['specs', 'core']);
    expect(groupByRole(partial, { includeEmpty: true })).toHaveLength(6);
  });
});
