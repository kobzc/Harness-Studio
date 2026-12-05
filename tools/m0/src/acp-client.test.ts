import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { NdjsonRecorder, readRecording } from '@hs/core';
import { afterEach, describe, expect, test } from 'vitest';
import {
  AcpClient,
  type AcpRequestPermissionParams,
  selectAllowPermission,
  selectDenyPermission,
} from './acp-client.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-m0-acp-client-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

interface MockAgentRpc {
  id?: string | number;
  jsonrpc?: string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
}

function createMockAcpHarness(recorder?: NdjsonRecorder) {
  const fromAgent = new PassThrough();
  const toAgent = new PassThrough();
  const agentStderr = new PassThrough();
  const received: MockAgentRpc[] = [];
  const rawOutbound: string[] = [];

  let buf = '';
  toAgent.on('data', (chunk: Buffer | string) => {
    buf += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let newlineIdx = buf.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = buf.slice(0, newlineIdx).trim();
      buf = buf.slice(newlineIdx + 1);
      if (line.length > 0) {
        rawOutbound.push(line);
        received.push(JSON.parse(line) as MockAgentRpc);
      }
      newlineIdx = buf.indexOf('\n');
    }
  });

  const sendFromAgent = (msg: Record<string, unknown>): void => {
    fromAgent.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  };

  const client = new AcpClient({
    transport: {
      input: fromAgent,
      output: toAgent,
      stderr: agentStderr,
      close: () => {
        fromAgent.end();
        toAgent.end();
        agentStderr.end();
      },
    },
    recorder,
  });

  return {
    client,
    fromAgent,
    toAgent,
    agentStderr,
    received,
    rawOutbound,
    sendFromAgent,
  };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('m0/acp-client', () => {
  test('initialize sends JSON-RPC 2.0 request and resolves server capabilities', async () => {
    const { client, received, sendFromAgent } = createMockAcpHarness();

    const initPromise = client.initialize();
    await waitUntil(() => received.length === 1);

    const req = received[0];
    expect(req?.jsonrpc).toBe('2.0');
    expect(req?.method).toBe('initialize');
    expect(req?.id).toBeDefined();
    expect(req?.params).toMatchObject({
      protocolVersion: 1,
      clientInfo: {
        name: 'harness-studio-m0-probe',
      },
    });

    sendFromAgent({
      id: req?.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'antigravity-acp', version: '1.5.23' },
        agentCapabilities: { loadSession: true },
      },
    });

    const result = await initPromise;
    expect(result.protocolVersion).toBe(1);
    expect(result.agentInfo?.name).toBe('antigravity-acp');

    await client.close();
  });

  test('session/new passes cwd and mcpServers and captures offered models and configOptions', async () => {
    const { client, received, sendFromAgent } = createMockAcpHarness();

    const newPromise = client.sessionNew({
      cwd: 'C:\\hs-poc\\sandbox',
      mcpServers: [
        {
          name: 'hs-probe',
          command: 'node',
          args: ['mcp-stub.mjs'],
        },
      ],
    });
    await waitUntil(() => received.length === 1);

    const req = received[0];
    expect(req?.jsonrpc).toBe('2.0');
    expect(req?.method).toBe('session/new');
    expect(req?.params).toEqual({
      cwd: 'C:\\hs-poc\\sandbox',
      mcpServers: [
        {
          name: 'hs-probe',
          command: 'node',
          args: ['mcp-stub.mjs'],
        },
      ],
    });

    sendFromAgent({
      id: req?.id,
      result: {
        sessionId: 'sess-123',
        models: {
          currentModelId: 'gemini-4-hydrogen',
          availableModels: [{ modelId: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }],
        },
        configOptions: [
          {
            id: 'thinking_level',
            name: 'Thinking Level',
            currentValue: 'low',
            options: [{ value: 'low' }, { value: 'high' }],
          },
        ],
      },
    });

    const session = await newPromise;
    expect(session.sessionId).toBe('sess-123');
    expect(session.models?.availableModels).toHaveLength(1);
    expect(session.configOptions?.[0]?.id).toBe('thinking_level');

    await client.close();
  });

  test('session/prompt converts string prompt to text block and captures session/update notifications', async () => {
    const { client, received, sendFromAgent } = createMockAcpHarness();

    const promptPromise = client.sessionPrompt({
      sessionId: 'sess-123',
      prompt: 'List .ts files',
    });
    await waitUntil(() => received.length === 1);

    const req = received[0];
    expect(req?.method).toBe('session/prompt');
    expect(req?.params).toEqual({
      sessionId: 'sess-123',
      prompt: [{ type: 'text', text: 'List .ts files' }],
    });

    sendFromAgent({
      method: 'session/update',
      params: {
        sessionId: 'sess-123',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-1',
          title: 'List files',
          kind: 'read',
          status: 'in_progress',
        },
      },
    });
    sendFromAgent({
      method: 'session/update',
      params: {
        sessionId: 'sess-123',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-1',
          status: 'completed',
        },
      },
    });
    sendFromAgent({
      method: 'session/update',
      params: {
        sessionId: 'sess-123',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'Found order.ts' },
        },
      },
    });
    sendFromAgent({
      id: req?.id,
      result: { stopReason: 'end_turn' },
    });

    const res = await promptPromise;
    expect(res.stopReason).toBe('end_turn');
    expect(client.notifications).toHaveLength(3);
    expect(client.getToolCallUpdates().map((n) => n.updateKind)).toEqual([
      'tool_call',
      'tool_call_update',
    ]);

    await client.close();
  });

  test('handles session/request_permission deny and allow roundtrips safely', async () => {
    const { client, received, sendFromAgent } = createMockAcpHarness();

    const permissionParams: AcpRequestPermissionParams = {
      sessionId: 'sess-perm',
      toolCall: {
        toolCallId: 'tc-edit-1',
        title: 'Edit README.md',
        kind: 'edit',
      },
      options: [
        { optionId: 'opt-allow-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'opt-allow-always', name: 'Allow always', kind: 'allow_always' },
        { optionId: 'opt-reject-once', name: 'Reject once', kind: 'reject_once' },
      ],
    };

    // Default handler (no custom handler registered) MUST deny safely.
    sendFromAgent({
      id: 'srv-perm-1',
      method: 'session/request_permission',
      params: permissionParams,
    });
    await waitUntil(() => received.length === 1);

    expect(received[0]).toEqual({
      jsonrpc: '2.0',
      id: 'srv-perm-1',
      result: {
        outcome: {
          outcome: 'selected',
          optionId: 'opt-reject-once',
        },
      },
    });

    // Explicit allow handler using helper.
    client.setPermissionHandler((params) => selectAllowPermission(params));
    sendFromAgent({
      id: 'srv-perm-2',
      method: 'session/request_permission',
      params: permissionParams,
    });
    await waitUntil(() => received.length === 2);

    expect(received[1]).toEqual({
      jsonrpc: '2.0',
      id: 'srv-perm-2',
      result: {
        outcome: {
          outcome: 'selected',
          optionId: 'opt-allow-once',
        },
      },
    });

    // Explicit deny helper when only allow options exist -> falls back to cancelled.
    client.setPermissionHandler((params) => selectDenyPermission(params));
    sendFromAgent({
      id: 'srv-perm-3',
      method: 'session/request_permission',
      params: {
        ...permissionParams,
        options: [{ optionId: 'opt-allow-only', name: 'Allow', kind: 'allow_once' }],
      },
    });
    await waitUntil(() => received.length === 3);

    expect(received[2]).toEqual({
      jsonrpc: '2.0',
      id: 'srv-perm-3',
      result: {
        outcome: {
          outcome: 'cancelled',
        },
      },
    });

    expect(client.permissionRequests).toHaveLength(3);

    await client.close();
  });

  test('session/cancel sends notification and active session/prompt resolves with cancelled', async () => {
    const { client, received, sendFromAgent } = createMockAcpHarness();

    const promptPromise = client.sessionPrompt({
      sessionId: 'sess-cancel',
      prompt: 'Sleep 30s',
    });
    await waitUntil(() => received.length === 1);
    const promptReqId = received[0]?.id;

    await client.sessionCancel({ sessionId: 'sess-cancel' });
    await waitUntil(() => received.length === 2);

    const cancelMsg = received[1];
    expect(cancelMsg?.jsonrpc).toBe('2.0');
    expect(cancelMsg?.method).toBe('session/cancel');
    expect(cancelMsg?.id).toBeUndefined();
    expect(cancelMsg?.params).toEqual({ sessionId: 'sess-cancel' });

    sendFromAgent({
      id: promptReqId,
      result: { stopReason: 'cancelled' },
    });

    const promptRes = await promptPromise;
    expect(promptRes.stopReason).toBe('cancelled');

    await client.close();
  });

  test('captures usage_update notifications in both session/update and direct forms', async () => {
    const { client, sendFromAgent } = createMockAcpHarness();

    sendFromAgent({
      method: 'session/update',
      params: {
        sessionId: 'sess-u1',
        update: {
          sessionUpdate: 'usage_update',
          used: 1200,
          size: 1000000,
          cost: { amount: 0, currency: 'USD' },
        },
      },
    });
    sendFromAgent({
      method: 'usage_update',
      params: {
        sessionId: 'sess-u1',
        used: 1500,
        size: 1000000,
      },
    });

    await waitUntil(() => client.notifications.length === 2);

    const usageUpdates = client.getUsageUpdates();
    expect(usageUpdates).toHaveLength(2);
    expect(usageUpdates[0]?.updateKind).toBe('usage_update');
    expect(usageUpdates[1]?.updateKind).toBe('usage_update');

    await client.close();
  });

  test('records redacted in/out/err lines to NdjsonRecorder over PassThrough streams', async () => {
    const dir = createTempDir();
    const recordingPath = join(dir, 'acp-session.ndjson');
    const recorder = new NdjsonRecorder(recordingPath);

    const { client, agentStderr, received, sendFromAgent } = createMockAcpHarness(recorder);

    const initPromise = client.initialize({
      clientInfo: {
        name: 'hs-test',
        title: 'HS Test sk-proj-secret12345',
        version: '0.1.0',
      },
    });
    await waitUntil(() => received.length === 1);

    agentStderr.write('ACP stderr warning for dev@example.com\n');
    sendFromAgent({
      id: received[0]?.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'agy', token: 'AIzaSyFakeSecret12345' },
      },
    });

    await initPromise;
    await new Promise((r) => setTimeout(r, 30));
    await client.close();
    await recorder.close();

    const entries = await readRecording(recordingPath);
    expect(entries.some((e) => e.dir === 'out')).toBe(true);
    expect(entries.some((e) => e.dir === 'in')).toBe(true);
    expect(entries.some((e) => e.dir === 'err')).toBe(true);

    const joined = entries.map((e) => e.line).join('\n');
    expect(joined).not.toContain('sk-proj-secret12345');
    expect(joined).not.toContain('dev@example.com');
    expect(joined).not.toContain('AIzaSyFakeSecret12345');
    expect(joined).toContain('[REDACTED]');
  });

  test('close rejects pending waitForNotification promises cleanly', async () => {
    const { client } = createMockAcpHarness();

    const waiter = client.waitForNotification((n) => n.method === 'never', 5000);
    await client.close();

    await expect(waiter).rejects.toThrow(/closed/i);
  });
});
