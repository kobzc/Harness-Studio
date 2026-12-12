import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { setCoreTransport } from '../../lib/core';
import { setFsTransport } from '../../lib/fs';
import { useUiStore } from '../../store/ui';
import {
  installFakeCore,
  installFakeFs,
  PROJECT_A,
  renderWithQuery,
} from '../../workspace/test-utils';
import { SpecBuilder } from './SpecBuilder';
import { specPath } from './spec';

afterEach(() => {
  setCoreTransport(null);
  setFsTransport(null);
  useUiStore.getState().reset();
  localStorage.removeItem(`hs.sdd.approved.${PROJECT_A.id}`);
});
it('approves the exact local file, creates linked steps and rejects an external edit before drafting', async () => {
  const user = userEvent.setup();
  const ui = useUiStore.getState();
  ui.setCoreStatus({ state: 'ready' });
  ui.setLocale('pt-BR');
  ui.setActiveProjectId(PROJECT_A.id);
  const fs = installFakeFs({ [PROJECT_A.rootPath]: {} });
  const core = installFakeCore({
    handlers: {
      'tasks.list': () => [],
      'tasks.create': () => ({ id: 't1' }),
      'taskPlan.get': () => ({ revision: 0 }),
      'taskPlan.save': () => ({}),
    },
  });
  const select = vi.fn();
  renderWithQuery(<SpecBuilder projectId={PROJECT_A.id} tasks={[]} select={select} />);
  await user.click(screen.getByRole('button', { name: /Preparar Spec/ }));
  const input = await screen.findByRole('textbox');
  for (const [i, value] of [
    'Checkout',
    'Privado',
    'Carrinho',
    'Sem pagamento',
    'src',
    'API\nUI',
    'Teste',
  ].entries()) {
    if (i) await user.click(screen.getByText('Avançar'));
    fireEvent.change(input, { target: { value } });
  }
  const toggle = screen.getByRole('button', { name: /Preparar Spec/ });
  await user.click(toggle);
  await user.click(toggle);
  expect(screen.getByRole('textbox')).toHaveValue('Teste');
  await user.click(screen.getByText(/Revisar e aprovar/));
  await user.click(screen.getByText('Aprovar versão'));
  await user.click(await screen.findByText('Criar tarefa e plano'));
  await waitFor(() => expect(select).toHaveBeenCalledWith('t1'));
  expect(core.calls('tasks.create')[0]).toMatchObject({
    title: 'Checkout',
    specRef: expect.stringMatching(/^SPEC-HS.md@/),
    class: 'N1',
  });
  expect(core.calls('taskPlan.save')[0]).toMatchObject({
    steps: [{ title: 'API' }, { title: 'UI', dependencies: [expect.any(String)] }],
  });
  fs.externalWrite(PROJECT_A.rootPath, specPath, 'external');
  await user.click(screen.getByText('Preparar no Orquestrador'));
  expect(await screen.findByRole('alert')).toHaveTextContent('O arquivo mudou');
  expect(core.calls('drafts.import')).toHaveLength(0);
  expect(core.calls('direct.send')).toHaveLength(0);
}, 15000);
