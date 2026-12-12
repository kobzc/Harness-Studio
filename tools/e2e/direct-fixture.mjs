// Local App Server double for the extracted desktop. No CLI invocation or remote I/O.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

if (process.argv[2] === '--version') {
  process.stdout.write('codex-cli 0.173.0\n');
  process.exit(0);
}
assert.equal(process.argv[2], 'app-server');
const limits = JSON.parse(readFileSync(new URL('limits.json', import.meta.url), 'utf8'));
const model = 'gpt-6-luna';
const threadId = 'offline-thread';
const turnId = 'offline-turn';
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
let url;
let resumed = false;
async function tool(method, params) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}\/mcp$/);
  const result = await (
    await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  ).json();
  assert.ok(!result.error && !result.result.isError);
  if (method === 'tools/call') return JSON.parse(result.result.content[0].text);
  return result.result;
}
const call = (name, args) => tool('tools/call', { name, arguments: args });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const reply = (result) => send({ id, result });
  switch (method) {
    case 'initialize':
      reply({});
      break;
    case 'account/read':
      reply({
        userId: 'fixture',
        account: { type: 'chatgpt', planType: 'team', workspaceName: 'HS-OFFLINE-FIXTURE' },
      });
      break;
    case 'account/rateLimits/read':
      reply(limits);
      break;
    case 'model/list':
      reply({
        data: [
          {
            model,
            supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
          },
        ],
      });
      break;
    case 'config/read':
      reply({ config: {} });
      break;
    case 'thread/read':
      assert.equal(params.threadId, threadId);
      reply({ thread: { id: threadId, cwd: process.cwd(), status: { type: 'idle' } } });
      break;
    case 'thread/resume':
    case 'thread/start':
      resumed = method === 'thread/resume';
      url = params.config['mcp_servers.harness_bridge']?.url;
      reply({
        thread: { id: threadId },
        cwd: process.cwd(),
        model,
        modelProvider: 'openai',
        serviceTier: 'default',
        approvalPolicy: 'never',
        sandbox: { type: 'readOnly', networkAccess: false },
      });
      break;
    case 'turn/start': {
      reply({ turn: { id: turnId } });
      const message = (delta) =>
        send({ method: 'item/agentMessage/delta', params: { threadId, turnId, delta } });
      if (resumed) assert.equal(params.threadId, threadId);
      if (resumed && url === undefined) {
        message('Conversa retomada sem acesso à pasta.');
        break;
      }
      message('Consultando o plano local…\n');
      await tool('initialize');
      const catalog = await tool('tools/list');
      assert.equal(
        catalog.tools.some(({ name }) => name === 'run_project_command'),
        resumed,
      );
      const path = 'PLANO_PORTFOLIO.md';
      const first = await call('read_project_text', { path });
      assert.ok(first.nextOffset);
      const last = await call('read_project_text', { path, offset: first.nextOffset });
      const marker = last.content.match(/HS_CONTEXT_[a-f0-9]{8}/)?.[0];
      assert.ok(marker);
      assert.match(last.content, /Somar dois inteiros/);
      if (!resumed) {
        assert.ok(!catalog.tools.some(({ name }) => name === 'save_project_text'));
        message(`O plano pede somar dois inteiros. Referência ${marker}.`);
        send({
          method: 'turn/completed',
          params: { threadId, turn: { id: turnId, status: 'completed' } },
        });
        break;
      }
      await call('save_project_text', {
        path: 'SPEC-HS-QA-codex.md',
        content: `# Spec\n${marker}\nAC-1: somar(2, 3) deve retornar 5.\n`,
        sha256: null,
      });
      message(`Spec gravada com o marcador ${marker}.`);
      const source = await call('read_project_text', { path: 'somar.cjs' });
      assert.match(source.content, /a - b/);
      await call('save_project_text', {
        path: 'somar.cjs',
        content: source.content.replace('a - b', 'a + b'),
        sha256: source.sha256,
      });
      const test = await call('run_project_command', { command: 'node --test' });
      assert.equal(test.code, 0);
      assert.match(test.output, /HS_EXEC_OK/);
      message(' Testes concluídos.');
      send({
        method: 'turn/completed',
        params: { threadId, turn: { id: turnId, status: 'completed' } },
      });
      break;
    }
    case 'turn/interrupt':
      reply({});
      send({
        method: 'turn/completed',
        params: { threadId, turn: { id: turnId, status: 'interrupted' } },
      });
      break;
    default:
      throw new Error(method);
  }
}
