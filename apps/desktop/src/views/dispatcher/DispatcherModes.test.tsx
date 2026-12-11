import type { ChatAnswer, DispatchOption } from '@hs/protocol';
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

let core: FakeCore;

function setup(
  options: {
    locale?: 'pt-BR' | 'en' | 'es';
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
  useUiStore.getState().setActiveProjectId(PROJECT_ID);
  core = installFakeCore({
    handlers: {
      'chat.ask': () => options.answer ?? ANSWER,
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
    await user.click(await screen.findByRole('radio', { name: 'Claude Code' }));
    await user.click(screen.getByRole('radio', { name: 'Antigravity' }));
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

  it('prepares from the composer and invokes the separate native confirmation only on explicit click', async () => {
    const user = userEvent.setup();
    setup({
      mode: 'direct',
      handlers: {
        'operations.list': () => [],
        'dispatch.operation.prepare': (input) => ({
          ...input,
          id: 'proposal',
          taskId: 'new-task',
          role: 'implementation',
          authorization: 'requires_confirmation',
        }),
        'dispatch.operation.confirm': () => ({
          id: 'op_test',
          projectId: PROJECT_ID,
          taskId: 'new-task',
          sessionId: 'session',
          provider: 'codex',
          model: 'sol',
          status: 'starting',
          conversationId: 'op_test',
        }),
      },
    });
    await screen.findByRole('radio', { name: 'Codex CLI' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Modelo' }), 'sol');
    const efforts = screen.getByRole('combobox', { name: 'Esforço' });
    await user.selectOptions(
      efforts,
      within(efforts).getByRole('option', { name: 'high · Não verificado' }),
    );
    await user.type(composer(), 'Leia o arquivo.');
    await user.click(sendButton(PROVIDER_SEND));
    await waitFor(() =>
      expect(core.calls('dispatch.operation.prepare')).toMatchObject([
        { projectId: PROJECT_ID, prompt: 'Leia o arquivo.', access: 'read_only' },
      ]),
    );
    expect(core.calls('dispatch.operation.confirm')).toEqual([]);
    const confirm = await screen.findByRole('button', { name: /confirmar/i });
    await user.click(confirm);
    await waitFor(() =>
      expect(core.calls('dispatch.operation.confirm')).toEqual([
        { projectId: PROJECT_ID, proposalId: 'proposal' },
      ]),
    );
  });

  it('waits for an explicit target before preparing a turn', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Direto'));
    await user.type(composer(), 'faça algo');
    const send = sendButton(PROVIDER_SEND);
    expect(send).toBeDisabled();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(core.calls('chat.ask')).toEqual([]);
    expect(composer()).toHaveValue('faça algo');
  });

  it('starts with a new session while there are no eligible checkpoints', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Direto'));
    const resume = screen.getByRole('combobox', { name: /Nova sessão \(padrão\) ▸ Retomar…/ });
    expect(resume).toBeDisabled();
    expect(resume).toHaveValue('');
  });

  it('previews the exact model and effort selected, and never sends the draft', async () => {
    const user = userEvent.setup();
    setup({ mode: 'direct' });
    expect(await screen.findByRole('radio', { name: 'Codex CLI' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Antigravity' })).toBeInTheDocument();
    const model = screen.getByRole('combobox', { name: 'Modelo' });
    await user.selectOptions(model, 'sol');
    const effort = screen.getByRole('combobox', { name: 'Esforço' });
    expect(
      within(effort).getByRole('option', { name: 'medium · Não verificado' }),
    ).toBeInTheDocument();
    await user.selectOptions(
      effort,
      within(effort).getByRole('option', { name: 'high · Não verificado' }),
    );
    expect(
      await screen.findByText(
        'A cobertura da conta e do workspace atuais ainda não foi verificada.',
      ),
    ).toBeInTheDocument();
    expect(core.calls('dispatch.preview')).toEqual([
      { projectId: PROJECT_ID, taskClass: 'N1', scope: 'localized', target: OPTIONS[0]?.target },
    ]);
    expect(core.calls('chat.ask')).toEqual([]);
    await user.click(screen.getByRole('radio', { name: 'Claude Code' }));
    expect(model).toHaveValue('');
    expect(effort).toBeDisabled();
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
    const inert = screen.getByRole('button', suggestionName);
    expect(inert).toBeDisabled();
    await user.click(inert);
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
