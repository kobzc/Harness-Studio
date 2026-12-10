import type { ChatAnswer } from '@hs/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { renderWithQuery } from '../../workspace/test-utils';
import { ChatCentral } from './ChatCentral';

describe('ChatCentral (Camada 0 zero-quota UI)', () => {
  const projectId = 'proj-chat-1';
  const invokeMock = vi.fn();

  beforeEach(() => {
    useLayoutStore.getState().reset();
    useUiStore.getState().reset();
    useUiStore.getState().setLocale('pt-BR');
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId(projectId);

    invokeMock.mockReset();
    setCoreTransport({
      invoke: invokeMock,
      listen: async () => () => {},
    });
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('shows empty project notice when no active project is selected', () => {
    useUiStore.getState().setActiveProjectId(null);
    renderWithQuery(<ChatCentral />);

    expect(screen.getByText(/Camada 0 · Determinístico · 0 tokens/i)).toBeInTheDocument();
    expect(screen.getByText(/Abra uma pasta de projeto/i)).toBeInTheDocument();
    expect(screen.queryByText(/barra lateral/i)).not.toBeInTheDocument();
  });

  it('core stopped: shows a core-unavailable state with a restart action, not the project notice (QA-D)', async () => {
    useUiStore.getState().setActiveProjectId(null);
    useUiStore.getState().setCoreStatus({ state: 'crashed', detail: 'restarts_exhausted' });
    invokeMock.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithQuery(<ChatCentral />);

    const panel = screen.getByTestId('chat-core-unavailable');
    expect(panel).toHaveTextContent('O core local do Harness não está em execução');
    expect(panel).toHaveTextContent('rodapé');
    expect(screen.queryByText(/Abra uma pasta de projeto/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/barra lateral/i)).not.toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Reiniciar core' }));
    expect(invokeMock.mock.calls.map(([command]) => command)).toContain('core_restart');
  });

  it('core starting: shows a neutral starting note instead of the composer', () => {
    useUiStore.getState().setCoreStatus({ state: 'starting' });
    renderWithQuery(<ChatCentral />);

    const panel = screen.getByTestId('chat-core-starting');
    expect(panel).toHaveTextContent('O core local está iniciando');
    expect(panel).toHaveAttribute('role', 'status');
    expect(screen.queryByTestId('chat-core-unavailable')).not.toBeInTheDocument();
  });

  it('submits chat.ask when clicking a QuickChip and renders AnswerCard with asOf, sources, table, and stale warning', async () => {
    const user = userEvent.setup();
    const validatedAnswer: ChatAnswer = {
      intent: 'validated',
      title: 'Estado de verificação (SHA-bound)',
      asOf: '2026-12-06T20:30:00.000Z',
      sources: ['verification_runs', 'git.head', 'git.treeStateHash'],
      blocks: [
        {
          kind: 'text',
          data: {
            tone: 'warning',
            text: 'Aviso (stale): HEAD atual (bbbbbbb) difere do HEAD da última verificação (aaaaaaa).',
          },
        },
        {
          kind: 'table',
          data: {
            headers: ['Etapa', 'Status', 'Duração'],
            rows: [['typecheck', 'passed', '120 ms']],
          },
        },
        {
          kind: 'link',
          data: {
            label: 'Abrir Tarefas SDD',
            view: 'tasks',
          },
        },
      ],
    };

    invokeMock.mockResolvedValueOnce(validatedAnswer);

    renderWithQuery(<ChatCentral />);

    await user.click(screen.getByRole('button', { name: 'O que foi validado?' }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('core_call', {
        method: 'chat.ask',
        params: {
          projectId,
          text: 'O que foi validado?',
          locale: 'pt-BR',
        },
      });
    });

    expect(await screen.findByText('Estado de verificação (SHA-bound)')).toBeInTheDocument();
    expect(screen.getByText(/Aviso \(stale\): HEAD atual/i)).toBeInTheDocument();
    expect(screen.getByText('typecheck')).toBeInTheDocument();
    expect(screen.getByText('verification_runs')).toBeInTheDocument();
    expect(screen.getByText('git.head')).toBeInTheDocument();
    expect(screen.getByTestId('chat-answer-asof')).toHaveAttribute(
      'title',
      '2026-12-06T20:30:00.000Z',
    );

    // Clicking the link block opens the Tasks and reports tab in the workspace
    await user.click(screen.getByRole('button', { name: /Abrir Tarefas SDD/i }));
    expect(useLayoutStore.getState().editor.activeTabId).toBe('report');
  });

  it('triggers a follow-up chat.ask when clicking a suggested chip inside an unknown answer', async () => {
    const user = userEvent.setup();

    const unknownAnswer: ChatAnswer = {
      intent: 'unknown',
      title: 'Consulta fora da Camada 0 (0 tokens)',
      asOf: '2026-12-06T20:31:00.000Z',
      sources: ['chat.l0.intents'],
      blocks: [
        {
          kind: 'text',
          data: {
            tone: 'info',
            text: 'A Camada 0 é determinística (0 tokens, sem chamada de LLM).',
          },
        },
        {
          kind: 'list',
          data: {
            title: 'Sugestões rápidas',
            items: [
              { label: 'Quanto tenho disponível?', prompt: 'Quanto tenho disponível?' },
              { label: 'O que mudou?', prompt: 'O que mudou?' },
            ],
          },
        },
      ],
    };

    const changesAnswer: ChatAnswer = {
      intent: 'changes',
      title: 'Mudanças no repositório',
      asOf: '2026-12-06T20:31:05.000Z',
      sources: ['git.status', 'git.head'],
      blocks: [
        {
          kind: 'text',
          data: { tone: 'success', text: 'Árvore de trabalho limpa.' },
        },
      ],
    };

    invokeMock.mockResolvedValueOnce(unknownAnswer).mockResolvedValueOnce(changesAnswer);

    renderWithQuery(<ChatCentral />);

    const input = screen.getByPlaceholderText(/Pergunte sobre cotas, mudanças, verificação/i);
    await user.type(input, 'explique física quântica');
    await user.keyboard('{Control>}{Enter}{/Control}');

    expect(await screen.findByText('Consulta fora da Camada 0 (0 tokens)')).toBeInTheDocument();
    expect(screen.getByText('chat.l0.intents')).toBeInTheDocument();

    const suggestionButtons = screen.getAllByRole('button', { name: 'O que mudou?' });
    // Click the suggestion button inside the unknown answer card (last one in DOM)
    const cardSuggestion = suggestionButtons[suggestionButtons.length - 1];
    expect(cardSuggestion).toBeDefined();
    if (cardSuggestion) {
      await user.click(cardSuggestion);
    }

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledTimes(2);
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'core_call', {
      method: 'chat.ask',
      params: {
        projectId,
        text: 'O que mudou?',
        locale: 'pt-BR',
      },
    });
    expect(await screen.findByText('Mudanças no repositório')).toBeInTheDocument();
  });

  it('unlocks UI immediately when switching activeProjectId mid-request and ignores late responses from the old project', async () => {
    const user = userEvent.setup();
    let resolveStaleRequest: ((value: ChatAnswer) => void) | null = null;

    invokeMock.mockImplementationOnce(
      () =>
        new Promise<ChatAnswer>((resolve) => {
          resolveStaleRequest = resolve;
        }),
    );

    renderWithQuery(<ChatCentral />);

    // Start an in-flight query on proj-chat-1
    await user.click(screen.getByRole('button', { name: 'O que mudou?' }));

    const quickChip = screen.getByRole('button', { name: 'O que mudou?' });
    expect(quickChip).toBeDisabled();

    // Switch active project while the first request is still pending
    act(() => {
      useUiStore.getState().setActiveProjectId('proj-chat-2');
    });

    // New project UI must be unlocked immediately (isSubmitting reset) and thread cleared
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'O que mudou?' })).toBeEnabled();
    });
    expect(screen.queryByText(/Consultando/i)).not.toBeInTheDocument();

    // Resolve the stale project's request late — it must be ignored completely
    const staleAnswer: ChatAnswer = {
      intent: 'changes',
      title: 'Resposta obsoleta do projeto 1',
      asOf: '2026-12-06T20:40:00.000Z',
      sources: ['git.status'],
      blocks: [{ kind: 'text', data: { text: 'Não deve aparecer no projeto 2' } }],
    };
    await act(async () => {
      resolveStaleRequest?.(staleAnswer);
      await Promise.resolve();
    });

    expect(screen.queryByText('Resposta obsoleta do projeto 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Não deve aparecer no projeto 2')).not.toBeInTheDocument();

    // Submitting a fresh query on proj-chat-2 works cleanly
    const freshAnswer: ChatAnswer = {
      intent: 'quota',
      title: 'Cotas do projeto 2',
      asOf: '2026-12-06T20:41:00.000Z',
      sources: ['quota.list'],
      blocks: [{ kind: 'text', data: { text: 'Tudo ok no projeto 2' } }],
    };
    invokeMock.mockResolvedValueOnce(freshAnswer);

    await user.click(screen.getByRole('button', { name: 'Quanto tenho disponível?' }));
    expect(await screen.findByText('Cotas do projeto 2')).toBeInTheDocument();
    expect(invokeMock).toHaveBeenLastCalledWith('core_call', {
      method: 'chat.ask',
      params: {
        projectId: 'proj-chat-2',
        text: 'Quanto tenho disponível?',
        locale: 'pt-BR',
      },
    });
  });

  it('renders an accessible alert banner when chat.ask rejects', async () => {
    const user = userEvent.setup();
    invokeMock.mockRejectedValueOnce(new Error('PROJECT_NOT_FOUND: missing workspace'));

    renderWithQuery(<ChatCentral />);

    await user.click(screen.getByRole('button', { name: 'O que mudou?' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/PROJECT_NOT_FOUND: missing workspace/i);
  });

  it('localizes chips and sends the locale to chat.ask, switching language without remounting', async () => {
    const user = userEvent.setup();
    invokeMock.mockResolvedValue({
      intent: 'errors',
      title: 'Errores y fallos recientes',
      asOf: '2026-12-06T20:41:00.000Z',
      sources: ['script_runs'],
      blocks: [{ kind: 'text', data: { text: 'Sin errores' } }],
    } satisfies ChatAnswer);

    renderWithQuery(<ChatCentral />);
    const title = screen.getByRole('heading', { level: 1 });
    expect(title).toHaveTextContent('Chat Central');

    act(() => useUiStore.getState().setLocale('es'));
    expect(screen.getByRole('heading', { level: 1 })).toBe(title);
    expect(screen.getByText('Consultas rápidas (0 tokens)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Errores recientes' }));
    expect(invokeMock).toHaveBeenLastCalledWith('core_call', {
      method: 'chat.ask',
      params: { projectId, text: '¿Qué errores ocurrieron?', locale: 'es' },
    });

    act(() => useUiStore.getState().setLocale('en'));
    expect(screen.getByRole('button', { name: 'Recent errors' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toBe(title);
  });
});
