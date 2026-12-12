import type { ChatAnswer, DirectProvider, DispatchOption } from '@hs/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { type FakeCore, installFakeCore, renderWithQuery } from '../../workspace/test-utils';
import { ChatCentral } from './ChatCentral';

const PROJECT_ID = 'p1';
const PROVIDER_SEND = 'Enviar ao provedor';
const DIRECT_SEND = 'Enviar';

const ANSWER: ChatAnswer = {
  intent: 'changes',
  title: 'Mudanças no repositório',
  asOf: '2026-12-06T20:30:00.000Z',
  sources: ['git.status'],
  blocks: [{ kind: 'text', data: { tone: 'neutral', text: 'Nada mudou.' } }],
  suggestions: [],
} as unknown as ChatAnswer;

const OPTIONS: DispatchOption[] = [
  {
    target: {
      provider: 'codex',
      model: 'sol',
      effort: 'high',
      speed: 'standard',
      serviceTier: null,
    },
    availability: 'unverified',
    reason: 'coverage_unverified',
  },
  {
    target: {
      provider: 'codex',
      model: 'sol',
      effort: 'medium',
      speed: 'standard',
      serviceTier: null,
    },
    availability: 'unverified',
    reason: 'coverage_unverified',
  },
  {
    target: {
      provider: 'claude',
      model: 'sonnet',
      effort: null,
      speed: 'standard',
      serviceTier: null,
    },
    availability: 'blocked',
    reason: 'billing_blocked',
  },
  {
    target: {
      provider: 'antigravity',
      model: 'hydrogen',
      effort: 'low',
      speed: 'standard',
      serviceTier: null,
    },
    availability: 'warn',
    reason: 'quota_exhausted',
  },
];

const directTarget = {
  provider: 'codex',
  model: 'gpt-6-luna',
  effort: 'low',
  speed: 'standard',
  serviceTier: 'standard',
} as const;
const directProvider: DirectProvider = {
  quotaFloor: 0,
  targets: [directTarget],
  connection: {
    provider: 'codex',
    runtime: 'codex-appserver',
    version: '0.173.0',
    state: 'connected',
    auth: 'subscription',
    accountObserved: true,
    stableWorkspaceObserved: true,
    workspaceName: null,
    plan: 'Team',
    models: [{ id: 'gpt-6-luna', efforts: ['low'], tier: null }],
    ordinaryUsageAllowed: true,
    quota: [],
    observedAt: null,
    coverage: 'unverified',
  },
};
let core: FakeCore;

function setup(
  options: {
    locale?: 'pt-BR' | 'en' | 'es';
    projectId?: string | null;
    mode?: 'zero' | 'direct' | 'orchestrator';
    answer?: ChatAnswer;
    handlers?: NonNullable<Parameters<typeof installFakeCore>[0]>['handlers'];
  } = {},
) {
  useLayoutStore.getState().reset();
  useLayoutStore.getState().setDispatcherMode(options.mode ?? 'zero');
  useUiStore.getState().reset();
  useUiStore.getState().setLocale(options.locale ?? 'pt-BR');
  useUiStore.getState().setCoreStatus({ state: 'ready' });
  useUiStore
    .getState()
    .setActiveProjectId(options.projectId === undefined ? PROJECT_ID : options.projectId);
  core = installFakeCore({
    handlers: {
      'chat.ask': () => options.answer ?? ANSWER,
      'direct.providers': () => [directProvider],
      'direct.history': () => ({ conversations: [], turns: [] }),
      'dispatch.options': () => OPTIONS,
      'dispatch.preview': ({ target }) => ({
        target:
          OPTIONS.find((option) => JSON.stringify(option.target) === JSON.stringify(target)) ??
          null,
        reason: 'coverage_unverified',
        accepted: false,
        alternatives: [],
      }),
      ...options.handlers,
    },
  });
  return renderWithQuery(<ChatCentral />);
}

const modeRadio = (name: string) => screen.getByRole('radio', { name });
const composer = () => screen.getByRole('textbox', { name: 'Mensagem para o Dispatcher' });
const sendButton = (name: string | RegExp) => screen.getByRole('button', { name });

