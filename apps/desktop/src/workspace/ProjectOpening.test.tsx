import type { Project } from '@hs/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Locale } from '../i18n';
import { setCoreTransport } from '../lib/core';
import { setNativeTransport } from '../lib/native';
import { defaultLayout, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import {
  installFakeCore,
  installFakeNative,
  PROJECT_A,
  PROJECT_B,
  renderWithQuery,
  rpcError,
  waitForLayoutLoad,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

const ui = () => useUiStore.getState();
const layout = () => useLayoutStore.getState();

const DAY = 86_400_000;
const RECENT_A: Project = {
  ...PROJECT_A,
  lastOpenedAt: new Date(Date.now() - 3 * DAY).toISOString(),
};
const RECENT_B: Project = {
  ...PROJECT_B,
  lastOpenedAt: new Date(Date.now() - 5 * DAY).toISOString(),
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function welcome() {
  return screen.findByTestId('welcome');
}

describe('opening projects from the interface', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });

  afterEach(() => {
    setCoreTransport(null);
    setNativeTransport(null);
  });

  describe('Welcome screen', () => {
    it('fills the editor area without an active project: primary action and recents', async () => {
      installFakeCore({ handlers: { 'projects.recent': () => [RECENT_A, RECENT_B] } });
      installFakeNative(null);
      renderWithQuery(<WorkspaceShell />);

      const region = await welcome();
      expect(within(region).getByRole('button', { name: /abrir pasta/i })).toBeInTheDocument();
      const list = await within(region).findByRole('list', { name: 'Projetos recentes' });
      const items = within(list).getAllByRole('listitem');
      expect(items).toHaveLength(2);
      const first = items[0] as HTMLElement;
      expect(within(first).getByText(PROJECT_A.name)).toBeInTheDocument();
      expect(within(first).getByText(PROJECT_A.rootPath)).toBeInTheDocument();
      expect(within(first).getByText(/há 3 dias/)).toBeInTheDocument();
      expect(
        within(first).getByRole('button', { name: `Remover ${PROJECT_A.name} dos recentes` }),
      ).toBeInTheDocument();
    });

    it('says honestly when there are no recents', async () => {
      installFakeCore({ handlers: { 'projects.recent': () => [] } });
      renderWithQuery(<WorkspaceShell />);
      const region = await welcome();
      expect(await within(region).findByText('Nenhum projeto aberto ainda.')).toBeInTheDocument();
      expect(within(region).queryByRole('list')).not.toBeInTheDocument();
    });

    it('is not shown while a project is active', async () => {
      const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
    });

    it('opens a recent project with a click', async () => {
      const core = installFakeCore({ handlers: { 'projects.recent': () => [RECENT_A, RECENT_B] } });
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      const region = await welcome();
      await user.click(await within(region).findByRole('button', { name: /^beta-repo/ }));
      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
      expect(core.calls('projects.open')).toEqual([{ id: PROJECT_B.id }]);
      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
    });

    it('removes from recents with projects.clearRecent, never projects.remove', async () => {
      let recents = [RECENT_A, RECENT_B];
      const core = installFakeCore({
        handlers: {
          'projects.recent': () => recents,
          'projects.clearRecent': (params) => {
            recents = recents.filter((project) => project.id !== params.id);
            return {};
          },
        },
      });
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      const region = await welcome();
      await user.click(
        await within(region).findByRole('button', { name: 'Remover beta-repo dos recentes' }),
      );
      await waitFor(() => expect(core.calls('projects.clearRecent')).toEqual([{ id: 'p2' }]));
      expect(core.calls('projects.remove')).toEqual([]);
      await waitFor(() =>
        expect(within(region).queryByText(PROJECT_B.name)).not.toBeInTheDocument(),
      );
      expect(within(region).getByText(PROJECT_A.name)).toBeInTheDocument();
    });
  });

  describe('open folder', () => {
    it('new folder: add, open, activate and show the Explorer', async () => {
      const core = installFakeCore({
        settings: {
          [`layout:${PROJECT_B.id}`]: {
            ...defaultLayout(),
            sidebar: { visible: true, width: 260, activity: 'sessions' },
          },
        },
      });
      const native = installFakeNative(PROJECT_B.rootPath);
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      const region = await welcome();

      await user.click(within(region).getByRole('button', { name: /abrir pasta/i }));

      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
      expect(native.pickFolder).toHaveBeenCalledTimes(1);
      expect(core.calls('projects.add')).toEqual([
        { rootPath: PROJECT_B.rootPath, exactRoot: true },
      ]);
      expect(core.calls('projects.open')).toEqual([{ id: PROJECT_B.id }]);
      await waitFor(() => expect(layout().sidebar.activity).toBe('explorer'));
      expect(layout().sidebar.visible).toBe(true);
      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('already registered folder (structured error): opens the existing project, no error', async () => {
      const core = installFakeCore({
        handlers: {
          'projects.add': () => {
            throw rpcError('E_ALREADY_REGISTERED', 'E_ALREADY_REGISTERED: dup', {
              path: PROJECT_A.rootPath,
              project: PROJECT_A,
            });
          },
        },
      });
      installFakeNative(PROJECT_A.rootPath);
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await user.click(within(await welcome()).getByRole('button', { name: /abrir pasta/i }));

      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_A.id));
      expect(core.calls('projects.open')).toEqual([{ id: PROJECT_A.id }]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('does not infer a registered project from an unstructured dialog error', async () => {
      const core = installFakeCore({
        handlers: {
          'projects.add': () => {
            throw new Error(
              `JSON-RPC error (-32000): E_ALREADY_REGISTERED: Project is already registered: ${PROJECT_B.rootPath}`,
            );
          },
        },
      });
      installFakeNative(PROJECT_B.rootPath.toUpperCase());
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await user.click(within(await welcome()).getByRole('button', { name: /abrir pasta/i }));

      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(ui().activeProjectId).toBeNull();
      expect(core.calls('projects.open')).toEqual([]);
    });

    it('cancelled dialog: nothing happens', async () => {
      const core = installFakeCore();
      const native = installFakeNative(null);
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await user.click(within(await welcome()).getByRole('button', { name: /abrir pasta/i }));

      await waitFor(() => expect(native.pickFolder).toHaveBeenCalledTimes(1));
      await act(async () => {
        await Promise.resolve();
      });
      expect(core.calls('projects.add')).toEqual([]);
      expect(core.calls('projects.open')).toEqual([]);
      expect(ui().activeProjectId).toBeNull();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each<[Locale, RegExp, string]>([
      ['pt-BR', /A pasta C:\\nope\\x não existe\./, 'Mensagem do sistema'],
      ['en', /The folder C:\\nope\\x does not exist\./, 'System message'],
      ['es', /La carpeta C:\\nope\\x no existe\./, 'Mensaje del sistema'],
    ])(
      'invalid folder: translated warning in %s with path and system message',
      async (locale, text, detailLabel) => {
        installFakeCore({
          handlers: {
            'projects.add': () => {
              throw rpcError(
                'E_PATH_NOT_FOUND',
                'E_PATH_NOT_FOUND: Path does not exist: C:\\nope\\x',
                {
                  path: 'C:\\nope\\x',
                },
              );
            },
          },
        });
        installFakeNative('C:\\nope\\x');
        act(() => ui().setLocale(locale));
        const user = userEvent.setup();
        renderWithQuery(<WorkspaceShell />);
        await user.click(
          within(await welcome()).getByRole('button', { name: /pasta|folder|carpeta/i }),
        );

        const alert = await screen.findByRole('alert');
        expect(within(alert).getByText(text)).toBeInTheDocument();
        expect(within(alert).getByText(detailLabel, { exact: false })).toBeInTheDocument();
        expect(within(alert).getByText(/Path does not exist/)).toBeInTheDocument();
        expect(ui().activeProjectId).toBeNull();

        await user.click(within(alert).getByRole('button'));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      },
    );

    it('maps permission and not-a-directory codes, and falls back for unknown ones', async () => {
      let code = 'E_PERMISSION_DENIED';
      installFakeCore({
        handlers: {
          'projects.add': () => {
            throw rpcError(code, `${code}: boom`, { path: 'C:\\x' });
          },
        },
      });
      installFakeNative('C:\\x');
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      const open = async () =>
        user.click(within(await welcome()).getByRole('button', { name: /abrir pasta/i }));

      await open();
      expect(await screen.findByText(/Sem permissão para ler C:\\x\./)).toBeInTheDocument();
      code = 'E_NOT_A_DIRECTORY';
      await open();
      expect(await screen.findByText(/C:\\x não é uma pasta\./)).toBeInTheDocument();
      code = 'E_SOMETHING_NEW';
      await open();
      expect(await screen.findByText(/Não foi possível abrir o projeto\./)).toBeInTheDocument();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });

    it('Ctrl+O opens the folder picker', async () => {
      const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
      installFakeNative(PROJECT_B.rootPath);
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      await user.keyboard('{Control>}o{/Control}');
      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
      expect(core.calls('projects.add')).toEqual([
        { rootPath: PROJECT_B.rootPath, exactRoot: true },
      ]);
    });
  });

  describe('footer project switcher', () => {
    const switcher = () => screen.getByRole('button', { name: 'Trocar de projeto' });

    it('lists recents, opens one, and offers Open folder and Remove from recents', async () => {
      const core = installFakeCore({
        settings: { active_project_id: PROJECT_A.id },
        handlers: { 'projects.recent': () => [RECENT_A, RECENT_B] },
      });
      installFakeNative(null);
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      await user.click(switcher());
      const popover = await screen.findByRole('dialog', { name: 'Trocar de projeto' });
      expect(within(popover).getByRole('button', { name: /abrir pasta/i })).toBeInTheDocument();
      expect(
        within(popover).getByRole('button', { name: 'Remover beta-repo dos recentes' }),
      ).toBeInTheDocument();

      await user.click(within(popover).getByRole('button', { name: /^beta-repo/ }));
      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
      expect(core.calls('projects.open')).toEqual([{ id: PROJECT_B.id }]);
      expect(screen.queryByRole('dialog', { name: 'Trocar de projeto' })).not.toBeInTheDocument();
    });

    it('does not switch optimistically: the previous project stays until projects.open resolves', async () => {
      const gate = deferred<Project>();
      const core = installFakeCore({
        settings: { active_project_id: PROJECT_A.id },
        handlers: {
          'projects.recent': () => [RECENT_A, RECENT_B],
          'projects.open': () => gate.promise,
        },
      });
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      await user.click(switcher());
      await user.click(await screen.findByRole('button', { name: /^beta-repo/ }));
      await waitFor(() => expect(core.calls('projects.open')).toHaveLength(1));
      expect(ui().activeProjectId).toBe(PROJECT_A.id);

      await act(async () => gate.resolve(PROJECT_B));
      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
    });

    it('keeps the previous project and shows the translated error when projects.open fails', async () => {
      const core = installFakeCore({
        settings: { active_project_id: PROJECT_A.id },
        handlers: {
          'projects.recent': () => [RECENT_A, RECENT_B],
          'projects.open': () => {
            throw rpcError('PROJECT_NOT_FOUND', 'Project not found: p2');
          },
        },
      });
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      await user.click(switcher());
      await user.click(await screen.findByRole('button', { name: /^beta-repo/ }));

      const alert = await screen.findByRole('alert');
      expect(
        within(alert).getByText(/Este projeto não está mais cadastrado\./),
      ).toBeInTheDocument();
      expect(ui().activeProjectId).toBe(PROJECT_A.id);
      expect(within(screen.getByRole('contentinfo')).getByText(PROJECT_A.name)).toBeInTheDocument();
    });

    it('removing the active project from recents returns to the Welcome screen', async () => {
      const core = installFakeCore({
        settings: { active_project_id: PROJECT_A.id },
        handlers: { 'projects.recent': () => [RECENT_A, RECENT_B] },
      });
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      await user.click(switcher());
      await user.click(
        await screen.findByRole('button', { name: 'Remover alpha-repo dos recentes' }),
      );
      await waitFor(() => expect(core.calls('projects.clearRecent')).toEqual([{ id: 'p1' }]));
      await waitFor(() => expect(ui().activeProjectId).toBeNull());
      expect(await welcome()).toBeInTheDocument();
    });
  });

  describe('command palette', () => {
    it('"Abrir pasta…" runs the open-folder flow', async () => {
      const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
      installFakeNative(PROJECT_B.rootPath);
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      act(() => ui().setCommandPaletteOpen(true));
      await user.click(await screen.findByRole('option', { name: /abrir pasta/i }));
      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
      expect(ui().commandPaletteOpen).toBe(false);
    });

    it('"Trocar de projeto…" opens the footer switcher', async () => {
      const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      act(() => ui().setCommandPaletteOpen(true));
      await user.click(await screen.findByRole('option', { name: /trocar de projeto/i }));
      expect(await screen.findByRole('dialog', { name: 'Trocar de projeto' })).toBeInTheDocument();
      expect(ui().commandPaletteOpen).toBe(false);
    });

    it('palette project entries switch only after projects.open resolves', async () => {
      const gate = deferred<Project>();
      const core = installFakeCore({
        settings: { active_project_id: PROJECT_A.id },
        handlers: { 'projects.open': () => gate.promise },
      });
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      act(() => ui().setCommandPaletteOpen(true));
      await user.click(await screen.findByRole('option', { name: new RegExp(PROJECT_B.name) }));
      await waitFor(() => expect(core.calls('projects.open')).toEqual([{ id: PROJECT_B.id }]));
      expect(ui().activeProjectId).toBe(PROJECT_A.id);
      await act(async () => gate.resolve(PROJECT_B));
      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
    });
  });

  describe('startup', () => {
    it('reopens the persisted active project', async () => {
      const core = installFakeCore({ settings: { active_project_id: PROJECT_B.id } });
      renderWithQuery(<WorkspaceShell />);
      await waitFor(() => expect(ui().activeProjectId).toBe(PROJECT_B.id));
      await waitForLayoutLoad(core, `layout:${PROJECT_B.id}`);
      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
      expect(
        core.calls('settings.set').filter((params) => params.key === 'active_project_id'),
      ).toEqual([]);
    });

    it('clears an active_project_id that is missing from projects.list and shows Welcome', async () => {
      const core = installFakeCore({ settings: { active_project_id: 'ghost' } });
      renderWithQuery(<WorkspaceShell />);
      expect(await welcome()).toBeInTheDocument();
      await waitFor(() =>
        expect(core.calls('settings.set')).toContainEqual({
          key: 'active_project_id',
          value: null,
        }),
      );
      expect(ui().activeProjectId).toBeNull();
      expect(core.settings.get('active_project_id')).toBeNull();
    });
  });
});
