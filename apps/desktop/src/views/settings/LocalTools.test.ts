import { afterEach, expect, it, vi } from 'vitest';
import * as core from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { parseCatalog } from './LocalTools';
import { tick } from './Schedule';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem('hs.schedule.demo');
  useUiStore.getState().reset();
});
it('admits declarative catalog entries without code, URLs or unknown fields', () => {
  const item = { kind: 'extension', title: 'SDD', value: 'tasks' };
  expect(parseCatalog(JSON.stringify([item]))).toEqual([item]);
  for (const row of [
    { ...item, kind: 'shell' },
    { ...item, script: 'anything' },
    { ...item, value: 'file:///' },
  ])
    expect(() => parseCatalog(JSON.stringify([row]))).toThrow();
});
it('claims a due task once and only for the active project', async () => {
  const call = vi.spyOn(core, 'coreCall').mockResolvedValueOnce({} as never);
  localStorage.setItem(
    'hs.schedule.demo',
    JSON.stringify([{ id: 'a', kind: 'task', state: 'waiting', at: 10, text: 'review' }]),
  );
  await tick('demo', 20);
  useUiStore.getState().setActiveProjectId('demo');
  await tick('demo', 9);
  expect(call).not.toHaveBeenCalled();
  await Promise.all([tick('demo', 10), tick('demo', 10)]);
  expect(call).toHaveBeenCalledExactlyOnceWith('tasks.create', {
    projectId: 'demo',
    title: 'review',
  });
});
