import { PassThrough, Writable } from 'node:stream';
import { describe, expect, test } from 'vitest';
import { JsonlPeer } from '../proc/jsonl-peer.js';
import { FORBIDDEN_CODEX_METHODS, ForbiddenMethodError, guardedPeer } from './forbidden.js';

function createSpyWritable() {
  const chunks: string[] = [];
  let writeCalls = 0;
  let totalBytes = 0;

  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      writeCalls += 1;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      chunks.push(buf.toString('utf8'));
      callback();
    },
  });

  return {
    stream,
    getWriteCalls: () => writeCalls,
    getTotalBytes: () => totalBytes,
    getOutput: () => chunks.join(''),
  };
}

describe('billing/forbidden (N3)', () => {
  test('FORBIDDEN_CODEX_METHODS contains exact credit/nudge methods', () => {
    expect(FORBIDDEN_CODEX_METHODS).toEqual([
      'account/rateLimitResetCredit/consume',
      'account/sendAddCreditsNudgeEmail',
    ]);
  });

  test('blocks forbidden methods on request and notify with zero stream writes on a real JsonlPeer', () => {
    const incoming = new PassThrough();
    const spyOut = createSpyWritable();
    const peer = new JsonlPeer({
      input: incoming,
      output: spyOut.stream,
      omitJsonrpc: true,
    });
    const guarded = guardedPeer(peer, FORBIDDEN_CODEX_METHODS);

    for (const method of FORBIDDEN_CODEX_METHODS) {
      expect(() => guarded.request(method, { amount: 1 })).toThrow(ForbiddenMethodError);
      try {
        guarded.request(method);
        expect.unreachable('Expected guarded.request to throw ForbiddenMethodError');
      } catch (err) {
        expect(err).toBeInstanceOf(ForbiddenMethodError);
        expect((err as ForbiddenMethodError).method).toBe(method);
        expect((err as ForbiddenMethodError).name).toBe('ForbiddenMethodError');
      }

      expect(() => guarded.notify(method, { email: 'user@example.com' })).toThrow(
        ForbiddenMethodError,
      );
      try {
        guarded.notify(method);
        expect.unreachable('Expected guarded.notify to throw ForbiddenMethodError');
      } catch (err) {
        expect(err).toBeInstanceOf(ForbiddenMethodError);
        expect((err as ForbiddenMethodError).method).toBe(method);
      }
    }

    expect(spyOut.getWriteCalls()).toBe(0);
    expect(spyOut.getTotalBytes()).toBe(0);
    expect(spyOut.getOutput()).toBe('');

    guarded.close();
  });

  test('snapshots forbidden list so external array mutation cannot bypass the guard', () => {
    const incoming = new PassThrough();
    const spyOut = createSpyWritable();
    const peer = new JsonlPeer({ input: incoming, output: spyOut.stream });
    const list = ['custom/charge'];
    const guarded = guardedPeer(peer, list);

    list.length = 0;

    expect(() => guarded.request('custom/charge')).toThrow(ForbiddenMethodError);
    expect(() => guarded.notify('custom/charge')).toThrow(ForbiddenMethodError);
    expect(spyOut.getTotalBytes()).toBe(0);

    guarded.close();
  });

  test('passes non-forbidden requests, notifications, server requests, and close through normally', async () => {
    const incoming = new PassThrough();
    const spyOut = createSpyWritable();
    const peer = new JsonlPeer({
      input: incoming,
      output: spyOut.stream,
      omitJsonrpc: true,
    });
    const guarded = guardedPeer(peer, FORBIDDEN_CODEX_METHODS);

    const seenNotifications: Array<{ method: string; params: unknown }> = [];
    guarded.onNotification((method, params) => {
      seenNotifications.push({ method, params });
    });
    guarded.onServerRequest((method, params) => ({ echoMethod: method, params }));

    const pending = guarded.request<{ ok: boolean }>('account/read', { refreshToken: false });
    guarded.notify('initialized');

    const lines = spyOut.getOutput().trim().split('\n');
    expect(lines).toHaveLength(2);
    const req = JSON.parse(lines[0] ?? '') as { id: number; method: string };
    const notif = JSON.parse(lines[1] ?? '') as { method: string };
    expect(req.method).toBe('account/read');
    expect(notif.method).toBe('initialized');

    incoming.write(`${JSON.stringify({ id: req.id, result: { ok: true } })}\n`);
    incoming.write(
      `${JSON.stringify({ method: 'account/rateLimits/updated', params: { p: 1 } })}\n`,
    );
    incoming.write(
      `${JSON.stringify({ id: 'srv-1', method: 'item/commandExecution/requestApproval', params: {} })}\n`,
    );

    await expect(pending).resolves.toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 20));

    expect(seenNotifications).toEqual([{ method: 'account/rateLimits/updated', params: { p: 1 } }]);

    const allWrittenLines = spyOut.getOutput().trim().split('\n');
    expect(allWrittenLines).toHaveLength(3);
    expect(JSON.parse(allWrittenLines[2] ?? '')).toEqual({
      id: 'srv-1',
      result: { echoMethod: 'item/commandExecution/requestApproval', params: {} },
    });

    guarded.close();
    await expect(guarded.request('account/read')).rejects.toThrow(/closed/i);
  });
});
