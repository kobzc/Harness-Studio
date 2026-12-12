import type { SpecItemStatus, Task, VerifyResult } from '@hs/protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CoreNotificationPayload, setCoreTransport } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { TasksView } from './TasksView';

function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return {
    client,
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
  };
}

describe('TasksView', () => {
  const projectId = 'proj-1';
  const existingTask: Task = {
    id: 'task-1',
    projectId,
    title: 'Implementar report.build',
    class: 'N1',
    status: 'open',
    specRef: 'AC-1',
    baseSha: '1111111111111111111111111111111111111111',
    baselineChanges: [
      { path: 'README.md', kind: 'modified', added: 2, removed: 0, lastAgent: null },
    ],
    createdAt: '2026-12-06T10:00:00.000Z',
    updatedAt: '2026-12-06T10:00:00.000Z',
  };

  let specItems: SpecItemStatus[];
  let tasks: Task[];
  let notificationHandler: ((payload: CoreNotificationPayload) => void) | null = null;
  let resolveVerifyRun: ((result: VerifyResult) => void) | null = null;

  const invokeMock = vi.fn();

  beforeEach(() => {
    useUiStore.getState().reset();
    useUiStore.getState().setLocale('pt-BR');
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId(projectId);

    tasks = [existingTask];
    specItems = [
      {
        id: 'AC-1',
        text: 'Gerar relatório determinístico',
        checked: true,
        file: 'SPEC.md',
        line: 10,
        idStable: true,
        status: 'done_unverified',
      },
    ];
    notificationHandler = null;
    resolveVerifyRun = null;

    invokeMock.mockReset();
    invokeMock.mockImplementation(
      async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (command !== 'core_call' || !args) {
          return {};
        }
        switch (args.method) {
          case 'projects.list':
            return [];
          case 'tasks.list':
            return [...tasks];
          case 'runs.list':
            return [];
          case 'verify.latest':
            return null;
          case 'spec.status':
            return [...specItems];
          case 'tasks.create': {
            const created: Task = {
              id: `task-${tasks.length + 1}`,
              projectId,
              title: String(args.params.title),
              class: (args.params.class as Task['class']) ?? null,
              status: 'open',
              specRef: (args.params.specRef as string | undefined) ?? null,
              baseSha: '2222222222222222222222222222222222222222',
              baselineChanges: [],
              createdAt: '2026-12-06T11:00:00.000Z',
              updatedAt: '2026-12-06T11:00:00.000Z',
            };
            tasks = [created, ...tasks];
            return created;
          }
          case 'verify.run':
            return new Promise<VerifyResult>((resolve) => {
              resolveVerifyRun = resolve;
            });
          case 'report.build':
            return {
              markdown: '# Relatório da Tarefa: Implementar report.build\n\nTudo certo.',
              json: {
                verificationStale: false,
                summaryOverTarget: false,
                summaryTokenCount: 4,
                summaryTokenTarget: 120,
              },
            };
          default:
            return {};
        }
      },
    );

    setCoreTransport({
      invoke: invokeMock,
      listen: async (event, handler) => {
        if (event === 'core://notification') {
          notificationHandler = handler as (payload: CoreNotificationPayload) => void;
        }
        return () => {
          notificationHandler = null;
        };
      },
    });
  });

  afterEach(() => {
    setCoreTransport(null);
  });

  it('creates a task, renders live verify.progress updates during verify.run, and builds report via ReportView', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<TasksView />);

    // Initial task list and SpecStatusList ("marcado sem evidência") appear
    expect(await screen.findByText('Implementar report.build')).toBeInTheDocument();
    expect(screen.getByText('marcado sem evidência')).toBeInTheDocument();

    // Create a new task
    const titleInput = screen.getByLabelText(/título da tarefa/i);
    await user.type(titleInput, 'Validar pipeline SDD');
    await user.click(screen.getByRole('button', { name: /criar tarefa/i }));

    expect(
      await screen.findByRole('heading', { name: 'Validar pipeline SDD' }),
    ).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'tasks.create',
      params: expect.objectContaining({
        projectId,
        title: 'Validar pipeline SDD',
      }),
    });

    // Select the first task and trigger verify.run
    await user.click(screen.getByRole('button', { name: /Implementar report\.build/i }));
    expect(screen.getByText('README.md')).toBeInTheDocument();

    const verifyButton = screen.getByRole('button', { name: /executar verificação/i });
    await user.click(verifyButton);

    await waitFor(() => {
      expect(resolveVerifyRun).not.toBeNull();
    });

    // Emit live verify.progress notifications
    act(() => {
      notificationHandler?.({
        method: 'verify.progress',
        params: {
          projectId,
          taskId: 'task-1',
          stepId: 'typecheck',
          status: 'running',
        },
      });
    });

    expect(await screen.findByTestId('verify-step-typecheck')).toHaveTextContent(/typecheck/i);
    expect(screen.getByTestId('verify-step-typecheck')).toHaveTextContent(/executando|running/i);

    act(() => {
      notificationHandler?.({
        method: 'verify.progress',
        params: {
          projectId,
          taskId: 'task-1',
          stepId: 'typecheck',
          status: 'passed',
        },
      });
      notificationHandler?.({
        method: 'verify.progress',
        params: {
          projectId,
          taskId: 'task-1',
          stepId: 'unit',
          status: 'running',
        },
      });
    });

    expect(screen.getByTestId('verify-step-typecheck')).toHaveTextContent(/passou|passed/i);
    expect(screen.getByTestId('verify-step-unit')).toHaveTextContent(/executando|running/i);

    // Complete verify.run and confirm spec.status refreshes to done_verified
    const firstSpec = specItems[0];
    if (!firstSpec) {
      throw new Error('Expected initial spec item');
    }
    specItems = [
      {
        ...firstSpec,
        status: 'done_verified',
        evidence: {
          runId: 'run-99',
          headSha: '2222222222222222222222222222222222222222',
          at: '2026-12-06T12:05:00.000Z',
        },
      },
    ];

    act(() => {
      notificationHandler?.({
        method: 'verify.progress',
        params: {
          projectId,
          taskId: 'task-1',
          stepId: 'unit',
          status: 'passed',
        },
      });
      resolveVerifyRun?.({
        headSha: '2222222222222222222222222222222222222222',
        treeStateHash: 'aaaa',
        treeStateHashAfter: 'aaaa',
        status: 'passed',
        steps: [
          { id: 'typecheck', status: 'passed', exitCode: 0, ms: 100, tail: '', rawRef: 'raw/tc' },
          { id: 'unit', status: 'passed', exitCode: 0, ms: 200, tail: '', rawRef: 'raw/unit' },
        ],
        untracked: [],
        skipped: [],
        startedAt: '2026-12-06T12:04:00.000Z',
        endedAt: '2026-12-06T12:05:00.000Z',
      });
    });

    await waitFor(() => {
      expect(screen.queryByText('marcado sem evidência')).not.toBeInTheDocument();
    });

    // Trigger ReportView build
    await user.click(screen.getByRole('button', { name: /gerar relatório/i }));
    expect(await screen.findByText(/Tudo certo\./)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('core_call', {
      method: 'report.build',
      params: expect.objectContaining({
        projectId,
        taskId: 'task-1',
      }),
    });
  });

  it('renders clean empty state when no active project is selected', () => {
    useUiStore.getState().setActiveProjectId(null);
    renderWithQueryClient(<TasksView />);

    expect(screen.getByText(/selecione ou adicione um projeto/i)).toBeInTheDocument();
  });

  it('resets ReportView when switching tasks and ignores verify.progress from other projects', async () => {
    const secondTask: Task = {
      id: 'task-2',
      projectId,
      title: 'Segunda tarefa isolada',
      class: 'N2',
      status: 'open',
      specRef: null,
      baseSha: 'UNBORN',
      baselineChanges: [],
      createdAt: '2026-12-06T11:30:00.000Z',
      updatedAt: '2026-12-06T11:30:00.000Z',
    };
    tasks = [existingTask, secondTask];

    const user = userEvent.setup();
    renderWithQueryClient(<TasksView />);

    // Select Task 1 and generate a report with custom summary
    await user.click(await screen.findByRole('button', { name: /Implementar report\.build/i }));
    const summaryBox = screen.getByLabelText(/resumo/i);
    await user.type(summaryBox, 'Resumo exclusivo da tarefa 1');
    await user.click(screen.getByRole('button', { name: /gerar relatório/i }));
    expect(await screen.findByText(/Tudo certo\./)).toBeInTheDocument();

    // Emit verify.progress for a DIFFERENT projectId -> must be ignored
    act(() => {
      notificationHandler?.({
        method: 'verify.progress',
        params: {
          projectId: 'other-project',
          stepId: 'foreign-step',
          status: 'running',
        },
      });
    });
    expect(screen.queryByTestId('verify-step-foreign-step')).not.toBeInTheDocument();

    // Switch to Task 2 -> ReportView must reset previous report & summary, and baseRef must NOT be 'UNBORN'
    await user.click(screen.getByRole('button', { name: /Segunda tarefa isolada/i }));
    expect(screen.queryByText(/Tudo certo\./)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/resumo/i)).toHaveValue('');
    expect(screen.getByLabelText(/ref base/i)).toHaveValue('');
  });
});
