import { migrateRoutingPolicy } from '@hs/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, type Locale } from '../i18n';
import { setCoreTransport } from '../lib/core';
import { setFsTransport } from '../lib/fs';
import { setNativeTransport } from '../lib/native';
import {
  ACTIVITY_IDS,
  DISPATCHER_TAB_ID,
  singletonTab,
  TAB_KINDS,
  type TabKind,
  useLayoutStore,
} from '../store/layout';
import { useUiStore } from '../store/ui';
import { THEME_NAMES, type ThemeMode, type ThemeName } from '../theme/theme';
import { diffTab, fileTab } from '../views/explorer/tabs';
import { DEFAULT_ROUTING_POLICY } from '../views/routing/catalog';
import {
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  renderWithQuery,
  waitForLayoutLoad,
} from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

/**
 * Acceptance smoke (Task 11): the whole shell on the fake core transport. Every activity and every
 * tab kind opens in each locale and under the 6 theme x mode combinations without a render
 * failure or a console error. The theme loop reuses one render per locale (root attributes only).
 */

const layout = () => useLayoutStore.getState();
const MODES: readonly Exclude<ThemeMode, 'system'>[] = ['dark', 'light'];
const UNAVAILABLE = { state: 'unavailable', reason: 'sessions_not_available', phase: '0.2' };

const INSIGHT_HANDLERS = {
  'insights.summary': () => ({
    quota: { codex: UNAVAILABLE, antigravity: UNAVAILABLE, claude: UNAVAILABLE },
    spend: UNAVAILABLE,
    savings: UNAVAILABLE,
    cacheHitRatio: UNAVAILABLE,
  }),
  'insights.spendByDay': () => ({ days: UNAVAILABLE }),
  'insights.lastTask': () => ({ task: UNAVAILABLE }),
  'insights.routingComparison': () => ({ comparison: UNAVAILABLE, savingsBySource: UNAVAILABLE }),
  'insights.cache': () => ({
    hitRatio: UNAVAILABLE,
    cacheReadTokens: UNAVAILABLE,
    cacheWriteTokens: UNAVAILABLE,
    resumedDispatches: UNAVAILABLE,
    cacheSavings: UNAVAILABLE,
  }),
  'insights.operations': () => ({ scriptRuns: UNAVAILABLE, zeroCotaAnswers: UNAVAILABLE }),
  'insights.models': () => ({ usage: UNAVAILABLE }),
};

const FILES = { 'README.md': '# alpha\n', 'src/a.ts': 'export const a = 2;\n' };

