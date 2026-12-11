import { z } from 'zod';
import { ProviderSlugSchema } from './ids.js';

export const ProviderAdapterManifestSchema = z
  .strictObject({
    id: ProviderSlugSchema,
    label: z.string().trim().min(1).max(48),
    maturity: z.enum(['official', 'validated', 'research']),
    runtime: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,79}$/)
      .nullable(),
    quota: z.boolean(),
    execution: z.enum(['existing_cli', 'unregistered']),
  })
  .superRefine((manifest, ctx) => {
    if (
      (manifest.maturity === 'research' &&
        (manifest.quota || manifest.execution !== 'unregistered')) ||
      (manifest.execution === 'existing_cli' &&
        (!manifest.runtime || manifest.maturity !== 'official'))
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Research and unregistered providers cannot execute',
      });
    }
  });
export type ProviderAdapterManifest = z.output<typeof ProviderAdapterManifestSchema>;

export const OFFICIAL_PROVIDER_MANIFESTS: readonly ProviderAdapterManifest[] = [
  {
    id: 'codex',
    label: 'Codex CLI',
    maturity: 'official',
    runtime: 'codex-appserver',
    quota: true,
    execution: 'existing_cli',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    maturity: 'official',
    runtime: 'agy-acp',
    quota: true,
    execution: 'existing_cli',
  },
  {
    id: 'claude',
    label: 'Claude Code',
    maturity: 'official',
    runtime: 'claude-streamjson',
    quota: true,
    execution: 'existing_cli',
  },
];
