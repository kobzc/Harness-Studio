import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { installFakeCore, renderWithQuery, rpcError } from '../../workspace/test-utils';
import { useCoreBootstrap } from '../../workspace/useCoreBootstrap';
import { SettingsView } from './index';

function BootstrapProbe() {
  useCoreBootstrap();
  return null;
}

function setup(options: Parameters<typeof installFakeCore>[0] = {}) {
  const core = installFakeCore(options);
  useUiStore.getState().setCoreStatus({ state: 'ready' });
  return core;
}

describe('SettingsView', () => {
  beforeEach(() => {
    setCoreTransport(null);
    useUiStore.getState().reset();
  });

  it('renders every section, with the future items disabled and labelled', async () => {
    setup();
    renderWithQuery(<SettingsView />);
    for (const name of [
      'Aparência',
      'Idioma',
      'Indicadores',
      'Gemini Dock',
      'Cobrança',
      'Futuro',
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('region', { name: 'Atestados' })).toBeInTheDocument();

    const future = screen.getByRole('heading', { name: 'Futuro' }).closest('section');
    const items = within(future as HTMLElement).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item).toHaveAttribute('aria-disabled', 'true');
    }
    expect(within(items[0] as HTMLElement).getByText(/Routing Studio v1/)).toBeInTheDocument();
    expect(
      within(items[0] as HTMLElement).getByText('Indisponível nesta fase · v0.3'),
    ).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText(/Sessões reais/)).toBeInTheDocument();
    expect(
      within(items[1] as HTMLElement).getByText('Indisponível nesta fase · v0.2'),
    ).toBeInTheDocument();
  });

  it('shows native Gemini controls and the observed quota disclaimer', () => {
    setup();
    renderWithQuery(<SettingsView />);
    expect(screen.getByRole('button', { name: 'Encaixar Gemini' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Captura global/ })).toBeDisabled();
    expect(
      screen.getByText(/Aviso: a separação de cota .*sem garantia contratual/i),
    ).toBeInTheDocument();
  });

  it('offers the three themes with swatches painted by the theme itself', async () => {
    setup();
    const { container } = renderWithQuery(<SettingsView />);
    expect(screen.getByRole('radio', { name: 'Midnight' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Midnight Violet' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Neon Abyss' })).toBeInTheDocument();
    for (const name of ['midnight', 'violet', 'neon']) {
      expect(container.querySelector(`[data-theme-name="${name}"]`)).not.toBeNull();
    }
  });

  it('applies and persists theme, mode, locale and orb mode immediately', async () => {
    const user = userEvent.setup();
    const core = setup();
    renderWithQuery(<SettingsView />);

    await user.click(screen.getByRole('radio', { name: 'Midnight Violet' }));
    expect(useUiStore.getState().themeName).toBe('violet');
    await user.click(screen.getByRole('radio', { name: 'Claro' }));
    expect(useUiStore.getState().theme).toBe('light');
    await user.click(screen.getByRole('radio', { name: 'Com percentual' }));
    expect(useUiStore.getState().quotaOrbMode).toBe('percent');
    await user.click(screen.getByRole('radio', { name: 'English' }));
    expect(useUiStore.getState().locale).toBe('en');
    expect(await screen.findByRole('heading', { name: 'Appearance' })).toBeInTheDocument();

    await waitFor(() => expect(core.calls('settings.set')).toHaveLength(4));
    expect(core.settings.get('theme_name')).toBe('violet');
    expect(core.settings.get('theme')).toBe('light');
    expect(core.settings.get('quota_orb_mode')).toBe('percent');
    expect(core.settings.get('locale')).toBe('en');
  });

  it('persists every Gemini Dock change as the whole settings object', async () => {
    const user = userEvent.setup();
    const core = setup();
    renderWithQuery(<SettingsView />);
    await user.selectOptions(screen.getByLabelText(/ao desencaixar/i), 'keep_behind');
    await user.click(screen.getByLabelText(/tela cheia automática/i));
    await waitFor(() => expect(core.calls('settings.set')).toHaveLength(2));
    expect(core.settings.get('gemini_dock')).toMatchObject({
      onUndock: 'keep_behind',
      autoFullscreenOnDispatch: false,
      splitPreset: 'auto',
    });
    expect(useUiStore.getState().geminiDock.onUndock).toBe('keep_behind');
  });

  it('reverts the control and shows a translated inline error when settings.set fails', async () => {
    const user = userEvent.setup();
    setup({
      handlers: {
        'settings.set': () => {
          throw rpcError('E_INTERNAL', 'disk full');
        },
      },
    });
    renderWithQuery(<SettingsView />);

    await user.click(screen.getByRole('radio', { name: 'Neon Abyss' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível salvar esta configuração. A alteração foi desfeita.',
    );
    expect(useUiStore.getState().themeName).toBe('midnight');
    expect(screen.getByRole('radio', { name: 'Midnight' })).toBeChecked();
  });

  it('fixes the swallowed orb-mode failure: revert plus an inline error in Indicadores', async () => {
    const user = userEvent.setup();
    setup({
      handlers: {
        'settings.set': () => {
          throw rpcError('E_INTERNAL', 'disk full');
        },
      },
    });
    renderWithQuery(<SettingsView />);

    await user.click(screen.getByRole('radio', { name: 'Com percentual' }));
    const section = screen.getByRole('heading', { name: 'Indicadores' }).closest('section');
    expect(await within(section as HTMLElement).findByRole('alert')).toBeInTheDocument();
    expect(useUiStore.getState().quotaOrbMode).toBe('compact');
    expect(screen.getByRole('radio', { name: 'Só círculos' })).toBeChecked();
  });

  it('shows the billing guard read-only, blocked by default', async () => {
    setup();
    renderWithQuery(<SettingsView />);
    expect(await screen.findByText('Bloqueada (padrão)')).toBeInTheDocument();
    const section = screen.getByRole('heading', { name: 'Cobrança' }).closest('section');
    expect(within(section as HTMLElement).queryAllByRole('radio')).toHaveLength(0);
    expect(within(section as HTMLElement).queryAllByRole('checkbox')).toHaveLength(0);
    expect(within(section as HTMLElement).queryAllByRole('button')).toHaveLength(0);
    expect(within(section as HTMLElement).getByText(/somente leitura/i)).toBeInTheDocument();
  });

  it('shows the guard as allowed only when the core says so', async () => {
    setup({ settings: { allow_additional_billing: true } });
    renderWithQuery(<SettingsView />);
    expect(await screen.findByText('Permitida')).toBeInTheDocument();
  });

  it('re-applies the saved preferences when the store restarts', async () => {
    const user = userEvent.setup();
    const core = setup();
    const first = renderWithQuery(<SettingsView />);
    await user.click(screen.getByRole('radio', { name: 'Neon Abyss' }));
    await user.click(screen.getByRole('radio', { name: 'Com percentual' }));
    await waitFor(() => expect(core.calls('settings.set')).toHaveLength(2));
    first.unmount();

    useUiStore.getState().reset();
    expect(useUiStore.getState().themeName).toBe('midnight');
    renderWithQuery(<BootstrapProbe />);
    await waitFor(() => expect(useUiStore.getState().themeName).toBe('neon'));
    expect(useUiStore.getState().quotaOrbMode).toBe('percent');
  });
});
