import type { FileChange, Project, WorktreeInfo } from '@hs/protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { type FileEntry, type ReadFileResult, type SearchHit, setFsTransport } from '../../lib/fs';
import { useUiStore } from '../../store/ui';
import { ExplorerView } from './ExplorerView';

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

describe('ExplorerView', () => {
  const project: Project = {
    id: 'proj-1',
    name: 'Harness Studio',
    rootPath: 'C:\\Users\\PrgLu\\Projetos\\Harness Studio',
    allowedProviders: ['codex', 'antigravity', 'claude'],
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  const worktrees: WorktreeInfo[] = [
    {
      path: project.rootPath,
      headSha: 'abc1234',
      branch: 'v0.1/mvp',
      isMain: true,
    },
  ];

  const gitChanges: FileChange[] = [
    {
      path: 'packages/core/src/index.ts',
      kind: 'modified',
      added: 3,
      removed: 1,
      lastAgent: null,
    },
    {
      path: 'docs/spec/notes.md',
      kind: 'untracked',
      added: 10,
      removed: 0,
      lastAgent: null,
    },
  ];

  const fileEntries: FileEntry[] = [
    { path: 'docs', name: 'docs', isDir: true, sizeBytes: 0 },
    { path: 'docs/spec/notes.md', name: 'notes.md', isDir: false, sizeBytes: 120 },
    { path: 'packages', name: 'packages', isDir: true, sizeBytes: 0 },
    { path: 'packages/core/src/index.ts', name: 'index.ts', isDir: false, sizeBytes: 240 },
    { path: 'package.json', name: 'package.json', isDir: false, sizeBytes: 512 },
  ];

  const searchHits: SearchHit[] = [
    { path: 'packages/core/src/index.ts', name: 'index.ts', score: 120 },
    { path: 'package.json', name: 'package.json', score: 80 },
  ];

  const coreInvokeMock = vi.fn();
  const fsInvokeMock = vi.fn();

  beforeEach(() => {
    useUiStore.getState().reset();
    useUiStore.getState().setCoreStatus({ state: 'ready' });
    useUiStore.getState().setActiveProjectId(project.id);

    coreInvokeMock.mockReset();
    coreInvokeMock.mockImplementation(
      async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (command !== 'core_call' || !args) {
          return {};
        }
        switch (args.method) {
          case 'git.worktrees':
            return worktrees;
          case 'git.status':
            return gitChanges;
          case 'git.fileVersions':
            return {
              head: 'export const version = 1;\n',
              working: 'export const version = 2;\n',
            };
          case 'projects.list':
            return [project];
          default:
            return {};
        }
      },
    );

    fsInvokeMock.mockReset();
    fsInvokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      switch (command) {
        case 'fs_list_files':
          return fileEntries;
        case 'fs_search_files':
          return searchHits;
        case 'fs_read_file': {
          const relPath = String(args?.relPath ?? '');
          const result: ReadFileResult = {
            path: relPath,
            content:
              relPath === 'package.json'
                ? '{\n  "name": "harness-studio"\n}\n'
                : 'export const version = 2;\n',
            binary: false,
            truncated: false,
            sizeBytes: 32,
          };
          return result;
        }
        case 'fs_watch_project':
          return undefined;
        default:
          return undefined;
      }
    });

    setCoreTransport({
      invoke: coreInvokeMock,
      listen: vi.fn(async () => () => {}),
    });

    setFsTransport({
      invoke: fsInvokeMock,
      listen: vi.fn(async () => () => {}),
    });
  });

  afterEach(() => {
    setCoreTransport(null);
    setFsTransport(null);
  });

  it('switches between Changes, Map, and Tree modes and inspects a diff in read-only DiffViewer', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<ExplorerView projects={[project]} />);

    // Default Changes mode shows changed files
    const modifiedRow = await screen.findByTestId('change-item-packages/core/src/index.ts');
    expect(modifiedRow).toBeInTheDocument();

    // Clicking a changed file opens DiffViewer (read-only)
    await user.click(modifiedRow);
    expect(await screen.findByTestId('diff-viewer')).toBeInTheDocument();
    expect(screen.getByTestId('diff-viewer')).toHaveAttribute('data-readonly', 'true');

    // Switch to Map mode -> shows semantic role sections
    await user.click(screen.getByRole('tab', { name: /mapa/i }));
    expect(await screen.findByTestId('map-role-specs')).toBeInTheDocument();
    expect(screen.getByTestId('map-role-core')).toBeInTheDocument();
    expect(screen.getByTestId('map-role-config')).toBeInTheDocument();

    // Switch to Tree mode -> shows hierarchical folders & files
    await user.click(screen.getByRole('tab', { name: /árvore/i }));
    expect(await screen.findByTestId('tree-mode')).toBeInTheDocument();
    expect(screen.getByText('package.json')).toBeInTheDocument();
  });

  it('opens Ctrl+P quick file finder, searches via fs_search_files, and opens selected file in read-only FileViewer', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<ExplorerView projects={[project]} />);

    await screen.findByTestId('change-item-packages/core/src/index.ts');

    // Press Ctrl+P to open quick finder
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true });

    const searchInput = await screen.findByTestId('quick-open-input');
    expect(searchInput).toBeInTheDocument();

    await user.type(searchInput, 'package');

    await waitFor(() => {
      expect(fsInvokeMock).toHaveBeenCalledWith(
        'fs_search_files',
        expect.objectContaining({
          rootPath: project.rootPath,
          query: 'package',
        }),
      );
    });

    const hitButton = await screen.findByTestId('quick-open-hit-package.json');
    await user.click(hitButton);

    // Quick open closes and FileViewer renders package.json in read-only mode
    await waitFor(() => {
      expect(screen.queryByTestId('quick-open-input')).not.toBeInTheDocument();
    });

    const viewer = await screen.findByTestId('file-viewer');
    expect(viewer).toHaveAttribute('data-readonly', 'true');
    expect(viewer).toHaveTextContent('package.json');
    expect(viewer).toHaveTextContent('harness-studio');
  });

  it('watches active project via fs_watch_project and invalidates queries on fs://changed', async () => {
    const fsChangeRef: {
      current: ((payload: { rootPath: string; changedPaths: string[] }) => void) | null;
    } = { current: null };
    setFsTransport({
      invoke: fsInvokeMock,
      listen: vi.fn(async (event: string, handler: (payload: unknown) => void) => {
        if (event === 'fs://changed') {
          fsChangeRef.current = handler as (payload: {
            rootPath: string;
            changedPaths: string[];
          }) => void;
        }
        return () => {
          fsChangeRef.current = null;
        };
      }),
    });

    renderWithQueryClient(<ExplorerView projects={[project]} />);

    await screen.findByTestId('change-item-packages/core/src/index.ts');

    await waitFor(() => {
      expect(fsInvokeMock).toHaveBeenCalledWith('fs_watch_project', {
        rootPath: project.rootPath,
      });
    });

    const initialStatusCalls = coreInvokeMock.mock.calls.filter(
      ([cmd, args]) => cmd === 'core_call' && args?.method === 'git.status',
    ).length;

    expect(fsChangeRef.current).not.toBeNull();
    fsChangeRef.current?.({
      rootPath: project.rootPath,
      changedPaths: ['packages/core/src/index.ts'],
    });

    await waitFor(() => {
      const updatedStatusCalls = coreInvokeMock.mock.calls.filter(
        ([cmd, args]) => cmd === 'core_call' && args?.method === 'git.status',
      ).length;
      expect(updatedStatusCalls).toBeGreaterThan(initialStatusCalls);
    });
  });

  it('renders clean empty state when no active project is selected', () => {
    useUiStore.getState().setActiveProjectId(null);
    renderWithQueryClient(<ExplorerView projects={[project]} />);
    expect(screen.getByTestId('explorer-empty-project')).toBeInTheDocument();
  });

  it('falls back to FileViewer when selected changed file becomes clean after git.status refresh', async () => {
    const user = userEvent.setup();
    let currentChanges = [...gitChanges];
    const fsChangeRef: {
      current: ((payload: { rootPath: string; changedPaths: string[] }) => void) | null;
    } = { current: null };

    coreInvokeMock.mockImplementation(
      async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
        if (command !== 'core_call' || !args) {
          return {};
        }
        switch (args.method) {
          case 'git.worktrees':
            return worktrees;
          case 'git.status':
            return currentChanges;
          case 'git.fileVersions':
            return {
              head: 'export const version = 1;\n',
              working: 'export const version = 2;\n',
            };
          default:
            return {};
        }
      },
    );

    setFsTransport({
      invoke: fsInvokeMock,
      listen: vi.fn(async (event: string, handler: (payload: unknown) => void) => {
        if (event === 'fs://changed') {
          fsChangeRef.current = handler as (payload: {
            rootPath: string;
            changedPaths: string[];
          }) => void;
        }
        return () => {
          fsChangeRef.current = null;
        };
      }),
    });

    renderWithQueryClient(<ExplorerView projects={[project]} />);

    const modifiedRow = await screen.findByTestId('change-item-packages/core/src/index.ts');
    await user.click(modifiedRow);
    expect(await screen.findByTestId('diff-viewer')).toBeInTheDocument();

    // File is committed/cleaned -> git.status no longer lists it
    currentChanges = [];
    fsChangeRef.current?.({
      rootPath: project.rootPath,
      changedPaths: ['packages/core/src/index.ts'],
    });

    // Viewer should transition cleanly to FileViewer instead of staying stuck in DiffViewer
    const viewer = await screen.findByTestId('file-viewer');
    expect(viewer).toBeInTheDocument();
    expect(screen.queryByTestId('diff-viewer')).not.toBeInTheDocument();
  });

  it('does not re-invoke fs_watch_project when projects array reference changes for the same project', async () => {
    const { rerender, client } = renderWithQueryClient(<ExplorerView projects={[project]} />);

    await waitFor(() => {
      expect(fsInvokeMock).toHaveBeenCalledWith('fs_watch_project', {
        rootPath: project.rootPath,
      });
    });

    const watchCountBefore = fsInvokeMock.mock.calls.filter(
      ([cmd]) => cmd === 'fs_watch_project',
    ).length;

    rerender(
      <QueryClientProvider client={client}>
        <ExplorerView projects={[{ ...project }]} />
      </QueryClientProvider>,
    );

    // Wait a tick to ensure no extra effect ran
    await Promise.resolve();
    const watchCountAfter = fsInvokeMock.mock.calls.filter(
      ([cmd]) => cmd === 'fs_watch_project',
    ).length;
    expect(watchCountAfter).toBe(watchCountBefore);
  });
});
