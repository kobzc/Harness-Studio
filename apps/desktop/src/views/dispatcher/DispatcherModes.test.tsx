import type { CapabilityRow, ChatAnswer } from '@hs/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { type FakeCore, installFakeCore, renderWithQuery } from '../../workspace/test-utils';
import { ChatCentral } from './ChatCentral';

const PROJECT_ID = 'p1';
const UNAVAILABLE = 'Indisponível nesta fase · v0.2';

const ANSWER: ChatAnswer = {
  intent: 'changes',
  title: 'Mudanças no repositório',
  asOf: '2026-12-06T20:30:00.000Z',
  sources: ['git.status'],
  blocks: [{ kind: 'text', data: { tone: 'neutral', text: 'Nada mudou.' } }],
  suggestions: [],
} as unknown as ChatAnswer;

function capability(
  providerId: CapabilityRow['providerId'],
  name: CapabilityRow['name'],
  state: CapabilityRow['state'],
  note?: string,
): CapabilityRow {
  return {
    providerId,
    runtimeId: providerId === 'codex' ? 'codex-appserver' : 'claude-streamjson',
    name,
    state,
    source: 'probe',
    probedAt: '2026-12-04T22:00:00Z',
    cliVersion: '1.0.0',
    ...(note !== undefined ? { note } : {}),
  };
}

const CAPABILITIES: CapabilityRow[] = [
  capability('codex', 'modelSelection', 'supported', 'model/list returns visible models'),
  capability('codex', 'reasoningEffort', 'supported', 'supportedReasoningEfforts reported'),
  capability('claude', 'modelSelection', 'supported'),
  capability('claude', 'reasoningEffort', 'unsupported', 'no effort flag in this runtime'),
  capability('antigravity', 'modelSelection', 'temporarily_unavailable', 'agy offline for now'),
];

let core: FakeCore;

function setup(
  options: {
    locale?: 'pt-BR' | 'en' | 'es';
    mode?: 'zero' | 'direct' | 'orchestrator';
    answer?: ChatAnswer;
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
      'capabilities.list': () => CAPABILITIES,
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
    await user.click(screen.getByRole('radio', { name: 'Claude Code' }));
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

  it('disables sending with the phase label, explains why, and Ctrl+Enter does nothing', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Direto'));
    await user.type(composer(), 'faça algo');
    const send = sendButton(UNAVAILABLE);
    expect(send).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(
      'O modo Direto abre uma sessão real de agente, que chega na v0.2. Nada é enviado nesta fase.',
    );
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(core.calls('chat.ask')).toEqual([]);
    expect(composer()).toHaveValue('faça algo');
  });

  it('shows "Nova sessão (padrão) ▸ Retomar…" disabled with the ADR-0021 explanation', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Direto'));
    const resume = screen.getByRole('button', { name: /Nova sessão \(padrão\) ▸ Retomar…/ });
    expect(resume).toBeDisabled();
    expect(
      screen.getByText(/Retomar é sempre uma escolha explícita e chega junto com as sessões reais/),
    ).toBeInTheDocument();
    expect(resume).toHaveAccessibleDescription(
      /Indisponível nesta fase · v0\.2.*Retomar é sempre uma escolha explícita/s,
    );
  });

  it('lists the 3 harnesses and reads model and effort availability from capabilities.list', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Direto'));
    expect(screen.getByRole('radio', { name: 'Codex CLI' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Antigravity' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Claude Code' })).toBeInTheDocument();

    expect(await screen.findByText('Seleção de modelo: disponível')).toBeInTheDocument();
    expect(screen.getByText('Esforço de raciocínio: disponível')).toBeInTheDocument();
    expect(screen.getByText('model/list returns visible models')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Modelo' })).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Esforço' })).toBeEnabled();

    await user.click(screen.getByRole('radio', { name: 'Claude Code' }));
    expect(screen.getByText('Esforço de raciocínio: não suportado')).toBeInTheDocument();
    expect(screen.getByText('no effort flag in this runtime')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Esforço' })).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: 'Antigravity' }));
    expect(screen.getByText('Seleção de modelo: temporariamente indisponível')).toBeInTheDocument();
    expect(screen.getByText('agy offline for now')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Modelo' })).toBeDisabled();
    // The core carries no capability row for Antigravity's effort: said plainly, never invented.
    expect(screen.getByText('Esforço de raciocínio: sem dados de capacidade')).toBeInTheDocument();
  });

  it('never invents model or effort names: the only option is the harness default', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Direto'));
    await screen.findByText('Seleção de modelo: disponível');
    const model = screen.getByRole('combobox', { name: 'Modelo' });
    expect(
      within(model)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Padrão do harness']);
    const effort = screen.getByRole('combobox', { name: 'Esforço' });
    expect(
      within(effort)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Padrão do harness']);
  });
});

describe('Orquestrador mode', () => {
  afterEach(() => {
    setCoreTransport(null);
  });

  it('shows an honest empty plan, a disabled peers strip with real quota orbs, and no send', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(modeRadio('Orquestrador'));
    expect(
      screen.getByText('O plano e o que o coordenador enxerga chegam na v0.2'),
    ).toBeInTheDocument();
    const peers = screen.getByRole('group', { name: 'Visível ao coordenador' });
    expect(within(peers).getAllByText('Temperatura: sem dado')).toHaveLength(3);
    expect(within(peers).getByTestId('quota-orb-codex')).toBeInTheDocument();
    expect(within(peers).getByTestId('quota-orb-antigravity')).toBeInTheDocument();
    expect(within(peers).getByTestId('quota-orb-claude')).toBeInTheDocument();
    expect(peers).toHaveAttribute('aria-disabled', 'true');

    expect(sendButton(UNAVAILABLE)).toBeDisabled();
    await user.type(composer(), 'objetivo');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(core.calls('chat.ask')).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent(
      /O Orquestrador delega para sessões reais/,
    );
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