describe('Dispatcher composer: 3 modes', () => {
  afterEach(() => {
    setCoreTransport(null);
  });

  it('offers Zero-Cota (default), Direto and Orquestrador and mirrors the choice in the layout slice', async () => {
    const user = userEvent.setup();
    setup();
    const group = screen.getByRole('radiogroup', { name: 'Modo do Dispatcher' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.closest('label')?.textContent),
    ).toEqual(['Zero-Cota', 'Direto', 'Orquestrador']);
    expect(modeRadio('Zero-Cota')).toBeChecked();
    expect(useLayoutStore.getState().dispatcherMode).toBe('zero');

    await user.click(modeRadio('Direto'));
    expect(modeRadio('Direto')).toBeChecked();
    expect(useLayoutStore.getState().dispatcherMode).toBe('direct');
    await user.click(modeRadio('Orquestrador'));
    expect(useLayoutStore.getState().dispatcherMode).toBe('orchestrator');
  });

  it('starts from the mode stored in the layout slice', () => {
    setup({ mode: 'orchestrator' });
    expect(modeRadio('Orquestrador')).toBeChecked();
  });

  it('switching mode or target never sends anything', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(composer(), 'rascunho');
    await user.click(modeRadio('Direto'));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Harness' }), 'claude');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Harness' }), 'antigravity');
    expect(core.calls('direct.send')).toEqual([]);
    await user.click(modeRadio('Orquestrador'));
    await user.click(modeRadio('Zero-Cota'));
    expect(core.calls('chat.ask')).toEqual([]);
  });

  it('keeps the draft when switching modes', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(composer(), 'meu rascunho');
    await user.click(modeRadio('Direto'));
    expect(composer()).toHaveValue('meu rascunho');
    await user.click(modeRadio('Orquestrador'));
    expect(composer()).toHaveValue('meu rascunho');
    await user.click(modeRadio('Zero-Cota'));
    expect(composer()).toHaveValue('meu rascunho');
  });
});

describe('Zero-Cota mode sends for real', () => {
  afterEach(() => {
    setCoreTransport(null);
  });

  it('Ctrl+Enter sends chat.ask with projectId, text and locale, then shows the answer card', async () => {
    const user = userEvent.setup();
    setup({ locale: 'es' });
    await user.type(screen.getByRole('textbox'), '¿Qué cambió?');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(core.calls('chat.ask')).toEqual([
        { projectId: PROJECT_ID, text: '¿Qué cambió?', locale: 'es' },
      ]),
    );
    expect(await screen.findByText('Mudanças no repositório')).toBeInTheDocument();
  });

  it('a plain Enter only adds a line break and sends nothing', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(composer(), 'linha 1{Enter}linha 2');
    expect(composer()).toHaveValue('linha 1\nlinha 2');
    expect(core.calls('chat.ask')).toEqual([]);
  });

  it('shows the quick chips only in Zero-Cota', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByRole('button', { name: 'O que mudou?' })).toBeInTheDocument();
    await user.click(modeRadio('Direto'));
    expect(screen.queryByRole('button', { name: 'O que mudou?' })).not.toBeInTheDocument();
  });
});

