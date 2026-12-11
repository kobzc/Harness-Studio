import { readdirSync, readFileSync } from 'node:fs';
import { expect, expectTypeOf, test } from 'vitest';
import {
  CAPABILITY_KEYS,
  type Capability,
  type CapabilityKey,
  CapabilitySchema,
  type HarnessEvent,
  HarnessEventSchema,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type ModelRef,
  ModelRefSchema,
  RPC_NOTIFICATION_NAMES,
  type RpcMethodName,
  type RpcMethods,
  type RpcNotificationName,
} from './index.js';

test('ModelRefSchema, HarnessEventSchema, and CapabilitySchema validate D.1 shapes', () => {
  const model = ModelRefSchema.parse({
    providerId: 'codex',
    runtimeId: 'codex-appserver',
    nativeModelId: 'gpt-6.1-terra',
    effort: 'high',
    speed: 'standard',
    displayName: 'GPT-6.1 Terra',
  });
  expectTypeOf(model).toEqualTypeOf<ModelRef>();
  expect(() => ModelRefSchema.parse({ ...model, speed: 'hyper' })).toThrow();

  const event = HarnessEventSchema.parse({
    eventId: '01JEXAMPLE0000000000000000',
    ts: '2026-12-03T18:00:00Z',
    projectId: 'proj-1',
    taskId: null,
    runId: 'run-1',
    turnId: 'turn-1',
    providerId: 'claude',
    origin: 'native',
    type: 'turn.completed',
    causationId: null,
    depth: 0,
    payload: { ok: true },
    rawRef: 'raw/2026-12-03/run-1.ndjson#L12',
  });
  expectTypeOf(event).toEqualTypeOf<HarnessEvent>();
  expect(() => HarnessEventSchema.parse({ ...event, depth: -1 })).toThrow();

  expect(CAPABILITY_KEYS).toHaveLength(18);
  expectTypeOf<CapabilityKey>().toEqualTypeOf<(typeof CAPABILITY_KEYS)[number]>();

  const cap = CapabilitySchema.parse({
    state: 'supported',
    source: 'probe',
    probedAt: '2026-12-03T18:00:00Z',
    cliVersion: '1.2.3',
    evidenceRef: 'fixtures/codex/1.2.3/probe/stream.ndjson',
  });
  expectTypeOf(cap).toEqualTypeOf<Capability>();
});

test('RpcMethods and notifications expose v0.1 JSON-RPC 2.0 contracts', () => {
  expect(RPC_NOTIFICATION_NAMES).toEqual([
    'projects.removed',
    'quota.updated',
    'storage.pressure',
    'verify.progress',
    'policy.updated',
    'run.event',
    'draft.created',
    'core.status',
  ]);
  expectTypeOf<RpcNotificationName>().toEqualTypeOf<
    | 'projects.removed'
    | 'quota.updated'
    | 'storage.pressure'
    | 'verify.progress'
    | 'policy.updated'
    | 'run.event'
    | 'draft.created'
    | 'core.status'
  >();

  expectTypeOf<RpcMethodName>().toEqualTypeOf<keyof RpcMethods>();
  expectTypeOf<JsonRpcRequest<'core.ping'>['method']>().toEqualTypeOf<'core.ping'>();
  expectTypeOf<JsonRpcResponse<'core.hello'>>().not.toBeNever();
  expectTypeOf<JsonRpcNotification<'core.status'>['method']>().toEqualTypeOf<'core.status'>();
});

test('runtime sources in packages/protocol never import node:* modules', () => {
  const srcDir = new URL('.', import.meta.url);
  const runtimeFiles = readdirSync(srcDir).filter(
    (name: string) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
  );
  expect(runtimeFiles.length).toBeGreaterThan(0);

  for (const file of runtimeFiles) {
    const content = readFileSync(new URL(file, srcDir), 'utf8');
    expect(content).not.toMatch(/['"]node:/);
    expect(content).not.toMatch(/\b(process|Buffer|__dirname|__filename)\b/);
  }
});
