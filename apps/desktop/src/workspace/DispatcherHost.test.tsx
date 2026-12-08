import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useLayoutStore } from '../store/layout';
import { useUiStore } from '../store/ui';
import { DispatcherHost, DispatcherSlot } from './DispatcherHost';
import { installFakeCore, PROJECT_A, renderWithQuery, waitForLayoutLoad } from './test-utils';
import { WorkspaceShell } from './WorkspaceShell';

let mounts = 0;
let live = 0;

function Probe() {
  const [draft, setDraft] = useState('');
  useEffect(() => {
    mounts += 1;
    live += 1;
    return () => {
      live -= 1;
    };
  }, []);
  return <input aria-label="probe" value={draft} onChange={(e) => setDraft(e.target.value)} />;
}

describe('DispatcherHost', () => {
  beforeEach(() => {
    mounts = 0;
    live = 0;
    useUiStore.getState().reset();
    useLayoutStore.getState().reset();
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('keeps one instance (same node, same state, one mount) when moving between tab and dock', async () => {
    const user = userEvent.setup();
    render(
      <>
        <div data-testid="tab-area">
          <DispatcherSlot location="tab" />
        </div>
        <div data-testid="dock-area">
          <DispatcherSlot location="dock" />
        </div>
        <DispatcherHost>
          <Probe />
        </DispatcherHost>
      </>,
    );

    const input = within(screen.getByTestId('tab-area')).getByLabelText('probe');
    await user.type(input, 'rascunho');
    input.focus();

    act(() => useLayoutStore.getState().moveDispatcher('dock'));
    const moved = within(screen.getByTestId('dock-area')).getByLabelText('probe');
    expect(moved).toBe(input);
    expect(moved).toHaveValue('rascunho');
    expect(within(screen.getByTestId('tab-area')).queryByLabelText('probe')).toBeNull();
    expect(document.activeElement).toBe(input);

    act(() => useLayoutStore.getState().moveDispatcher('tab'));
    expect(within(screen.getByTestId('tab-area')).getByLabelText('probe')).toBe(input);
    expect(input).toHaveValue('rascunho');
    expect(mounts).toBe(1);
    expect(live).toBe(1);
  });

  it('keeps the instance alive while its location is not on screen (dock collapsed)', () => {
    render(
      <>
        <DispatcherSlot location="tab" />
        <DispatcherHost>
          <Probe />
        </DispatcherHost>
      </>,
    );
    act(() => useLayoutStore.getState().moveDispatcher('dock'));
    expect(mounts).toBe(1);
    expect(live).toBe(1);
  });

  it('moves the real Dispatcher between the tab and the Agent Dock without remounting', async () => {
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

    const tabSlot = screen.getByTestId('dispatcher-slot-tab');
    const input = await within(tabSlot).findByRole('textbox');
    await user.type(input, 'quanto de cota resta?');

    await user.click(screen.getByRole('button', { name: 'Encaixar o Dispatcher aqui' }));
    const dockSlot = screen.getByTestId('dispatcher-slot-dock');
    expect(within(dockSlot).getByRole('textbox')).toBe(input);
    expect(input).toHaveValue('quanto de cota resta?');
    expect(screen.queryByRole('tab', { name: 'Dispatcher' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Devolver o Dispatcher às abas' }));
    expect(within(screen.getByTestId('dispatcher-slot-tab')).getByRole('textbox')).toBe(input);
    expect(input).toHaveValue('quanto de cota resta?');
    expect(screen.getByRole('tab', { name: 'Dispatcher' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('restores the chat scroll when moved to the Dock while its tab is hidden', async () => {
    const core = installFakeCore({ settings: { active_project_id: PROJECT_A.id } });
    const user = userEvent.setup();
    renderWithQuery(<WorkspaceShell />);
    await waitForLayoutLoad(core, `layout:${PROJECT_A.id}`);

    const tabSlot = screen.getByTestId('dispatcher-slot-tab');
    await within(tabSlot).findByRole('textbox');
    const thread = tabSlot.querySelector<HTMLElement>('.overflow-y-auto');
    if (!thread) {
      throw new Error('chat thread scroll container not found');
    }
    thread.scrollTop = 240;
    fireEvent.scroll(thread);

    await user.click(screen.getByRole('button', { name: 'Routing' }));
    // A display:none panel reports scrollTop 0 in a real browser and fires no scroll event.
    thread.scrollTop = 0;

    await user.click(screen.getByRole('button', { name: 'Encaixar o Dispatcher aqui' }));
    expect(screen.getByTestId('dispatcher-slot-dock').contains(thread)).toBe(true);
    expect(thread.scrollTop).toBe(240);
  });
});
