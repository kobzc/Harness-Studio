import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { projectArgv, projectCommands } from '../../bridge/project-command.js';
import { acpTerminals } from './acp-terminals.js';

it('accepts targeted checks and package scripts without allowing shell syntax or a different runner', () => {
  expect(
    projectArgv({ command: 'pnpm run test:unit', args: ['--', 'src/example.test.ts'] }),
  ).toEqual(['pnpm', 'run', 'test:unit', '--', 'src/example.test.ts']);
  expect(projectArgv({ command: 'python -m pytest tests/test_app.py -q' })).toHaveLength(5);
  for (const command of [
    'node -e code',
    'codex',
    'node --test && npm test',
    'npm run x --prefix other',
    'pnpm run ../other',
    'cargo test ../other',
    'node --test --import=other',
  ]) {
    expect(() => projectArgv({ command })).toThrow();
  }
});

it('routes ACP terminals to the granted project, requires one approval and expires handles', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'hs-terminal-'));
  const controller = new AbortController();
  onTestFinished(async () => {
    controller.abort();
    await rm(root, { recursive: true, force: true, maxRetries: 4 });
  });
  await writeFile(join(root, 'sample.test.cjs'), "console.log('ACP_LOCAL_TASK')");
  const approve = vi.fn(async () => true);
  const commands = projectCommands(root, controller.signal, async () => {}, approve);
  const cwd = join(root, 'private');
  const terminals = acpTerminals(cwd, controller.signal, commands.start, vi.fn());
  const call = (method: string, data: object) =>
    terminals.handle('s', `terminal/${method}`, { sessionId: 's', ...data });
  const task = { command: 'node', args: ['--test', 'sample.test.cjs'], cwd };
  await expect(call('create', { ...task, cwd: root })).rejects.toThrow();
  await expect(
    call('create', { ...task, env: [{ name: 'X', value: 'outside' }] }),
  ).rejects.toThrow();
  await expect(call('create', { ...task, sessionId: 'wrong' })).rejects.toThrow();
  expect(approve).not.toHaveBeenCalled();
  const handle = await call('create', task);
  expect(approve).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/^node --test sample\.test\.cjs\n/),
  );
  await expect(call('wait_for_exit', handle)).resolves.toMatchObject({ exitCode: 0 });
  expect(await call('output', handle)).toMatchObject({
    output: expect.stringContaining('ACP_LOCAL_TASK'),
  });
  await call('release', handle);
  await expect(call('output', handle)).rejects.toThrow();
  approve.mockResolvedValueOnce(false);
  await expect(call('create', task)).rejects.toThrow(/declined/);
  controller.abort();
  await expect(call('create', task)).rejects.toThrow();
}, 15000);
