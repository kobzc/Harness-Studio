import { RPC_ERROR_CODES, StoragePolicySchema, StorageSelectionSchema } from '@hs/protocol';
import { z } from 'zod';
import { ACTIVE_PROJECT_SETTING_KEY } from '../projects/service.js';
import { type RpcCallContext, RpcError, type RpcMethodRegistry } from '../rpc/methods.js';
import { toArtifact } from './protection.js';
import { runConfirmedStorageAction } from './scripts.js';
import type { StorageService } from './service.js';

const empty = z.strictObject({}).default({});
const list = z.strictObject({
  projectId: z.string().min(1).max(80).optional(),
  before: z.ulid().optional(),
});
const pin = z.strictObject({ id: z.ulid(), pinned: z.boolean() });
const decision = z.strictObject({ id: z.ulid(), protected: z.boolean() });
const describe = StorageSelectionSchema.extend({ digest: z.string().regex(/^[a-f0-9]{64}$/) });
const apply = describe.extend({ nativeApproved: z.literal(true) });
const maintenance = z.strictObject({
  mode: z.enum(['incremental', 'full']),
  nativeApproved: z.literal(true),
});
const worktree = z.strictObject({
  projectId: z.string().min(1).max(80),
  runId: z.string().min(1).max(80),
});
const desktop = (ctx: RpcCallContext) => {
  if (!ctx.supervised)
    throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The supervised desktop is required.');
};

export function registerStorageMethods(registry: RpcMethodRegistry, storage: StorageService) {
  const assertActive = (projectId: string) => {
    if (storage.catalog.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) !== projectId)
      throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The selected project changed.');
  };
  function method<T extends z.ZodType>(
    name: string,
    paramsSchema: T,
    handle: (params: z.output<T>) => unknown,
  ) {
    registry.register(name, {
      paramsSchema,
      handler: (raw, ctx) => {
        desktop(ctx);
        return handle(raw as z.output<T>);
      },
    });
  }
  method('storage.audit', empty, () => storage.audit());
  method('storage.artifacts', list, ({ projectId, before }) =>
    storage.catalog.list(projectId, before).map(toArtifact),
  );
  method('storage.policy', empty, () => storage.catalog.policy());
  method('storage.policy.set', StoragePolicySchema, (policy) => storage.catalog.policySet(policy));
  method('storage.pin.set', pin, ({ id, pinned }) => {
    storage.catalog.pin(id, pinned);
    return {};
  });
  method('storage.decision.set', decision, ({ id, protected: protect }) => {
    if (protect) storage.catalog.protect(id, 'active_architectural_decision', 'user');
    else storage.catalog.release(id, 'active_architectural_decision', 'user');
    return {};
  });
  method('storage.archive.preview', StorageSelectionSchema, ({ action, ids }) =>
    storage.retention.preview(action, ids),
  );
  method('storage.archive.describe', describe, ({ action, ids, digest }) =>
    storage.retention.describe(action, ids, digest),
  );
  method('storage.retention.execute', apply, ({ action, ids, digest }) =>
    runConfirmedStorageAction(storage, action, { ids, digest }),
  );
  method('storage.journal', empty, () => storage.catalog.journal());
  method('storage.sqlite.maintenancePreview', empty, () => storage.maintenance.preview());
  method('storage.sqlite.maintenance', maintenance, ({ mode }) => {
    if (storage.retention.pending) throw new Error('Retention is running.');
    return storage.maintenance.execute(mode);
  });
  method('storage.pressure.status', empty, () => storage.pressure.status());
  method('storage.worktree.preview', worktree, async ({ projectId, runId }) => {
    assertActive(projectId);
    const { name, reasons, digest } = await storage.worktrees.preview(projectId, runId);
    return { name, reasons, digest };
  });
  method(
    'storage.worktree.remove',
    worktree.extend({
      digest: z.string().regex(/^[a-f0-9]{64}$/),
      nativeApproved: z.literal(true),
    }),
    ({ projectId, runId, digest }) =>
      storage.worktrees.remove(projectId, runId, digest, () => assertActive(projectId)),
  );
}
