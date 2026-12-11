import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { openMcpBridge } from './mcp.js';

it('relays ACP stdio requests to exactly one live scoped MCP bridge', async () => {
  const scope = new AbortController();
  const bridge = await openMcpBridge(
    [
      {
        name: 'fixture_read',
        description: 'Read local fixture',
        inputSchema: {},
        call: () => ({ fixture: 'scoped' }),
      },
    ],
    scope.signal,
  );
  const entry = fileURLToPath(new URL('./stdio-entry.ts', import.meta.url));
  const child = spawn(process.execPath, [entry, bridge.url], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const replies = lines[Symbol.asyncIterator]();
  const write = (method: string, params: object, id?: number) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  };
  try {
    write('initialize', { protocolVersion: '2025-06-18' }, 1);
    expect(JSON.parse((await replies.next()).value ?? '{}')).toMatchObject({
      id: 1,
      result: { protocolVersion: '2025-06-18' },
    });
    write('notifications/initialized', {});
    write('tools/call', { name: 'fixture_read' }, 2);
    const result = JSON.parse((await replies.next()).value ?? '{}');
    expect(result.id).toBe(2);
    expect(JSON.parse(result.result.content[0].text)).toEqual({ fixture: 'scoped' });
    scope.abort();
    write('tools/list', {}, 3);
    expect((await replies.next()).done).toBe(true);
  } finally {
    scope.abort();
    lines.close();
    child.stdin.end();
    child.kill();
  }
}, 15_000);
