import { STORAGE_CLASSES } from '@hs/protocol';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { installFakeCore, renderWithQuery } from '../../workspace/test-utils';
import { StorageMemoryView } from './StorageMemoryView';

afterEach(() => {
  setCoreTransport(null);
  useUiStore.getState().reset();
});

it('reports disk, process memory, context and prompt cache as separate resources', async () => {
  const core = installFakeCore({
    handlers: {
      'storage.audit': () => ({
        asOf: '2026-12-11T12:00:00.000Z',
        physicalTotalBytes: 923,
        sharedGlobalBytes: 923,
        unindexedBytes: 3,
        globalAlert: 'normal',
        skipped: 0,
        categories: Object.fromEntries(STORAGE_CLASSES.map((kind) => [kind, 0])),
        projects: [],
        sessions: [],
      }),
      'storage.artifacts': () => [],
      'storage.journal': () => [],
      'storage.sqlite.maintenancePreview': () => ({ blockers: [], freeBytes: 1024 }),
      'perf.snapshot': () => ({ rssBytes: 701, at: '2026-12-11T12:00:00.000Z' }),
      'insights.cache': () => ({ hitRatio: { state: 'available', value: 0.75 } }),
    },
  });
  useUiStore.getState().setCoreStatus({ state: 'ready' });
  renderWithQuery(<StorageMemoryView projectId={null} />);
  expect(core.calls('storage.audit')).toEqual([]);
  await userEvent.click(screen.getByText('Armazenamento e memória'));
  const disk = within(await screen.findByRole('region', { name: 'Arquivos em disco' }));
  const memory = within(screen.getByRole('region', { name: 'Memória de processos' }));
  const context = within(screen.getByRole('region', { name: 'Contexto da sessão' }));
  const cache = within(screen.getByRole('region', { name: 'Cache de prompts' }));
  expect(await disk.findByText('923 B')).toBeVisible();
  expect(await memory.findByText('701 B')).toBeVisible();
  expect(context.queryByText('923 B')).toBeNull();
  expect(await cache.findByText('75%')).toBeVisible();
  expect(screen.getByText(/Mantenha um backup separado/)).toBeVisible();
});
