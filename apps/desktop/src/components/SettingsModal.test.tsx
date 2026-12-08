import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useUiStore } from '../store/ui';
import { SettingsModal } from './SettingsModal';

describe('SettingsModal', () => {
  const invokeMock = vi.fn();

  beforeEach(() => {
    useUiStore.getState().reset();
    useUiStore.getState().setSettingsOpen(true);
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({});
    setCoreTransport({
      invoke: invokeMock,
      listen: vi.fn().mockResolvedValue(() => {}),
    });
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('saves gemini_dock.onUndock via settings.set RPC when updated', async () => {
    const user = userEvent.setup();
    render(<SettingsModal />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Gemini Dock/i)).toBeInTheDocument();

    const onUndockSelect = screen.getByLabelText(/ao desencaixar/i);
    await user.selectOptions(onUndockSelect, 'keep_behind');

    const saveButton = screen.getByRole('button', { name: /salvar/i });
    await user.click(saveButton);

    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'settings.set',
      params: {
        key: 'gemini_dock',
        value: expect.objectContaining({
          onUndock: 'keep_behind',
          autoFullscreenOnDispatch: true,
          splitPreset: 'auto',
        }),
      },
    });
    expect(useUiStore.getState().geminiDock.onUndock).toBe('keep_behind');
    expect(screen.getByText(/configurações salvas/i)).toBeInTheDocument();

    // Editing another field clears the saved banner until the user saves again.
    await user.selectOptions(onUndockSelect, 'leave_open');
    expect(screen.queryByText(/configurações salvas/i)).not.toBeInTheDocument();
  });

  it('persists the colour theme as settings.theme_name next to settings.theme', async () => {
    const user = userEvent.setup();
    render(<SettingsModal />);

    await user.selectOptions(screen.getByLabelText(/tema de cores/i), 'violet');
    await user.selectOptions(screen.getByLabelText(/^modo$/i), 'light');
    await user.click(screen.getByRole('button', { name: /salvar/i }));

    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'settings.set',
      params: { key: 'theme_name', value: 'violet' },
    });
    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'settings.set',
      params: { key: 'theme', value: 'light' },
    });
    expect(useUiStore.getState().themeName).toBe('violet');
    expect(useUiStore.getState().theme).toBe('light');
  });

  it('offers Español and persists settings.locale es, updating the store and <html lang>', async () => {
    const user = userEvent.setup();
    render(<SettingsModal />);

    await user.selectOptions(screen.getByLabelText(/idioma/i), 'es');
    // the modal previews the draft language
    expect(screen.getByRole('button', { name: /guardar cambios/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /guardar cambios/i }));

    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'settings.set',
      params: { key: 'locale', value: 'es' },
    });
    expect(useUiStore.getState().locale).toBe('es');
    expect(document.documentElement.lang).toBe('es');
  });
});