describe('Direto mode', () => {
  afterEach(() => {
    setCoreTransport(null);
  });

  it('sends from a fresh profile without a project or a second send button', async () => {
    const user = userEvent.setup();
    setup({
      mode: 'direct',
      projectId: null,
      handlers: {
        'direct.send': () => ({ kind: 'started', conversationId: 'conversation', turnId: 'turn' }),
      },
    });
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Modelo' })).toHaveValue('gpt-6-luna'),
    );
    expect(screen.queryByRole('combobox', { name: 'Arquivos' })).not.toBeInTheDocument();
    await user.type(composer(), 'Olá{Enter}');
    await waitFor(() =>
      expect(core.calls('direct.send')).toEqual([
        {
          projectId: null,
          target: directTarget,
          files: 'none',
          prompt: 'Olá',
          conversationId: undefined,
        },
      ]),
    );
    expect(core.calls('dispatch.operation.prepare')).toEqual([]);
    expect(core.calls('routing.studio.get')).toEqual([]);
    expect(core.calls('tasks.create')).toEqual([]);
    expect(screen.queryByRole('button', { name: /confirmar/i })).not.toBeInTheDocument();
  });

  it('offers the folder as a specific permission without requiring routing or Git', async () => {
    const user = userEvent.setup();
    setup({
      mode: 'direct',
      handlers: {
        'direct.send': () => ({ kind: 'blocked', reason: 'quota_floor' }),
      },
    });
    const files = screen.getByRole('combobox', { name: 'Arquivos' });
    expect(files).toHaveValue('none');
    await user.selectOptions(files, 'write');
    await user.type(composer(), 'Edite um arquivo.');
    await user.click(sendButton(DIRECT_SEND));
    expect(await screen.findByRole('alert')).toHaveTextContent('abaixo da reserva');
    const reserve = screen.getByRole('combobox', { name: 'Reserva de cota' });
    expect(reserve).toHaveValue('0');
    await user.selectOptions(reserve, '20');
    expect(core.calls('settings.set')).toContainEqual({ key: 'direct_quota_floor', value: 20 });
    expect(core.calls('direct.send')).toMatchObject([{ projectId: PROJECT_ID, files: 'write' }]);
    expect(core.calls('dispatch.options')).toEqual([]);
    expect(composer()).toHaveValue('Edite um arquivo.');
  });

  it('keeps the prompt when the CLI offers no approved target', async () => {
    const user = userEvent.setup();
    setup({
      mode: 'direct',
      handlers: {
        'direct.providers': () => [{ ...directProvider, targets: [] }],
      },
    });
    await user.type(composer(), 'rascunho{Enter}');
    expect(sendButton(DIRECT_SEND)).toBeDisabled();
    expect(core.calls('direct.send')).toEqual([]);
    expect(composer()).toHaveValue('rascunho');
  });
});

describe('Orquestrador mode', () => {
  afterEach(() => {
    setCoreTransport(null);
  });

  it('shows manual delegation controls and quota orbs without sending from the composer', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Orquestrador'));
    expect(screen.getByRole('combobox', { name: 'Especialidade para delegar' })).toHaveValue(
      'analysis',
    );
    const peers = screen.getByRole('group', { name: 'Visível ao coordenador' });
    expect(within(peers).getAllByText('Temperatura: sem dado')).toHaveLength(3);
    expect(within(peers).getByTestId('quota-orb-codex')).toBeInTheDocument();
    expect(within(peers).getByTestId('quota-orb-antigravity')).toBeInTheDocument();
    expect(within(peers).getByTestId('quota-orb-claude')).toBeInTheDocument();
    expect(peers).toHaveAttribute('aria-disabled', 'true');

    expect(sendButton(PROVIDER_SEND)).toBeDisabled();
    await user.type(composer(), 'objetivo');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(core.calls('chat.ask')).toEqual([]);
    expect(core.calls('dispatch.operation.prepare')).toEqual([]);
  });
});

describe('Composer form hardening', () => {
  afterEach(() => {
    setCoreTransport(null);
  });

  it('Enter on a focused mode radio never submits the draft', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(composer(), 'não enviar');
    modeRadio('Zero-Cota').focus();
    await user.keyboard('{Enter}');
    expect(core.calls('chat.ask')).toEqual([]);
    expect(composer()).toHaveValue('não enviar');
  });

  it('AnswerCard suggestions are inert once the mode leaves Zero-Cota', async () => {
    const user = userEvent.setup();
    setup({
      answer: {
        ...ANSWER,
        blocks: [
          ...ANSWER.blocks,
          {
            kind: 'list',
            data: { title: 'Sugestões', items: [{ label: 'Sugestão X', prompt: 'Sugestão X' }] },
          },
        ],
      } as ChatAnswer,
    });
    await user.type(composer(), 'pergunta');
    await user.keyboard('{Control>}{Enter}{/Control}');
    const suggestionName = { name: 'Sugestão X' };
    const suggestion = await screen.findByRole('button', suggestionName);
    expect(core.calls('chat.ask')).toHaveLength(1);

    await user.click(modeRadio('Direto'));
    expect(screen.queryByRole('button', suggestionName)).not.toBeInTheDocument();
    expect(core.calls('chat.ask')).toHaveLength(1);
    expect(suggestion).toBeDefined();
  });

  it('"Limpar chat" empties the conversation after an answer', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(composer(), 'pergunta');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await screen.findByText('Mudanças no repositório');
    await user.click(screen.getByRole('button', { name: 'Limpar chat' }));
    expect(screen.queryByText('Mudanças no repositório')).toBeNull();
  });
});
