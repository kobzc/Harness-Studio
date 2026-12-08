import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { singletonTab, useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { ErrorBoundary } from './ErrorBoundary';
import { installFakeCore, PROJECT_A, renderWithQuery, waitForLayoutLoad } from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

const flag = vi.hoisted(() => ({ throwInInsights: true }));
vi.mock('../views/insights', () => ({
  InsightsView: () => {
    if (flag.throwInInsights) {
      throw new Error('kaboom');
    }
    return <p>insights ok</p>;
  },
}));

let shouldThrow = true;
function Bomb() {
  if (shouldThrow) {
    throw new Error('kaboom');
  }
  return <p>recovered</p>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    shouldThrow = true;
    flag.throwInInsights = true;
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
    useUiStore.getState().setLocale('pt-BR');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setCoreTransport(null);
  });

  it('root scope shows the full fallback with the message, retry and reload', () => {
    render(
      <ErrorBoundary scope="root">
        <Bomb />
      </ErrorBoundary>,
    );
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Algo deu errado nesta área')).toBeInTheDocument();
    expect(within(alert).getByText('kaboom')).toHaveClass('font-code', 'text-subtle');
    expect(within(alert).getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
    expect(
      within(alert).getByRole('button', { name: 'Recarregar aplicativo' }),
    ).toBeInTheDocument();
  });

  it('"Tentar novamente" re-renders the child once it stops throwing; area scope has no reload', async () => {
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.queryByRole('button', { name: 'Recarregar aplicativo' })).toBeNull();
    shouldThrow = false;
    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(screen.getByText('recovered')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a throwing tab shows the fallback only in that tab; other tabs and the shell keep working', async () => {
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);
    act(() => useLayoutStore.getState().openTab(singletonTab('settings')));
    act(() => useLayoutStore.getState().openTab(singletonTab('insights')));

    const insightsPanel = document.querySelector<HTMLElement>('[data-tab-panel="insights"]');
    expect(within(insightsPanel as HTMLElement).getByRole('alert')).toHaveTextContent('kaboom');
    const settingsPanel = document.querySelector<HTMLElement>('[data-tab-panel="settings"]');
    expect(within(settingsPanel as HTMLElement).queryByRole('alert')).toBeNull();
    expect(settingsPanel?.textContent?.length).toBeGreaterThan(0);

    // The shell and the other tabs still work, and retry brings the tab back.
    await userEvent.click(screen.getByRole('tab', { name: 'Dispatcher' }));
    expect(useLayoutStore.getState().editor.activeTabId).toBe('dispatcher');
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Insights' }));
    flag.throwInInsights = false;
    await userEvent.click(
      within(insightsPanel as HTMLElement).getByRole('button', { name: 'Tentar novamente' }),
    );
    expect(within(insightsPanel as HTMLElement).getByText('insights ok')).toBeInTheDocument();
  });
});
