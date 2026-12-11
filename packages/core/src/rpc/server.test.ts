import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_POLICY_YAML,
  type DispatchTarget,
  migrateRoutingPolicy,
  RoutingPolicySchema,
  RPC_ERROR_CODES,
} from '@hs/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import type { ContextEvidence } from '../billing/provider-context.js';
import { resolveHarnessPaths } from '../config/paths.js';
import { runCoreMain } from '../main.js';
import { generateAuthToken, writeTokenFile } from './auth.js';
import { type RpcServerHandle, startServer } from './server.js';

interface RawPipeClient {
  socket: Socket;
  sendRaw(chunk: string): void;
  sendJson(payload: unknown): void;
  nextMessage(timeoutMs?: number): Promise<Record<string, unknown>>;
  waitNoMessage(ms: number): Promise<boolean>;
  close(): Promise<void>;
}

function createUniquePipePath(): string {
  const id = randomUUID().replace(/-/g, '');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\hs-test-${id}`;
  }
  return join(tmpdir(), `hs-test-${id}.sock`);
}

async function connectRawClient(pipePath: string): Promise<RawPipeClient> {
  const socket = await new Promise<Socket>((resolve, reject) => {
    const sock = connect(pipePath);
    const onError = (err: Error): void => {
      sock.off('connect', onConnect);
      reject(err);
    };
    const onConnect = (): void => {
      sock.off('error', onError);
      resolve(sock);
    };
    sock.once('error', onError);
    sock.once('connect', onConnect);
  });

  const queue: Record<string, unknown>[] = [];
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];
  let buffer = '';

  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let newlineIdx = buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
      buffer = buffer.slice(newlineIdx + 1);
      if (line.trim().length > 0) {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const waiter = waiters.shift();
        if (waiter) {
          waiter(parsed);
        } else {
          queue.push(parsed);
        }
      }
      newlineIdx = buffer.indexOf('\n');
    }
  });

  return {
    socket,
    sendRaw(chunk: string): void {
      socket.write(chunk);
    },
    sendJson(payload: unknown): void {
      socket.write(`${JSON.stringify(payload)}\n`);
    },
    nextMessage(timeoutMs = 3000): Promise<Record<string, unknown>> {
      const queued = queue.shift();
      if (queued) {
        return Promise.resolve(queued);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onMsg);
          if (idx !== -1) {
            waiters.splice(idx, 1);
          }
          reject(new Error(`Timed out waiting for message after ${timeoutMs}ms`));
        }, timeoutMs);
        const onMsg = (msg: Record<string, unknown>): void => {
          clearTimeout(timer);
          resolve(msg);
        };
        waiters.push(onMsg);
      });
    },
    async waitNoMessage(ms: number): Promise<boolean> {
      if (queue.length > 0) {
        return false;
      }
      return new Promise((resolve) => {
        let received = false;
        const onMsg = (msg: Record<string, unknown>): void => {
          received = true;
          queue.unshift(msg);
          clearTimeout(timer);
          resolve(false);
        };
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onMsg);
          if (idx !== -1) {
            waiters.splice(idx, 1);
          }
          if (!received) {
            resolve(true);
          }
        }, ms);
        waiters.push(onMsg);
      });
    },
    close(): Promise<void> {
      return new Promise((resolve) => {
        if (socket.destroyed) {
          resolve();
          return;
        }
        socket.once('close', () => resolve());
        socket.destroy();
      });
    },
  };
}

describe('config/paths', () => {
  it('resolves Windows LOCALAPPDATA and sanitized named pipe path', () => {
    const paths = resolveHarnessPaths({
      platform: 'win32',
      env: {
        LOCALAPPDATA: 'C:\\Users\\João Silva\\AppData\\Local',
        USERNAME: 'João Silva!',
      },
    });

    expect(paths.dataDir).toContain('HarnessStudio');
    expect(paths.tokenPath).toMatch(/core\.token$/);
    expect(paths.dbPath).toMatch(/harness\.db$/);
    expect(paths.pipePath).toBe('\\\\.\\pipe\\harness-studio-Jo_o_Silva');
  });

  it('respects explicit and env overrides for isolated tests', () => {
    const paths = resolveHarnessPaths({
      platform: 'win32',
      env: {
        HARNESS_STUDIO_DATA_DIR: 'C:\\Temp\\hs-iso',
        HARNESS_STUDIO_PIPE: '\\\\.\\pipe\\hs-custom-pipe',
      },
    });

    expect(paths.dataDir).toBe('C:\\Temp\\hs-iso');
    expect(paths.pipePath).toBe('\\\\.\\pipe\\hs-custom-pipe');
  });
});

describe('rpc/server', () => {
  const tempDirs: string[] = [];
  const servers: RpcServerHandle[] = [];
  const clients: RawPipeClient[] = [];

  async function createTestServer(
    extraOptions: Partial<Parameters<typeof startServer>[0]> = {},
  ): Promise<{ server: RpcServerHandle; dataDir: string }> {
    const dataDir = mkdtempSync(join(tmpdir(), 'hs-rpc-test-'));
    tempDirs.push(dataDir);
    const pipePath = createUniquePipePath();
    const server = await startServer({
      dataDir,
      pipePath,
      ...extraOptions,
    });
    servers.push(server);
    return { server, dataDir };
  }

  afterEach(async () => {
    while (clients.length > 0) {
      const client = clients.pop();
      if (client) {
        await client.close();
      }
    }
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('writes a 32-byte hex token to core.token and removes it on close', async () => {
    const { server } = await createTestServer();

    expect(server.token).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(server.tokenPath)).toBe(true);
    expect(readFileSync(server.tokenPath, 'utf8').trim()).toBe(server.token);

    await server.close();
    expect(existsSync(server.tokenPath)).toBe(false);
  });

  it('requires publication and keeps the tool token separate from supervised mutations', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'hs-ipc-roles-'));
    tempDirs.push(dataDir);
    const projectRoot = join(dataDir, 'Projeto IPC');
    mkdirSync(projectRoot);
    const tokenPath = join(dataDir, 'core.token');
    const pipePath = createUniquePipePath();
    const toolToken = generateAuthToken();
    const desktopToken = generateAuthToken();
    let earlyClosed: Promise<void> | undefined;
    let sequence = 0;
    async function call(client: RawPipeClient, method: string, params: Record<string, unknown>) {
      client.sendJson({ jsonrpc: '2.0', id: ++sequence, method, params });
      const reply = await client.nextMessage();
      expect(reply.id).toBe(sequence);
      return reply;
    }
    function hello(client: RawPipeClient, token: string) {
      return call(client, 'core.hello', { token, client: 'desktop', protocolVersion: 1 });
    }
    const server = await startServer({
      dataDir,
      pipePath,
      tokenPath,
      token: toolToken,
      supervision: {
        desktopToken,
        async publish() {
          expect(existsSync(tokenPath)).toBe(false);
          const early = await connectRawClient(pipePath);
          clients.push(early);
          earlyClosed = new Promise((resolve) => early.socket.once('close', resolve));
          expect((await hello(early, toolToken)).error).toMatchObject({
            code: RPC_ERROR_CODES.UNAUTHORIZED,
          });
          writeTokenFile(tokenPath, toolToken);
        },
      },
    });
    servers.push(server);
    expect(earlyClosed).toBeDefined();
    await earlyClosed;
    const tool = await connectRawClient(pipePath);
    const desktop = await connectRawClient(pipePath);
    clients.push(tool, desktop);
    expect((await call(tool, 'core.ping', {})).error).toMatchObject({
      code: RPC_ERROR_CODES.UNAUTHORIZED,
    });
    for (const rejected of ['', generateAuthToken()]) {
      expect((await hello(tool, rejected)).error).toMatchObject({
        code: RPC_ERROR_CODES.UNAUTHORIZED,
      });
    }
    expect((await hello(tool, readFileSync(tokenPath, 'utf8').trim())).error).toBeUndefined();
    expect((await call(tool, 'core.ping', {})).result).toEqual({ ok: true });
    expect((await call(tool, 'projects.list', {})).result).toEqual([]);
    for (const method of [
      'projects.add',
      'settings.set',
      'attestations.set',
      'scripts.run',
      'unknown',
    ]) {
      expect((await call(tool, method, {})).error).toMatchObject({
        data: { code: 'E_IPC_ROLE_REQUIRED' },
      });
    }
    expect((await hello(desktop, desktopToken)).error).toBeUndefined();
    expect((await call(desktop, 'projects.add', { rootPath: projectRoot })).error).toMatchObject({
      data: { code: 'E_IPC_EXACT_ROOT_REQUIRED' },
    });
    expect(
      (await call(desktop, 'projects.add', { rootPath: projectRoot, exactRoot: true })).error,
    ).toBeUndefined();
    expect(
      (await call(desktop, 'settings.set', { key: 'unlisted', value: true })).error,
    ).toMatchObject({ data: { code: 'E_IPC_SETTING_SCOPE' } });
    expect(
      (await call(desktop, 'settings.set', { key: 'locale', value: 'pt-BR' })).error,
    ).toBeUndefined();
    expect(
      (
        await call(desktop, 'attestations.set', {
          provider: 'codex',
          name: 'usage_credits_off',
          value: true,
        })
      ).error,
    ).toMatchObject({ data: { code: 'E_IPC_ATTESTATION_SCOPE' } });
    expect(
      (
        await call(desktop, 'attestations.set', {
          provider: 'claude',
          name: 'usage_credits_off',
          value: false,
          nativeRevision: 'revoke',
        })
      ).error,
    ).toBeUndefined();
    const projectId = server.projects.list()[0]?.id;
    expect(projectId).toBeDefined();
    desktop.sendJson({
      jsonrpc: '2.0',
      id: ++sequence,
      method: 'projects.remove',
      params: { id: projectId },
    });
    expect(await desktop.nextMessage()).toMatchObject({
      method: 'projects.removed',
      params: { id: projectId },
    });
    expect(await desktop.nextMessage()).toMatchObject({ id: sequence, result: {} });
    expect((await call(tool, 'projects.list', {})).result).toEqual([]);
    await server.close();
    expect(existsSync(tokenPath)).toBe(false);

    const nextToken = generateAuthToken();
    const restarted = await startServer({
      dataDir,
      pipePath,
      tokenPath,
      token: nextToken,
      supervision: {
        desktopToken: generateAuthToken(),
        async publish() {
          writeTokenFile(tokenPath, nextToken);
        },
      },
    });
    servers.push(restarted);
    const client = await connectRawClient(pipePath);
    clients.push(client);
    for (const old of [toolToken, desktopToken]) {
      expect((await hello(client, old)).error).toMatchObject({
        code: RPC_ERROR_CODES.UNAUTHORIZED,
      });
    }
    expect((await hello(client, nextToken)).error).toBeUndefined();
  });

  it('closes pending clients and releases ownership if secured publication fails', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'hs-ipc-publication-'));
    tempDirs.push(dataDir);
    const pipePath = createUniquePipePath();
    const tokenPath = join(dataDir, 'core.token');
    const token = generateAuthToken();
    await expect(
      startServer({
        dataDir,
        pipePath,
        tokenPath,
        token,
        supervision: {
          desktopToken: generateAuthToken(),
          async publish() {
            const client = await connectRawClient(pipePath);
            clients.push(client);
            writeTokenFile(tokenPath, token);
            throw new Error('fixture publication failed');
          },
        },
      }),
    ).rejects.toThrow('fixture publication failed');
    expect(existsSync(tokenPath)).toBe(false);
    const retry = await startServer({ dataDir, pipePath, tokenPath });
    servers.push(retry);
    expect(retry.token).not.toBe(token);
  });

  it.each(['same pipe', 'different pipe'])(
    'preserves the active token and allows reconnect and restart when a second core requests the %s',
    async (mode) => {
      const { server, dataDir } = await createTestServer();
      const otherPipe = mode === 'same pipe' ? server.pipePath : createUniquePipePath();
      let duplicate: RpcServerHandle | undefined;
      try {
        await expect(
          startServer({ dataDir, pipePath: otherPipe }).then((value) => {
            duplicate = value;
          }),
        ).rejects.toMatchObject({ code: 'EADDRINUSE' });
        expect(existsSync(server.tokenPath)).toBe(true);
        expect(readFileSync(server.tokenPath, 'utf8').trim() === server.token).toBe(true);

        async function verifyConnection(active: RpcServerHandle) {
          const client = await connectRawClient(active.pipePath);
          clients.push(client);
          client.sendJson({
            jsonrpc: '2.0',
            id: 1,
            method: 'core.hello',
            params: {
              token: readFileSync(active.tokenPath, 'utf8').trim(),
              client: 'reconnect',
              protocolVersion: 1,
            },
          });
          expect((await client.nextMessage()).result).toMatchObject({
            coreVersion: active.coreVersion,
          });
          await client.close();
        }

        await verifyConnection(server);
        await server.close();
        const restarted = await startServer({ dataDir, pipePath: server.pipePath });
        servers.push(restarted);
        await verifyConnection(restarted);
      } finally {
        await duplicate?.close();
      }
    },
  );

  it('on close, never removes a token file that another core has since written (QA-A orphan shutdown)', async () => {
    const { server } = await createTestServer();
    const newerToken = 'f'.repeat(64);
    writeFileSync(server.tokenPath, `${newerToken}\n`, 'utf8');

    await server.close();
    expect(existsSync(server.tokenPath)).toBe(true);
    expect(readFileSync(server.tokenPath, 'utf8').trim()).toBe(newerToken);
  });

  it('rejects calls before core.hello, wrong token, and wrong protocolVersion with -32001', async () => {
    const { server } = await createTestServer();
    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    // Pre-hello call -> -32001
    client.sendJson({ jsonrpc: '2.0', id: 1, method: 'core.ping', params: {} });
    const preHello = await client.nextMessage();
    expect(preHello.id).toBe(1);
    expect((preHello.error as { code: number }).code).toBe(RPC_ERROR_CODES.UNAUTHORIZED);

    // Wrong token -> -32001
    client.sendJson({
      jsonrpc: '2.0',
      id: 2,
      method: 'core.hello',
      params: { token: '0'.repeat(64), client: 'test', protocolVersion: 1 },
    });
    const badToken = await client.nextMessage();
    expect(badToken.id).toBe(2);
    expect((badToken.error as { code: number }).code).toBe(RPC_ERROR_CODES.UNAUTHORIZED);

    // Wrong protocolVersion -> -32001
    client.sendJson({
      jsonrpc: '2.0',
      id: 3,
      method: 'core.hello',
      params: { token: server.token, client: 'test', protocolVersion: 2 },
    });
    const badVersion = await client.nextMessage();
    expect(badVersion.id).toBe(3);
    expect((badVersion.error as { code: number }).code).toBe(RPC_ERROR_CODES.UNAUTHORIZED);

    // Still unauthorized after failed handshakes
    client.sendJson({ jsonrpc: '2.0', id: 4, method: 'core.ping', params: {} });
    const stillUnauth = await client.nextMessage();
    expect((stillUnauth.error as { code: number }).code).toBe(RPC_ERROR_CODES.UNAUTHORIZED);
  });

  it('completes core.hello handshake, answers core.ping, and enforces JSON-RPC error codes', async () => {
    const { server } = await createTestServer();
    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    const hello = await client.nextMessage();
    expect(hello.result).toEqual({
      coreVersion: server.coreVersion,
      schemaVersion: server.schemaVersion,
    });

    // core.ping ok
    client.sendJson({ jsonrpc: '2.0', id: 2, method: 'core.ping', params: {} });
    const ping = await client.nextMessage();
    expect(ping.result).toEqual({ ok: true });

    // Nonexistent method -> -32601
    client.sendJson({ jsonrpc: '2.0', id: 3, method: 'does.not.exist', params: {} });
    const notFound = await client.nextMessage();
    expect((notFound.error as { code: number }).code).toBe(RPC_ERROR_CODES.METHOD_NOT_FOUND);

    // Invalid params -> -32602
    client.sendJson({ jsonrpc: '2.0', id: 4, method: 'settings.get', params: {} });
    const badParams = await client.nextMessage();
    expect((badParams.error as { code: number }).code).toBe(RPC_ERROR_CODES.INVALID_PARAMS);

    // Malformed JSON -> -32700
    client.sendRaw('{not valid json\n');
    const parseErr = await client.nextMessage();
    expect(parseErr.id).toBeNull();
    expect((parseErr.error as { code: number }).code).toBe(RPC_ERROR_CODES.PARSE_ERROR);

    // Invalid JSON-RPC request -> -32600
    client.sendJson({ jsonrpc: '1.0', id: 5, method: 'core.ping' });
    const invalidReq = await client.nextMessage();
    expect((invalidReq.error as { code: number }).code).toBe(RPC_ERROR_CODES.INVALID_REQUEST);

    // Partial chunk framing works seamlessly
    const chunkedPayload = `${JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'core.ping', params: {} })}\n`;
    client.sendRaw(chunkedPayload.slice(0, 15));
    client.sendRaw(chunkedPayload.slice(15));
    const chunkedResp = await client.nextMessage();
    expect(chunkedResp.id).toBe(6);
    expect(chunkedResp.result).toEqual({ ok: true });
  });

  it('broadcasts notifications to 2 authenticated clients without leaking to unauthenticated clients', async () => {
    const { server } = await createTestServer();
    const clientA = await connectRawClient(server.pipePath);
    const clientB = await connectRawClient(server.pipePath);
    const unauthClient = await connectRawClient(server.pipePath);
    clients.push(clientA, clientB, unauthClient);

    clientA.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'client-a', protocolVersion: 1 },
    });
    clientB.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'client-b', protocolVersion: 1 },
    });

    await clientA.nextMessage();
    await clientB.nextMessage();

    server.broadcast('core.status', { state: 'ready', detail: 'connected' });

    const [msgA, msgB, noLeak] = await Promise.all([
      clientA.nextMessage(),
      clientB.nextMessage(),
      unauthClient.waitNoMessage(150),
    ]);

    expect(msgA).toEqual({
      jsonrpc: '2.0',
      method: 'core.status',
      params: { state: 'ready', detail: 'connected' },
    });
    expect(msgB).toEqual(msgA);
    expect(noLeak).toBe(true);
  });

  it('previews the exact local target over IPC without registering dispatch.send', async () => {
    const { server, dataDir } = await createTestServer();
    const project = server.repos.projects.add({ rootPath: dataDir, allowedProviders: ['codex'] });
    const client = await connectRawClient(server.pipePath);
    clients.push(client);
    let id = 0;
    const call = async (method: string, params: object) => {
      client.sendJson({ jsonrpc: '2.0', id: ++id, method, params });
      return client.nextMessage();
    };
    await call('core.hello', { token: server.token, client: 'vitest', protocolVersion: 1 });

    const options = (await call('dispatch.options', { projectId: project.id })).result as Array<{
      target: DispatchTarget;
    }>;
    expect(options.length).toBeGreaterThan(0);
    expect(options.every(({ target }) => target.provider === 'codex')).toBe(true);
    const target = options[0]?.target;
    const request = { projectId: project.id, taskClass: 'N1', target };
    const durations: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      const start = performance.now();
      const preview = await call('dispatch.preview', request);
      durations.push(performance.now() - start);
      expect(preview.result).toMatchObject({ accepted: false, target: { target } });
    }
    durations.sort((first, second) => first - second);
    console.info(`dispatch.preview IPC p95 = ${durations[23]?.toFixed(2)} ms (25 requests)`);
    expect(await call('dispatch.preview', { ...request, access: 'write' })).toMatchObject({
      result: { accepted: false, reason: 'write_requires_isolation' },
    });
    expect(
      await call('dispatch.preview', { ...request, target: { ...target, model: 'not-allowed' } }),
    ).toMatchObject({
      result: { accepted: false, reason: 'target_not_allowed' },
    });
    expect(await call('dispatch.preview', { ...request, worktree: '..' })).toMatchObject({
      error: { code: RPC_ERROR_CODES.INVALID_PARAMS },
    });
    expect(await call('dispatch.send', request)).toMatchObject({
      error: { code: RPC_ERROR_CODES.METHOD_NOT_FOUND },
    });

    const now = Date.now();
    if (!target?.effort) throw new Error('Missing effort in preview fixture');
    const exact = { ...target, effort: target.effort, serviceTier: 'standard' as const };
    const contexts = server.repos.providerContexts;
    const identity = {
      mode: 'subscription',
      nativeAccountId: 'account-fixture',
      nativeWorkspaceId: 'workspace-fixture',
      plan: 'codex:team',
      planRaw: 'team',
      source: 'fixture',
    } as const;
    const account = contexts.finishDiscovery(contexts.beginDiscovery('codex'), identity);
    if (!account) throw new Error('Missing authenticated fixture');
    const stamp = { observedAt: Date.now(), expiresAt: now + 60_000, source: 'fixture' };
    const snapshot: ContextEvidence = {
      capabilities: [
        { ...stamp, target: exact, effectiveTarget: exact, action: 'read_only_session' },
      ],
      coverage: [
        {
          ...stamp,
          projectId: project.id,
          projectRoot: project.rootPath,
          target: exact,
          action: 'read_only_session',
          verdict: 'included',
          quotaWindows: [{ bucket: 'general', window: '5h' }],
        },
      ],
      attestations: [],
      quota: [
        {
          providerId: 'codex',
          plan: 'codex:team',
          bucket: 'general',
          window: '5h',
          state: 'observed',
          usedPct: 20,
          remainingFraction: 0.8,
          readAt: new Date(stamp.observedAt).toISOString(),
          resetsAt: new Date(now + 60_000).toISOString(),
          reason: null,
          lastValid: null,
          rawRef: null,
          source: 'fixture',
        },
      ],
    };
    expect(contexts.recordEvidence(account, snapshot)).toBe(true);
    expect(await call('dispatch.preview', { ...request, target: exact })).toMatchObject({
      result: { accepted: true, target: { target: exact }, reason: 'target_verified' },
    });
    expect(await call('dispatch.preview', request)).toMatchObject({
      result: { accepted: false, reason: 'capability_unverified' },
    });
    const nextDiscovery = contexts.beginDiscovery('codex');
    expect(await call('dispatch.preview', { ...request, target: exact })).toMatchObject({
      result: { accepted: false, reason: 'coverage_unverified' },
    });
    const reverified = contexts.finishDiscovery(nextDiscovery, identity);
    if (!reverified) throw new Error('Missing refreshed context');
    expect(reverified.generation).toBe(account.generation);
    expect(await call('dispatch.preview', { ...request, target: exact })).toMatchObject({
      result: { accepted: false, reason: 'coverage_unverified' },
    });
    expect(contexts.recordEvidence(account, snapshot)).toBe(false);
    expect(contexts.recordEvidence(reverified, snapshot)).toBe(true);
    expect(await call('dispatch.preview', { ...request, target: exact })).toMatchObject({
      result: { accepted: true, reason: 'target_verified' },
    });
    expect(
      await call('dispatch.preview', { ...request, taskClass: 'N3', target: exact }),
    ).toMatchObject({
      result: { accepted: false, reason: 'target_not_allowed' },
    });
    const policy = migrateRoutingPolicy(RoutingPolicySchema.parse(parse(DEFAULT_POLICY_YAML)));
    policy.budget.quota_floor_pct = 90;
    const yaml = stringify(policy);
    server.repos.routingPolicies.append({
      projectId: project.id,
      yaml,
      yamlSha256: createHash('sha256').update(yaml).digest('hex'),
    });
    expect(await call('dispatch.preview', { ...request, target: exact })).toMatchObject({
      result: { accepted: false, reason: 'quota_floor' },
    });
    const changed = contexts.finishDiscovery(contexts.beginDiscovery('codex'), {
      ...identity,
      nativeWorkspaceId: 'different-workspace-fixture',
    });
    expect(changed?.generation).toBeGreaterThan(account.generation);
    expect(contexts.recordEvidence(reverified, snapshot)).toBe(false);
    expect(await call('dispatch.preview', { ...request, target: exact })).toMatchObject({
      result: { accepted: false, reason: 'coverage_unverified' },
    });
    expect(await call('dispatch.send', { ...request, target: exact })).toMatchObject({
      error: { code: RPC_ERROR_CODES.METHOD_NOT_FOUND },
    });
  });

  it('handles settings (with gemini_dock defaults), capabilities, attestations, quota, perf.mark, and custom methods', async () => {
    const perfMarks: Array<{ name: 'first-useful-data'; ms: number }> = [];
    const { server } = await createTestServer({
      onPerfMark(mark) {
        perfMarks.push(mark);
      },
    });
    server.registry.register('custom.echo', {
      paramsSchema: z.object({ text: z.string() }),
      handler: (params) => ({ echoed: (params as { text: string }).text }),
    });

    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    await client.nextMessage();

    // gemini_dock default settings
    client.sendJson({
      jsonrpc: '2.0',
      id: 2,
      method: 'settings.get',
      params: { key: 'gemini_dock' },
    });
    const dockDefault = await client.nextMessage();
    expect(dockDefault.result).toEqual({
      onUndock: 'minimize',
      autoFullscreenOnDispatch: true,
      splitPreset: 'auto',
      preferredBrowserProfile: null,
    });

    // Invalid gemini_dock value rejected with -32602
    client.sendJson({
      jsonrpc: '2.0',
      id: 3,
      method: 'settings.set',
      params: { key: 'gemini_dock', value: { onUndock: 'explode' } },
    });
    const invalidDock = await client.nextMessage();
    expect((invalidDock.error as { code: number }).code).toBe(RPC_ERROR_CODES.INVALID_PARAMS);

    // Valid gemini_dock update persisted and merged with defaults
    client.sendJson({
      jsonrpc: '2.0',
      id: 4,
      method: 'settings.set',
      params: {
        key: 'gemini_dock',
        value: { onUndock: 'keep_behind', splitPreset: '58_42' },
      },
    });
    const setDock = await client.nextMessage();
    expect(setDock.result).toEqual({});

    client.sendJson({
      jsonrpc: '2.0',
      id: 5,
      method: 'settings.get',
      params: { key: 'gemini_dock' },
    });
    const dockUpdated = await client.nextMessage();
    expect(dockUpdated.result).toEqual({
      onUndock: 'keep_behind',
      autoFullscreenOnDispatch: true,
      splitPreset: '58_42',
      preferredBrowserProfile: null,
    });

    // capabilities.list returns seeded M0 rows
    client.sendJson({ jsonrpc: '2.0', id: 6, method: 'capabilities.list', params: {} });
    const caps = await client.nextMessage();
    expect(Array.isArray(caps.result)).toBe(true);
    expect((caps.result as unknown[]).length).toBe(72);

    // attestations.set + attestations.list
    client.sendJson({
      jsonrpc: '2.0',
      id: 7,
      method: 'attestations.set',
      params: { provider: 'claude', name: 'usage_credits_off', value: true },
    });
    expect((await client.nextMessage()).result).toEqual({});

    client.sendJson({ jsonrpc: '2.0', id: 8, method: 'attestations.list', params: {} });
    const attestations = (await client.nextMessage()).result as Array<{
      provider: string;
      name: string;
      value: boolean;
    }>;
    expect(attestations).toHaveLength(1);
    expect(attestations[0]).toMatchObject({
      provider: 'claude',
      name: 'usage_credits_off',
      value: true,
    });

    // quota.list returns persisted windows
    server.repos.quota.insertSnapshot({
      providerId: 'codex',
      plan: 'codex:team',
      bucket: 'primary',
      window: '5h',
      state: 'observed',
      usedPct: 24,
      remainingFraction: 0.76,
      source: 'codex-appserver',
    });
    client.sendJson({ jsonrpc: '2.0', id: 9, method: 'quota.list', params: { provider: 'codex' } });
    const quotas = (await client.nextMessage()).result as Array<{
      providerId: string;
      usedPct: number;
    }>;
    expect(quotas).toHaveLength(1);
    expect(quotas[0]).toMatchObject({ providerId: 'codex', usedPct: 24 });

    // perf.mark
    client.sendJson({
      jsonrpc: '2.0',
      id: 10,
      method: 'perf.mark',
      params: { name: 'first-useful-data', ms: 412 },
    });
    expect((await client.nextMessage()).result).toEqual({});
    expect(perfMarks).toEqual([{ name: 'first-useful-data', ms: 412 }]);

    // custom registered method
    client.sendJson({
      jsonrpc: '2.0',
      id: 11,
      method: 'custom.echo',
      params: { text: 'olá ação' },
    });
    expect((await client.nextMessage()).result).toEqual({ echoed: 'olá ação' });
  });

  it('rejects extra billing through settings.set and reports the enforced guard for legacy data', async () => {
    const { server } = await createTestServer();
    server.repos.settings.set('allow_additional_billing', true);
    const client = await connectRawClient(server.pipePath);
    clients.push(client);
    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    expect((await client.nextMessage()).error).toBeUndefined();
    client.sendJson({
      jsonrpc: '2.0',
      id: 2,
      method: 'settings.set',
      params: { key: 'allow_additional_billing', value: true },
    });
    expect.soft((await client.nextMessage()).error).toMatchObject({
      code: RPC_ERROR_CODES.INVALID_PARAMS,
    });
    client.sendJson({
      jsonrpc: '2.0',
      id: 3,
      method: 'settings.get',
      params: { key: 'allow_additional_billing' },
    });
    expect((await client.nextMessage()).result).toBe(false);
  });

  it('validates settings.set theme_name: accepts midnight|violet|neon and rejects others', async () => {
    const { server } = await createTestServer();
    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    await client.nextMessage();

    let id = 2;
    for (const name of ['midnight', 'violet', 'neon']) {
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.set',
        params: { key: 'theme_name', value: name },
      });
      expect((await client.nextMessage()).result).toEqual({});
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.get',
        params: { key: 'theme_name' },
      });
      expect((await client.nextMessage()).result).toBe(name);
    }

    for (const bad of ['midnight-violet', 'neon-abyss', 'dark', '', 42, null]) {
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.set',
        params: { key: 'theme_name', value: bad },
      });
      const rejected = await client.nextMessage();
      expect((rejected.error as { code: number }).code).toBe(RPC_ERROR_CODES.INVALID_PARAMS);
    }

    client.sendJson({
      jsonrpc: '2.0',
      id: id++,
      method: 'settings.get',
      params: { key: 'theme_name' },
    });
    expect((await client.nextMessage()).result).toBe('neon');
  });

  it('validates settings.set quota_orb_mode: accepts compact|percent and rejects others', async () => {
    const { server } = await createTestServer();
    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    await client.nextMessage();

    let id = 2;
    for (const mode of ['compact', 'percent']) {
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.set',
        params: { key: 'quota_orb_mode', value: mode },
      });
      expect((await client.nextMessage()).result).toEqual({});
    }
    for (const bad of ['expanded', '', 42, null]) {
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.set',
        params: { key: 'quota_orb_mode', value: bad },
      });
      const rejected = await client.nextMessage();
      expect((rejected.error as { code: number }).code).toBe(RPC_ERROR_CODES.INVALID_PARAMS);
    }
  });

  it('validates settings.set locale: accepts pt-BR|en|es and rejects others', async () => {
    const { server } = await createTestServer();
    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    await client.nextMessage();

    let id = 2;
    for (const name of ['pt-BR', 'en', 'es']) {
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.set',
        params: { key: 'locale', value: name },
      });
      expect((await client.nextMessage()).result).toEqual({});
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.get',
        params: { key: 'locale' },
      });
      expect((await client.nextMessage()).result).toBe(name);
    }

    for (const bad of ['fr', 'pt', 'EN', 'es-MX', '', 42, null]) {
      client.sendJson({
        jsonrpc: '2.0',
        id: id++,
        method: 'settings.set',
        params: { key: 'locale', value: bad },
      });
      const rejected = await client.nextMessage();
      expect((rejected.error as { code: number }).code).toBe(RPC_ERROR_CODES.INVALID_PARAMS);
    }

    client.sendJson({
      jsonrpc: '2.0',
      id: id++,
      method: 'settings.get',
      params: { key: 'locale' },
    });
    expect((await client.nextMessage()).result).toBe('es');
  });

  it('rejects oversized NDJSON lines with -32600 and stays healthy for subsequent calls', async () => {
    const { server } = await createTestServer({ maxLineBytes: 256 });
    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    await client.nextMessage();

    client.sendRaw(`${'x'.repeat(512)}\n`);
    const errResp = await client.nextMessage();
    expect(errResp.id).toBeNull();
    expect((errResp.error as { code: number }).code).toBe(RPC_ERROR_CODES.INVALID_REQUEST);

    client.sendJson({ jsonrpc: '2.0', id: 2, method: 'core.ping', params: {} });
    const pingResp = await client.nextMessage();
    expect(pingResp.id).toBe(2);
    expect(pingResp.result).toEqual({ ok: true });
  });

  it('appends perf.mark entries to <dataDir>/logs/perf.ndjson best-effort and recreates logs dir', async () => {
    const { server, dataDir } = await createTestServer();
    const client = await connectRawClient(server.pipePath);
    clients.push(client);

    client.sendJson({
      jsonrpc: '2.0',
      id: 1,
      method: 'core.hello',
      params: { token: server.token, client: 'vitest', protocolVersion: 1 },
    });
    await client.nextMessage();

    // Remove logs dir to verify perf.mark recreates it safely.
    const logsDir = join(dataDir, 'logs');
    rmSync(logsDir, { recursive: true, force: true });

    client.sendJson({
      jsonrpc: '2.0',
      id: 2,
      method: 'perf.mark',
      params: { name: 'first-useful-data', ms: 345 },
    });
    expect((await client.nextMessage()).result).toEqual({});

    const perfFile = join(logsDir, 'perf.ndjson');
    expect(existsSync(perfFile)).toBe(true);
    const lines = readFileSync(perfFile, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as { t: string; name: string; ms: number });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ name: 'first-useful-data', ms: 345 });
    expect(Number.isNaN(Date.parse(lines[0]?.t ?? ''))).toBe(false);

    // Replace logs dir with a regular file so appending fails; perf.mark must stay non-fatal.
    rmSync(logsDir, { recursive: true, force: true });
    writeFileSync(logsDir, 'blocked', 'utf8');
    client.sendJson({
      jsonrpc: '2.0',
      id: 3,
      method: 'perf.mark',
      params: { name: 'first-useful-data', ms: 500 },
    });
    expect((await client.nextMessage()).result).toEqual({});
  });

  it('runCoreMain emits a token-free ready line on stdout', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'hs-main-test-'));
    tempDirs.push(dataDir);
    const pipePath = createUniquePipePath();
    let stdout = '';

    const server = await runCoreMain({
      dataDir,
      pipePath,
      installSignalHandlers: false,
      // Never let a test exercise the real quota CLIs (no-turn guard).
      readers: {},
      stdout(chunk) {
        stdout += chunk;
      },
      stderr() {},
    });
    servers.push(server);

    expect(stdout).not.toContain(server.token);
    const ready = JSON.parse(stdout.trim()) as Record<string, unknown>;
    expect(ready).toEqual({
      event: 'ready',
      pipePath: server.pipePath,
      coreVersion: server.coreVersion,
      schemaVersion: server.schemaVersion,
    });
  });
});
