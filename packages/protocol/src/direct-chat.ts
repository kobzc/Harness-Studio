import { z } from 'zod';
import { DispatchTargetSchema } from './dispatch.js';
import type { ProviderConnection } from './operational.js';

export const DirectFilesSchema = z.enum(['none', 'read', 'write']);
export type DirectFiles = z.infer<typeof DirectFilesSchema>;
export const DirectPermissionSchema = z.enum(['off', 'read', 'ask', 'write']);
export type DirectPermission = z.infer<typeof DirectPermissionSchema>;

export const DirectScopeSchema = z.strictObject({ projectId: z.string().min(1).nullable() });
export const DirectHistorySchema = DirectScopeSchema.extend({
  conversationId: z.uuid().optional(),
  before: z.uuid().optional(),
  indexOnly: z.boolean().optional(),
});
export const DirectSendSchema = DirectScopeSchema.extend({
  conversationId: z.uuid().optional(),
  target: DispatchTargetSchema,
  files: DirectFilesSchema,
  permission: DirectPermissionSchema.optional(),
  browser: z.enum(['read', 'interact']).optional(),
  confirmCommands: z.literal(true).optional(),
  prompt: z.string().trim().min(1).max(10_000),
});
export const DirectTurnKeySchema = DirectScopeSchema.extend({ turnId: z.uuid() });
export const DirectPermissionKeySchema = DirectScopeSchema.extend({
  conversationId: z.uuid(),
  permission: DirectPermissionSchema.exclude(['write']),
});
export type DirectSend = z.output<typeof DirectSendSchema>;

export const DIRECT_RESERVES = [0, 5, 10, 15, 20, 25, 30, 50] as const;
export const DirectReserveSchema = z.literal(DIRECT_RESERVES);

export interface DirectProvider {
  connection: ProviderConnection;
  quotaFloor: number;
  targets: DirectSend['target'][];
}

export interface DirectConversation {
  id: string;
  target: DirectSend['target'];
  files: DirectFiles;
  permission?: DirectPermission;
  title: string;
}

export interface AgentTerminalEntry {
  id: string;
  provider: string;
  command: string;
  output: string;
  exit?: number | null;
  truncated?: boolean;
}

export interface DirectTurn {
  id: string;
  conversationId: string;
  prompt: string;
  response: string;
  status: 'running' | 'done' | 'failed' | 'interrupted' | 'waiting_quota';
  error: DirectBlock | null;
  activity: string | null;
  tools?: { id: number; name: string; state: 'started' | 'finished' | 'file'; at: string }[];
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
  | 'provider_no_response'
  | 'bridge_unavailable'
  | 'idle_timeout'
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
