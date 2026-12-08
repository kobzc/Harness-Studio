import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../lib/core';
import { useUiStore } from '../store/ui';
import { SettingsPanel } from './SettingsPanel';

describe('SettingsPanel', () => {
  const invokeMock = vi.fn();

  beforeEach(() => {
    useUiStore.getState().reset();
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
    render(<SettingsPanel />);

    expect(screen.getByRole('region', { name: 'Configurações' })).toBeInTheDocument();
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
    render(<SettingsPanel />);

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
    render(<SettingsPanel />);

    await user.selectOptions(screen.getByLabelText(/idioma/i), 'es');
    // the panel previews the draft language
    expect(screen.getByRole('button', { name: /guardar cambios/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /guardar cambios/i }));

    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'settings.set',
      params: { key: 'locale', value: 'es' },
    });
    expect(useUiStore.getState().locale).toBe('es');
    expect(document.documentElement.lang).toBe('es');
  });

  it('follows persisted values that arrive after mount until the user edits a field', () => {
    render(<SettingsPanel />);
    expect(screen.getByLabelText(/tema de cores/i)).toHaveValue('midnight');
    act(() => useUiStore.getState().setThemeName('violet'));
    expect(screen.getByLabelText(/tema de cores/i)).toHaveValue('violet');
  });

  it('renders a close action only when hosted with onClose', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<SettingsPanel onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
