import { z } from 'zod';
import { DispatchTargetSchema } from './dispatch.js';
import type { ProviderConnection } from './operational.js';

export const DirectFilesSchema = z.enum(['none', 'read', 'write']);
export type DirectFiles = z.infer<typeof DirectFilesSchema>;

export const DirectScopeSchema = z.strictObject({ projectId: z.string().min(1).nullable() });
export const DirectSendSchema = DirectScopeSchema.extend({
  conversationId: z.uuid().optional(),
  target: DispatchTargetSchema,
  files: DirectFilesSchema,
  prompt: z.string().trim().min(1).max(10_000),
});
export const DirectTurnKeySchema = DirectScopeSchema.extend({ turnId: z.uuid() });
export type DirectSend = z.output<typeof DirectSendSchema>;

export interface DirectProvider {
  connection: ProviderConnection;
  targets: DirectSend['target'][];
}

export interface DirectConversation {
  id: string;
  target: DirectSend['target'];
  files: DirectFiles;
  title: string;
}

export interface DirectTurn {
  id: string;
  conversationId: string;
  prompt: string;
  response: string;
  status: 'running' | 'done' | 'failed' | 'interrupted' | 'waiting_quota';
  error: DirectBlock | null;
  activity: string | null;
}

export type DirectBlock =
  | 'provider_unavailable'
  | 'profile_unavailable'
  | 'account_changed'
  | 'coverage_unverified'
  | 'billing_blocked'
  | 'quota_unverified'
  | 'quota_floor'
  | 'quota_exhausted'
  | 'folder_unavailable'
  | 'conversation_unavailable'
  | 'busy'
  | 'turn_failed'
  | 'cancelled';

export type DirectSendResult =
  | { kind: 'started'; conversationId: string; turnId: string }
  | { kind: 'blocked'; reason: DirectBlock }
  | {
      kind: 'confirmation';
      ticket: string;
      provider: DirectSend['target']['provider'];
      billing: boolean;
      zeroCredits: boolean;
      folder: string | null;
      files: DirectFiles;
    };
