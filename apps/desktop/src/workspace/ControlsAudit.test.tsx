import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { migrateRoutingPolicy } from '@hs/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { setFsTransport } from '../lib/fs';
import { singletonTab, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { diffTab } from '../views/explorer/tabs';
import { DEFAULT_ROUTING_POLICY } from '../views/routing/catalog';
import {
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  renderWithQuery,
  waitForLayoutLoad,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';
import '../views/explorer/DiffTab';

/**
 * Controls that no other suite exercises end to end (see docs/qa/v0.1-r-auditoria-controles.md):
 * each one must have a visible effect, not just exist.
 */

const layout = () => useLayoutStore.getState();

async function renderShell(handlers: Parameters<typeof installFakeCore>[0] = {}) {
  installFakeFs({ [PROJECT_A.rootPath]: { 'src/a.ts': 'export const a = 2;\n' } });
  const core = installFakeCore({
    settings: { active_project_id: PROJECT_A.id },
    ...handlers,
    handlers: {
      'direct.providers': () => [
        {
          connection: { provider: 'codex' },
          targets: ['gpt-6-luna', 'gpt-6.2-sol'].map((model) => ({
            provider: 'codex',
            model,
            effort: 'low',
          })),
        },
      ],
      'routing.studio.get': () => ({
        policyVersion: 1,
        policy: migrateRoutingPolicy(DEFAULT_ROUTING_POLICY),
        activeRoutingMd: '# Active Routing Policy (v1)\n',
      }),
      'routing.studio.apply': () => ({
        policyVersion: 2,
        activeRoutingMd: '# Active Routing Policy (v2)\n',
      }),
      'git.status': () => [
        { path: 'src/a.ts', kind: 'modified', added: 1, removed: 1, lastAgent: null },
      ],
      'git.fileVersions': () => ({
        head: 'export const a = 1;\n',
        working: 'export const a = 2;\n',
      }),
      ...handlers.handlers,
    },
  });
  renderWithQuery(<WorkspaceShell />);
  await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
  return { core, user: userEvent.setup() };
}

describe('Controls audit: controls without a dedicated suite have an effect', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    layout().reset();
    useUiStore.getState().setLocale('pt-BR');
  });

  afterEach(() => {
    setCoreTransport(null);
    setFsTransport(null);
  });

  it('footer mode and sessions items focus the Dispatcher and open the Sessions activity', async () => {
    const { user } = await renderShell();
    act(() => layout().openTab(singletonTab('settings')));
    await user.click(screen.getByRole('button', { name: /Modo do Dispatcher: Zero-Cota/ }));
    expect(layout().editor.activeTabId).toBe('dispatcher');

    act(() => layout().showSidebar('explorer'));
    await user.click(within(screen.getByRole('contentinfo')).getByTitle(/Sessões ativas/));
    expect(layout().sidebar).toMatchObject({ visible: true, activity: 'sessions' });
  });

  it('the tab close button closes a clean tab', async () => {
    const { user } = await renderShell();
    act(() => layout().openTab(singletonTab('insights')));
    await user.click(screen.getByRole('button', { name: /Fechar .*Insights/ }));
    expect(layout().editor.tabs.map((tab) => tab.id)).not.toContain('insights');
  });

  it('Routing "Restaurar padrão" resets the draft and Aplicar sends the default policy', {
    timeout: 15000,
  }, async () => {
    const { core, user } = await renderShell();
    act(() => layout().openTab(singletonTab('routing')));
    await user.click(await screen.findByRole('button', { name: /N1 Simples/ }, { timeout: 5000 }));
    const matrix = await screen.findByRole('group', { name: 'Preferido' });
    await user.selectOptions(
      within(matrix).getByRole('combobox', { name: 'Modelo' }),
      'gpt-6.2-sol',
    );
    await user.click(within(screen.getByRole('dialog')).getByText('Fechar'));
    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    expect(screen.getByRole('button', { name: /N1 Simples/ })).toHaveTextContent('gpt-6.2-sol');
    await user.click(screen.getByRole('button', { name: 'Restaurar padrão' }));
    await user.click(screen.getByRole('button', { name: /Aplicar \(0 tokens\)/ }));
    await waitFor(() => expect(core.calls('routing.studio.apply')).toHaveLength(1));
    expect(core.calls('routing.studio.apply')[0]).toMatchObject({
      policy: migrateRoutingPolicy(DEFAULT_ROUTING_POLICY),
    });
  });

  it('the diff tab "Abrir arquivo" opens the file tab of the same path', async () => {
    const { user } = await renderShell();
    act(() => layout().openTab(diffTab('src/a.ts')));
    await user.click(await screen.findByRole('button', { name: 'Abrir arquivo' }));
    expect(layout().editor.activeTabId).toBe('file:src/a.ts');
  });
});

describe('Controls audit document', () => {
  const root = resolve(import.meta.dirname, '../../../..');
  const doc = readFileSync(join(root, 'docs/qa/v0.1-r-auditoria-controles.md'), 'utf8');
  const rows = doc
    .split(/\r?\n/)
    .filter((line) => /^\| \d+ \|/.test(line))
    .map((line) => line.split('|').map((cell) => cell.trim()));

  it('lists controls, each with a permitted status and existing evidence (none "sem efeito")', () => {
    expect(rows.length).toBeGreaterThan(40);
    for (const cells of rows) {
      const [, id, region, control, action, status, evidence] = cells;
      expect([region, control, action], `row ${id}`).not.toContain('');
      expect(status, `row ${id}`).toMatch(/^(funciona|rotulado v[0-9]+[.][0-9]+|removido)$/);
      if (evidence?.startsWith('nota manual:')) {
        continue;
      }
      const paths = [...(evidence ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1]);
      expect(paths.length, `row ${id} needs evidence`).toBeGreaterThan(0);
      for (const path of paths) {
        expect(existsSync(join(root, path ?? '')), `row ${id}: ${path}`).toBe(true);
      }
    }
    expect(doc).not.toMatch(/\|\s*sem efeito\s*\|/i);
  });
});
