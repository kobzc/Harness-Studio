import type { RetentionAction } from '@hs/protocol';
import { z } from 'zod';
import type { ScriptRegistry } from '../scripts-registry/registry.js';
import type { StorageService } from './service.js';

const SCRIPT_ACTIONS = {
  archive: 'storage.archive-execute',
  restore: 'storage.restore',
  prune: 'storage.prune-rebuildable',
} as const;

const retentionInput = z.strictObject({
  ids: z.array(z.ulid()).min(1).max(50),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export function registerStorageScripts(registry: ScriptRegistry, storage: StorageService) {
  registry.register({
    id: 'storage.audit',
    version: '1',
    effects: { readOnly: true, writePaths: [] },
    limits: { timeoutS: 20, maxStdoutKb: 4096 },
    policy: ['n0'],
    inputSchema: z.strictObject({}),
    outputSchema: z
      .object({ asOf: z.iso.datetime(), physicalTotalBytes: z.int().nonnegative() })
      .passthrough(),
    executor: { kind: 'handler', run: async () => ({ ...(await storage.audit()) }) },
  });
  for (const id of Object.values(SCRIPT_ACTIONS)) {
    registry.register({
      id,
      version: '1',
      effects: { readOnly: false, writePaths: [], mutatesLocalState: true },
      limits: { timeoutS: 120, maxStdoutKb: 64 },
      policy: ['n0', 'manual'],
      inputSchema: retentionInput,
      outputSchema: z.unknown(),
      // Mutations run through the retention RPC after native confirmation.
      executor: {
        kind: 'handler',
        run: () => {
          throw new Error('Native storage confirmation required.');
        },
      },
    });
  }
}

/** Shared N0 action invoked by the supervised desktop after confirming the selection. */
export function runConfirmedStorageAction(
  storage: StorageService,
  action: RetentionAction,
  input: z.input<typeof retentionInput>,
) {
  const { ids, digest } = retentionInput.parse(input);
  return storage.retention.execute(action, ids, digest, () => {
    if (action === 'archive' || action === 'restore') storage.pressure.assertWritable();
  });
}
