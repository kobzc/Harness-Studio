import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiStore } from '../store/ui';
import { CommandPalette } from './CommandPalette';

describe('CommandPalette', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('opens on Ctrl+K and switches active view when a view command is selected', async () => {
    const user = userEvent.setup();
    render(<CommandPalette />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/buscar comandos/i);
    await user.type(input, 'Prompt Lab');

    const promptLabOption = screen.getByRole('option', { name: /prompt lab/i });
    await user.click(promptLabOption);

    expect(useUiStore.getState().activeView).toBe('promptlab');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('closes when pressing Escape', async () => {
    const user = userEvent.setup();
    useUiStore.getState().setCommandPaletteOpen(true);
    render(<CommandPalette />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });
});
