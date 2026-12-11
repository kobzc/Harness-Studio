import { z } from 'zod';

export const STORAGE_CLASSES = [
  'sqlite_main_and_wal',
  'raw_ndjson_stream',
  'verification_and_script_logs',
  'handoff_and_checkpoint_blobs',
  'archived_bundles',
  'rebuildable_cache',
  'rebuildable_index',
  'app_perf_and_diagnostics',
  'unindexed_other',
] as const;
export type StorageClass = (typeof STORAGE_CLASSES)[number];
export const RETENTION_ACTIONS = ['archive', 'restore', 'prune', 'expire'] as const;
export type RetentionAction = (typeof RETENTION_ACTIONS)[number];
export const StorageSelectionSchema = z.strictObject({
  action: z.enum(RETENTION_ACTIONS),
  ids: z.array(z.ulid()).max(50),
});
export const StoragePolicySchema = z
  .strictObject({
    archiveAfterDays: z.int().min(1).max(3650),
    expireAfterDays: z.int().min(1).max(3650),
    protectReviewDays: z.int().min(1).max(3650),
    globalWarningBytes: z.int().min(1).max(100_000_000_000_000),
    globalCriticalBytes: z.int().min(1).max(100_000_000_000_000),
    projectWarningBytes: z.int().min(1).max(100_000_000_000_000),
    projectCriticalBytes: z.int().min(1).max(100_000_000_000_000),
    segmentBytes: z.int().min(65_536).max(25_000_000),
    recordingBytes: z.int().min(65_536).max(100_000_000),
    automaticArchive: z.boolean(),
    allowExpiry: z.boolean(),
  })
  .refine(
    (p) =>
      p.globalWarningBytes <= p.globalCriticalBytes &&
      p.projectWarningBytes <= p.projectCriticalBytes &&
      p.segmentBytes <= p.recordingBytes,
  );
export type StoragePolicy = z.output<typeof StoragePolicySchema>;
export type StorageAlert = 'normal' | 'warning' | 'critical';
export interface StorageAudit {
  asOf: string;
  physicalTotalBytes: number;
  sharedGlobalBytes: number;
  unindexedBytes: number;
  categories: Record<StorageClass, number>;
  projects: Array<{ projectId: string; name: string; bytes: number; alert: StorageAlert }>;
  sessions: Array<{ sessionId: string; bytes: number }>;
  globalAlert: StorageAlert;
  skipped: number;
}
export interface StorageArtifact {
  id: string;
  name: string;
  class: StorageClass;
  projectId: string | null;
  taskId: string | null;
  state: 'active' | 'archived' | 'expired_pointer' | 'deleted';
  pinned: boolean;
  bytes: number;
  sha256: string;
  createdAt: string;
}
export interface RetentionPreview {
  action: RetentionAction;
  items: Array<StorageArtifact & { reasons: string[] }>;
  beforeBytes: number;
  estimatedAfterBytes: number | null;
  digest: string;
}
export interface StorageReceipt {
  id: string;
  artifactId: string | null;
  action: RetentionAction | 'sqlite_maintenance';
  state:
    | 'pending'
    | 'committed'
    | 'done'
    | 'rolled_back'
    | 'needs_attention'
    | 'skipped_now_protected';
  at: string;
  detail: string | null;
}
export interface SqliteMaintenancePreview {
  freeBytes: number | null;
  requiredBytes: number;
  recoverableBytes: number;
  databaseBytes: number;
  walBytes: number;
  incremental: boolean;
  active: boolean;
  blockers: string[];
}
