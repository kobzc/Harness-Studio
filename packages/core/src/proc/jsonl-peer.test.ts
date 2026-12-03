import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, test } from 'vitest';
import { NdjsonRecorder, readRecording } from '../raw/ndjson-recorder.js';
import { buildChildEnv } from './env.js';
import { JsonlPeer, JsonRpcRemoteError } from './jsonl-peer.js';
import { spawnSafe } from './run.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createDuplex() {
  const incoming = new PassThrough();
  const outgoing = new PassThrough();
  const sentLines: string[] = [];
  let buf = '';
  outgoing.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    let idx = buf.indexOf('\n');
    while (idx !== -1) {
      sentLines.push(buf.slice(0, idx));
      buf = buf.slice(idx + 1);
      idx = buf.indexOf('\n');
    }
  });
  return { incoming, outgoing, sentLines };
}

describe('JsonlPeer', () => {
  test('correlates out-of-order responses by id and includes jsonrpc 2.0 by default', async () => {
    const { incoming, outgoing, sentLines } = createDuplex();
    const peer = new JsonlPeer({ input: incoming, output: outgoing });

    const p1 = peer.request<{ val: string }>('first', { n: 1 });
    const p2 = peer.request<{ val: string }>('second', { n: 2 });

    expect(sentLines).toHaveLength(2);
    const req1 = JSON.parse(sentLines[0] ?? '');
    const req2 = JSON.parse(sentLines[1] ?? '');
    expect(req1.jsonrpc).toBe('2.0');
    expect(req2.jsonrpc).toBe('2.0');

    // Reply out of order: second before first
    incoming.write(`${JSON.stringify({ jsonrpc: '2.0', id: req2.id, result: { val: 'two' } })}\n`);
    incoming.write(`${JSON.stringify({ jsonrpc: '2.0', id: req1.id, result: { val: 'one' } })}\n`);

    await expect(p2).resolves.toEqual({ val: 'two' });
    await expect(p1).resolves.toEqual({ val: 'one' });

    peer.close();
  });

  test('handles incoming server requests (result and error) and notifications', async () => {
    const { incoming, outgoing, sentLines } = createDuplex();
    const peer = new JsonlPeer({ input: incoming, output: outgoing });
    const notifications: Array<{ method: string; params: unknown }> = [];

    peer.onNotification((method, params) => {
      notifications.push({ method, params });
    });

    peer.onServerRequest(async (method, params) => {
      if (method === 'approval/check') {
        return { approved: true, echo: params };
      }
      throw Object.assign(new Error('denied'), { code: -32010 });
    });

    incoming.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'turn/delta', params: { text: 'olá ação' } })}\n`,
    );
    incoming.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 'srv-1', method: 'approval/check', params: { x: 1 } })}\n`,
    );
    incoming.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'unknown/action', params: {} })}\n`,
    );

    await new Promise((r) => setTimeout(r, 30));

    expect(notifications).toEqual([{ method: 'turn/delta', params: { text: 'olá ação' } }]);
    expect(sentLines).toHaveLength(2);
    expect(JSON.parse(sentLines[0] ?? '')).toEqual({
      jsonrpc: '2.0',
      id: 'srv-1',
      result: { approved: true, echo: { x: 1 } },
    });
    expect(JSON.parse(sentLines[1] ?? '')).toEqual({
      jsonrpc: '2.0',
      id: 99,
      error: { code: -32010, message: 'denied' },
    });

    peer.close();
  });

  test('routes malformed JSON lines to onError without throwing or breaking subsequent messages', async () => {
    const { incoming, outgoing, sentLines } = createDuplex();
    const errors: Array<{ message: string; rawLine?: string }> = [];
    const peer = new JsonlPeer({
      input: incoming,
      output: outgoing,
      onError: (err, rawLine) => errors.push({ message: err.message, rawLine }),
    });

    const p = peer.request<string>('ping');
    const req = JSON.parse(sentLines[0] ?? '');

    incoming.write('{not valid json\n');
    incoming.write(`${JSON.stringify({ jsonrpc: '2.0', id: req.id, result: 'pong' })}\n`);

    await expect(p).resolves.toBe('pong');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.rawLine).toBe('{not valid json');

    peer.close();
  });

  test('supports omitJsonrpc: true for Codex app-server wire format and rejects pending on close', async () => {
    const { incoming, outgoing, sentLines } = createDuplex();
    const tapped: Array<{ dir: string; line: string }> = [];
    const peer = new JsonlPeer({
      input: incoming,
      output: outgoing,
      omitJsonrpc: true,
      onLine: (dir, line) => tapped.push({ dir, line }),
    });

    peer.onServerRequest(() => ({ ok: true }));

    const pending = peer.request('initialize', { clientInfo: { name: 'hs' } });
    peer.notify('initialized');
    incoming.write(`${JSON.stringify({ id: 'srv-2', method: 'ping', params: {} })}\n`);

    await new Promise((r) => setTimeout(r, 20));

    expect(sentLines).toHaveLength(3);
    for (const raw of sentLines) {
      const parsed = JSON.parse(raw);
      expect(parsed).not.toHaveProperty('jsonrpc');
    }
    expect(tapped.some((entry) => entry.dir === 'out')).toBe(true);
    expect(tapped.some((entry) => entry.dir === 'in')).toBe(true);

    peer.close();
    await expect(pending).rejects.toThrow();
    await expect(peer.request('afterClose')).rejects.toThrow();
  });

  test('rejects with JsonRpcRemoteError on remote error and integrates with spawnSafe + NdjsonRecorder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-peer-child-'));
    tempDirs.push(dir);
    const recordingFile = join(dir, 'stream.ndjson');
    const recorder = new NdjsonRecorder(recordingFile);

    const serverScript = `
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', (line) => {
        const msg = JSON.parse(line);
        if (msg.method === 'fail') {
          process.stdout.write(JSON.stringify({ id: msg.id, error: { code: -32005, message: 'boom' } }) + '\\n');
          return;
        }
        if (msg.method === 'echo') {
          process.stdout.write(JSON.stringify({ id: msg.id, result: { got: msg.params } }) + '\\n');
          return;
        }
        if (msg.method === 'shutdown') {
          rl.close();
          process.exit(0);
        }
      });
    `;

    const child = spawnSafe(
      { file: process.execPath, prefixArgs: [], via: 'exe' },
      ['-e', serverScript],
      { cwd: dir, env: buildChildEnv(process.env), stdin: 'pipe' },
    );

    if (!child.stdout || !child.stdin) {
      throw new Error('Expected piped stdio streams');
    }

    const peer = new JsonlPeer({
      input: child.stdout,
      output: child.stdin,
      omitJsonrpc: true,
      onLine: (lineDir, line) => recorder.record(lineDir, line),
    });

    const echoRes = await peer.request<{ got: { token: string } }>('echo', {
      token: 'sk-ant-api03-live123',
    });
    expect(echoRes).toEqual({ got: { token: 'sk-ant-api03-live123' } });

    await expect(peer.request('fail')).rejects.toBeInstanceOf(JsonRpcRemoteError);

    peer.notify('shutdown');
    const procRes = await child.result;
    expect(procRes.code).toBe(0);

    peer.close();
    await recorder.close();

    const entries = await readRecording(recordingFile);
    expect(entries.length).toBeGreaterThanOrEqual(4);
    for (const entry of entries) {
      expect(entry.line).not.toContain('sk-ant-api03-live123');
    }
  });

  test('does not produce unhandled rejections when output closes or response is non-serializable during server request', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      const { incoming, outgoing } = createDuplex();
      const errors: Error[] = [];
      const peer = new JsonlPeer({
        input: incoming,
        output: outgoing,
        onError: (err) => errors.push(err),
      });

      peer.onServerRequest(async (method) => {
        if (method === 'slow') {
          await new Promise((r) => setTimeout(r, 30));
          return { ok: true };
        }
        return { bad: 1n };
      });

      // Trigger non-serializable response error -> routed to onError, no unhandled rejection
      incoming.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'bigint' })}\n`);
      await new Promise((r) => setTimeout(r, 20));
      expect(errors.length).toBeGreaterThanOrEqual(1);

      // Trigger slow server request then end/destroy output before it resolves
      incoming.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'slow' })}\n`);
      outgoing.destroy();
      await new Promise((r) => setTimeout(r, 60));

      expect(unhandled).toEqual([]);
      peer.close();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('transitions to closed and detaches listeners when input closes unexpectedly', async () => {
    const { incoming, outgoing } = createDuplex();
    const peer = new JsonlPeer({ input: incoming, output: outgoing });

    const pending = peer.request('hang');
    expect(incoming.listenerCount('error')).toBeGreaterThan(0);
    expect(outgoing.listenerCount('error')).toBeGreaterThan(0);

    incoming.end();

    await expect(pending).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 20));

    expect(incoming.listenerCount('error')).toBe(0);
    expect(outgoing.listenerCount('error')).toBe(0);
    await expect(peer.request('afterUnexpectedClose')).rejects.toThrow(/closed/i);
  });
});