function activePanel(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[role="tabpanel"]:not([hidden])`);
  if (!element) {
    throw new Error(`no visible panel for ${id}`);
  }
  return element;
}

async function openTab(tab: ReturnType<typeof singletonTab>) {
  act(() => layout().openTab(tab));
  await waitFor(
    () => {
      expect(layout().editor.activeTabId).toBe(tab.id);
      // Lazy tabs (file/diff) resolve after a tick; wait until the panel has real content.
      expect(activePanel(tab.id).textContent?.length ?? 0).toBeGreaterThan(0);
      expect(within(activePanel(tab.id)).queryByText(/Carregando|Loading|Cargando/)).toBeNull();
    },
    { timeout: 5000 },
  );
}

describe('Workspace smoke: every activity and tab kind, 3 locales, 6 theme x mode combos', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;
  let consoleWarn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    useUiStore.getState().reset();
    layout().reset();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
    consoleWarn.mockRestore();
    setCoreTransport(null);
    setFsTransport(null);
    setNativeTransport(null);
  });

  it('covers every tab kind the layout store defines', () => {
    // Guards the matrix below: a new kind must be added to the smoke test on purpose.
    expect([...TAB_KINDS].sort()).toEqual(
      [
        'dispatcher',
        'file',
        'diff',
        'report',
        'insights',
        'routing',
        'settings',
        'prompt-lab',
      ].sort(),
    );
  });

  it('keeps the docked Dispatcher and its draft accessible in Gemini compact mode', async () => {
    installFakeFs({ [PROJECT_A.rootPath]: FILES });
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
    act(() => layout().moveDispatcher('dock'));
    const draft = await screen.findByRole('textbox', { name: 'Mensagem para o Dispatcher' });
    await userEvent.type(draft, 'Rascunho local');
    act(() => useUiStore.getState().setGeminiDocked(true));
    const compact = screen.getByRole('region', { name: 'Dispatcher' });
    expect(within(compact).getByRole('textbox')).toBe(draft);
    expect(draft).toHaveValue('Rascunho local');
    act(() => useUiStore.getState().setGeminiDocked(false));
    expect(screen.getByRole('textbox', { name: 'Mensagem para o Dispatcher' })).toBe(draft);
    expect(layout().dispatcherLocation).toBe('dock');
  });

  it.each(LOCALES as readonly Locale[])(
    'opens everything in %s',
    async (locale) => {
      installFakeFs({ [PROJECT_A.rootPath]: FILES });
      const core = installFakeCore({
        settings: { active_project_id: PROJECT_A.id },
        handlers: {
          ...INSIGHT_HANDLERS,
          'sessions.list': () => [],
          'tasks.list': () => [],
          'spec.status': () => [],
          'routing.studio.get': () => ({
            policyVersion: 1,
            policy: migrateRoutingPolicy(DEFAULT_ROUTING_POLICY),
            activeRoutingMd: '# Active Routing Policy (v1)\n',
          }),
          'git.status': () => [
            { path: 'src/a.ts', kind: 'modified', added: 1, removed: 1, lastAgent: null },
          ],
          'promptLab.list': () => [],
          'git.fileVersions': () => ({ head: 'export const a = 1;\n', working: FILES['src/a.ts'] }),
        },
      });
      useUiStore.getState().setLocale(locale);
      const user = userEvent.setup();
      renderWithQuery(<WorkspaceShell />);
      await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

      // Every activity, through the real activity bar buttons.
      const nav = screen.getByRole('navigation');
      const buttons = within(nav).getAllByRole('button');
      expect(buttons).toHaveLength(ACTIVITY_IDS.length);
      for (const button of buttons) {
        await user.click(button);
      }

      // Every tab kind, with real content.
      const tabs: Record<TabKind, ReturnType<typeof singletonTab>> = {
        dispatcher: singletonTab('dispatcher'),
        routing: singletonTab('routing'),
        insights: singletonTab('insights'),
        report: singletonTab('report'),
        settings: singletonTab('settings'),
        'prompt-lab': singletonTab('prompt-lab'),
        file: fileTab('README.md'),
        diff: diffTab('src/a.ts'),
      };
      for (const kind of TAB_KINDS) {
        await openTab(tabs[kind]);
        // An RPC/IO failure renders an alert inside the panel: none is expected on the happy path.
        if (kind !== 'dispatcher') {
          expect(within(activePanel(kind)).queryByRole('alert')).toBeNull();
        }
      }

      // Theme x mode: the root attributes follow the store; each tab still renders its panel.
      for (const name of THEME_NAMES as readonly ThemeName[]) {
        for (const mode of MODES) {
          act(() => {
            useUiStore.getState().setThemeName(name);
            useUiStore.getState().setTheme(mode);
          });
          await waitFor(() => {
            expect(document.documentElement.getAttribute('data-theme-name')).toBe(name);
            expect(document.documentElement.getAttribute('data-theme')).toBe(mode);
          });
          for (const kind of TAB_KINDS) {
            const tab = tabs[kind];
            act(() => layout().activateTab(tab.id));
            expect(layout().editor.activeTabId).toBe(tab.id);
            if (tab.id === DISPATCHER_TAB_ID) {
              expect(screen.getByRole('textbox')).toBeInTheDocument();
            } else {
              expect(activePanel(tab.id).textContent?.length ?? 0).toBeGreaterThan(0);
            }
          }
          // No area may have fallen back to the ErrorBoundary (catalog title, 3 locales).
          expect(
            screen.queryByText(
              /Something went wrong in this area|Algo deu errado nesta área|Algo salió mal en esta área/,
            ),
          ).toBeNull();
        }
      }

      expect(consoleError.mock.calls).toEqual([]);
      expect(consoleWarn.mock.calls).toEqual([]);
    },
    // Each locale mounts every tab under all six theme combinations. Allow the
    // loop to finish before the next locale sets up its React warning spies.
    60_000,
  );
});
