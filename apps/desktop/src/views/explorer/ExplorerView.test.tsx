import type { FileChange } from '@hs/protocol';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { setFsTransport } from '../../lib/fs';
import { useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import {
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  renderWithQuery,
  rpcError,
} from '../../workspace/test-utils';
import { ExplorerView } from './ExplorerView';

const CHANGES: FileChange[] = [
  { path: 'packages/core/src/index.ts', kind: 'modified', added: 3, removed: 1, lastAgent: null },
  { path: 'docs/spec/notes.md', kind: 'untracked', added: 10, removed: 0, lastAgent: null },
];

const FILES = {
  'docs/spec/notes.md': '# Notes\n',
  'packages/core/src/index.ts': 'export {};\n',
  'package.json': '{}\n',
};

describe('ExplorerView (side bar)', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId(PROJECT_A.id);
  });

  afterEach(() => {
    setCoreTransport(null);
    setFsTransport(null);
  });

  it('switches Alterações / Mapa / Árvore as compact segmented tabs', async () => {
    installFakeFs({ [PROJECT_A.rootPath]: FILES });
    installFakeCore({ handlers: { 'git.status': () => CHANGES } });
    const user = userEvent.setup();
    renderWithQuery(<ExplorerView />);

    const modes = await screen.findByRole('tablist', { name: 'Modo do explorador' });
    expect(
      within(modes)
        .getAllByRole('tab')
        .map((tab) => tab.textContent?.replace(/\d+$/, '')),
    ).toEqual(['Alterações', 'Mapa', 'Árvore']);
    expect(await screen.findByTestId('change-item-packages/core/src/index.ts')).toBeInTheDocument();
    expect(within(modes).getByRole('tab', { name: /alterações/i })).toHaveTextContent('2');

    await user.click(within(modes).getByRole('tab', { name: /mapa/i }));
    expect(await screen.findByTestId('map-role-specs')).toBeInTheDocument();
    expect(screen.getByTestId('map-role-core')).toBeInTheDocument();
    expect(screen.getByTestId('map-role-config')).toBeInTheDocument();

    await user.click(within(modes).getByRole('tab', { name: /árvore/i }));
    expect(await screen.findByTestId('tree-mode')).toHaveTextContent('package.json');
  });

  it('highlights the file of the active tab and opens a diff tab from Alterações', async () => {
    installFakeFs({ [PROJECT_A.rootPath]: FILES });
    installFakeCore({ handlers: { 'git.status': () => CHANGES } });
    const user = userEvent.setup();
    renderWithQuery(<ExplorerView />);

    const row = await screen.findByTestId('change-item-docs/spec/notes.md');
    await user.click(row);
    expect(useLayoutStore.getState().editor.tabs.at(-1)).toEqual({
      id: 'diff:docs/spec/notes.md',
      kind: 'diff',
      title: 'notes.md',
      path: 'docs/spec/notes.md',
    });
    expect(row).toHaveClass('bg-accent-soft');
  });

  it('shows the Git changes error with a retry, separately from the file list', async () => {
    installFakeFs({ [PROJECT_A.rootPath]: FILES });
    installFakeCore({
      handlers: {
        'git.status': () => {
          throw rpcError('E_GIT', 'git failed');
        },
      },
    });
    renderWithQuery(<ExplorerView />);
    expect(await screen.findByTestId('tree-mode')).toHaveTextContent('package.json');
    await userEvent.setup().click(screen.getByRole('tab', { name: /alterações/i }));
    const error = await screen.findByTestId('explorer-changes-error');
    expect(error).toHaveTextContent('Não foi possível ler as alterações Git.');
    expect(within(error).getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });

  it('a folder that is not a Git repository opens on Árvore and shows a neutral note, not an error (M4)', async () => {
    installFakeFs({ [PROJECT_A.rootPath]: FILES });
    installFakeCore({
      handlers: {
        'git.status': () => {
          throw rpcError('E_NOT_A_GIT_REPO', 'E_NOT_A_GIT_REPO: not a git repository');
        },
      },
    });
    const user = userEvent.setup();
    renderWithQuery(<ExplorerView />);

    expect(await screen.findByTestId('tree-mode')).toHaveTextContent('package.json');
    const modes = screen.getByRole('tablist', { name: 'Modo do explorador' });
    expect(within(modes).getByRole('tab', { name: /árvore/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await user.click(within(modes).getByRole('tab', { name: /alterações/i }));
    const note = await screen.findByTestId('explorer-not-git');
    expect(note).toHaveTextContent('Esta pasta não é um repositório Git.');
    expect(note).not.toHaveAttribute('role', 'alert');
    expect(screen.queryByTestId('explorer-changes-error')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
