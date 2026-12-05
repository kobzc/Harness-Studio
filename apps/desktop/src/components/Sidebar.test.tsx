import type { Project } from '@hs/protocol';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore, VIEW_IDS } from '../store/ui';
import { Sidebar } from './Sidebar';

const SAMPLE_PROJECTS: Project[] = [
  {
    id: 'proj_1',
    name: 'Harness Studio',
    rootPath: 'C:\\Users\\Dev\\Harness Studio',
    allowedProviders: ['codex', 'claude'],
    createdAt: '2026-12-05T00:00:00Z',
  },
  {
    id: 'proj_2',
    name: 'Relatórios',
    rootPath: 'C:\\Users\\Dev\\Relatórios de planejamento',
    allowedProviders: ['codex'],
    createdAt: '2026-12-05T00:00:00Z',
  },
];

describe('Sidebar', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('renders all 7 navigation views and switches active view on click', async () => {
    const user = userEvent.setup();
    render(<Sidebar projects={SAMPLE_PROJECTS} />);

    const navItems = screen
      .getAllByRole('button', { name: /./ })
      .filter((btn) => btn.hasAttribute('data-view-id'));
    expect(navItems).toHaveLength(VIEW_IDS.length);
    expect(navItems).toHaveLength(7);

    const routingButton = screen.getByTestId('nav-item-routing');
    await user.click(routingButton);
    expect(useUiStore.getState().activeView).toBe('routing');
  });

  it('collapses programmatically to a 56px rail for Docked Compact Mode', () => {
    render(<Sidebar projects={SAMPLE_PROJECTS} />);
    const sidebar = screen.getByTestId('sidebar');
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');

    act(() => {
      useUiStore.getState().setSidebarCollapsed(true);
    });

    expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    expect(sidebar.style.width).toBe('56px');
  });

  it('renders project selector and notifies when active project changes', async () => {
    const user = userEvent.setup();
    const onSelectProject = vi.fn();
    useUiStore.getState().setActiveProjectId('proj_1');

    render(<Sidebar projects={SAMPLE_PROJECTS} onSelectProject={onSelectProject} />);
    const select = screen.getByLabelText(/projeto ativo/i);
    await user.selectOptions(select, 'proj_2');

    expect(onSelectProject).toHaveBeenCalledWith('proj_2');
  });
});
