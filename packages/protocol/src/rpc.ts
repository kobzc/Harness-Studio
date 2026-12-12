import type { z } from 'zod';
import type { Capability, CapabilityKey } from './capability.js';
import type {
  DirectConversation,
  DirectHistorySchema,
  DirectPermissionKeySchema,
  DirectProvider,
  DirectSendResult,
  DirectSendSchema,
  DirectTurn,
  DirectTurnKeySchema,
} from './direct-chat.js';
import type {
  DispatchOption,
  DispatchPreview,
  DispatchPreviewSchema,
  RoutingSimulationSchema,
} from './dispatch.js';
import type { HarnessEvent } from './events.js';
import type { ProviderId, RuntimeId, TaskClass } from './ids.js';
import type {
  InsightsCache,
  InsightsLastTask,
  InsightsModels,
  InsightsOperations,
  InsightsRoutingComparison,
  InsightsSpendByDay,
  InsightsSummary,
  PerfSnapshot,
} from './insights.js';
import type {
  ContextEntry,
  ContextPage,
  ContinuationPlan,
  ContinuationSchema,
  Recommendation,
  RecommendationSchema,
  ResourceAddSchema,
  ResourceEntrySchema,
  ResourceInventory,
  ResourceListSchema,
  ResourceRetentionSchema,
  ResumePrepareSchema,
  WriteDraft,
  WriteDraftSchema,
  WritePublishSchema,
  WriteReview,
  WriteReviewSchema,
} from './intelligence.js';
import type {
  CacheAffinitySchema,
  CacheProfileStatus,
  CacheThresholdSchema,
  CatalogPreferenceSchema,
  CatalogStatus,
  DeliveryFeedback,
  DraftImportSchema,
  DraftSelectSchema,
  FeedbackKeySchema,
  FeedbackVoteSchema,
  InboxDraft,
  NativeLoginState,
  PersonalPreferenceSchema,
  PriceVersionSchema,
  PromptLabEntry,
  PromptLabSchema,
  PromptPreflight,
  PromptPreflightSchema,
  QuotaConsentSchema,
} from './next.js';
import type {
  DelegationKeySchema,
  DelegationRequest,
  DispatchCheck,
  DispatchCheckSchema,
  DispatchSetup,
  DispatchSetupApplySchema,
  OperationalAttempt,
  OperationalConfirmSchema,
  OperationalPrepareSchema,
  OperationalProposal,
  OperationalRunSchema,
  ProviderConnection,
  ProviderProbeSchema,
  RecoveryApplySchema,
  RecoveryPlan,
  RecoveryScopeSchema,
  RewindApplySchema,
  RewindPlan,
  RewindRecord,
  ToolApproval,
  ToolApprovalKeySchema,
} from './operational.js';
import type { ProviderAdapterManifest } from './provider-manifest.js';
import type { QuotaWindow } from './quota.js';
import type { RoutingPolicy } from './routing.js';
import type { RoutingPolicyV2 } from './routing-v2.js';
import type {
  FixtureEventPage,
  FixtureEventsSchema,
  FixtureListSchema,
  FixtureRunSchema,
  FixtureRunSummary,
  FixtureStartSchema,
  FixtureStopSchema,
} from './runs.js';
import type { ManualTurn, ManualTurnSchema, SessionSummary } from './sessions.js';
import type { AppLocale } from './settings.js';
import type {
  RetentionAction,
  RetentionPreview,
  SqliteMaintenancePreview,
  StorageArtifact,
  StorageAudit,
  StoragePolicy,
  StorageReceipt,
} from './storage.js';
import type { TaskPlan, TaskPlanKeySchema, TaskPlanSaveSchema } from './task-plan.js';

export interface Project {
  id: string;
  rootPath: string;
  name: string;
  allowedProviders: ProviderId[];
  createdAt: string;
  /** ISO timestamp of the last time the project was added or opened; null if never opened. */
  lastOpenedAt?: string | null;
}

export interface CapabilityRow extends Capability {
  providerId: ProviderId;
  runtimeId: RuntimeId;
  name: CapabilityKey;
}

export interface AttestationRow {
  provider: ProviderId;
  name: string;
  value: boolean;
  attestedAt: string;
}

export type FileChangeKind =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'untracked'
  | 'conflicted';

export interface FileChange {
  path: string;
  origPath?: string;
  kind: FileChangeKind;
  added: number | null;
  removed: number | null;
  lastAgent?: ProviderId | null;
}

export interface WorktreeInfo {
  path: string;
  headSha: string | null;
  branch: string | null;
  isMain: boolean;
  bare?: boolean;
  detached?: boolean;
  locked?: boolean;
  prunable?: boolean;
}

export type SpecEvidenceStatus = 'done_verified' | 'done_unverified' | 'pending' | 'verified_stale';

export interface SpecEvidence {
  runId: string;
  headSha: string;
  at: string;
}

export interface SpecItemStatus {
  id: string;
  text: string;
  checked: boolean;
  file: string;
  line: number;
  idStable: boolean;
  status: SpecEvidenceStatus;
  evidence?: SpecEvidence;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  class: TaskClass | null;
  status: string;
  specRef: string | null;
  baseSha: string;
  baselineChanges: FileChange[];
  createdAt: string;
  updatedAt: string;
}

export type ScriptTriggerPolicy = 'manual' | 'event' | 'n0';

export interface ScriptInfo {
  id: string;
  version: string;
  description?: string;
  effects: {
    readOnly: boolean;
    writePaths: string[];
    mutatesLocalState?: boolean;
  };
  limits: {
    timeoutS: number;
    maxStdoutKb: number;
  };
  policy: ScriptTriggerPolicy[];
}

export interface ScriptRunResult<T = unknown> {
  runId: string;
  scriptId: string;
  scriptVersion: string;
  status: 'ok' | 'error' | 'timeout' | 'quarantined';
  quarantined: boolean;
  wallMs: number;
  output?: T;
  error?: string;
  rawRef: string | null;
}

export type VerifyStatus = 'passed' | 'failed' | 'stale' | 'error';
export type VerifyStepStatus = 'passed' | 'failed' | 'timeout' | 'skipped';

export interface VerifyStepResult {
  id: string;
  status: VerifyStepStatus;
  exitCode: number | null;
  ms: number;
  tail: string;
  rawRef: string;
}

export interface VerifyResult {
  headSha: string;
  treeStateHash: string;
  treeStateHashAfter: string;
  status: VerifyStatus;
  steps: VerifyStepResult[];
  untracked: string[];
  skipped: Array<{ step: string; name: string }>;
  junitTotals?: {
    tests: number;
    failures: number;
    errors: number;
    skipped: number;
  };
  startedAt: string;
  endedAt: string;
}

export type ChatIntent =
  | 'quota'
  | 'changes'
  | 'validated'
  | 'pending'
  | 'last_task'
  | 'errors'
  | 'storage_status'
  | 'project_files'
  | 'unknown';

export interface ChatAnswerBlock {
  kind: 'table' | 'list' | 'text' | 'link';
  data: unknown;
}

export interface ChatAnswer {
  intent: ChatIntent;
  title: string;
  blocks: ChatAnswerBlock[];
  asOf: string;
  sources: string[];
}

/** v0.1 JSON-RPC method contract map (D.3). */
export interface RpcMethods {
  'storage.worktree.preview': {
    params: { projectId: string; runId: string };
    result: { name: string; reasons: string[]; digest: string };
  };
  'storage.worktree.remove': {
    params: { projectId: string; runId: string; digest: string };
    result: Record<string, never>;
  };
  'taskPlan.get': { params: z.input<typeof TaskPlanKeySchema>; result: TaskPlan };
  'taskPlan.save': { params: z.input<typeof TaskPlanSaveSchema>; result: TaskPlan };
  'core.hello': {
    params: { token: string; client: string; protocolVersion: 1 };
    result: { coreVersion: string; schemaVersion: number };
  };
  'core.ping': {
    params: Record<string, never>;
    result: { ok: true };
  };
  'settings.get': {
    params: { key: string };
    result: unknown;
  };
  'settings.set': {
    params: { key: string; value: unknown };
    result: Record<string, never>;
  };
  'projects.add': {
    params: { rootPath: string; exactRoot?: true };
    result: Project;
  };
  'projects.list': {
    params: Record<string, never>;
    result: Project[];
  };
  'projects.setActive': {
    params: { id: string };
    result: Record<string, never>;
  };
  'projects.open': {
    params: { id: string };
    result: Project;
  };
  'projects.recent': {
    params: { limit?: number };
    result: Project[];
  };
  'projects.clearRecent': {
    /** Sets last_opened_at to NULL (drops from `projects.recent`) and clears the active project if it is this one. Never deletes. */
    params: { id: string };
    result: Record<string, never>;
  };
  'projects.remove': {
    /**
     * Deletes only the registration row. Fails with domain error `data.code = 'E_PROJECT_IN_USE'`
     * when tasks, runs, routing policies, verification runs or drafts reference the project;
     * use `projects.clearRecent` to hide a project from the recent list instead.
     */
    params: { id: string };
    result: Record<string, never>;
  };
  'quota.list': {
    params: { provider?: ProviderId };
    result: QuotaWindow[];
  };
  'quota.refresh': {
    params: { provider?: ProviderId };
    result: QuotaWindow[];
  };
  'capabilities.list': {
    params: Record<string, never>;
    result: CapabilityRow[];
  };
  'catalog.status': { params: Record<string, never>; result: CatalogStatus };
  'catalog.refresh': { params: { projectId: string }; result: CatalogStatus };
  'catalog.preference': { params: z.input<typeof CatalogPreferenceSchema>; result: CatalogStatus };
  'feedback.get': { params: z.input<typeof FeedbackKeySchema>; result: DeliveryFeedback | null };
  'feedback.vote': { params: z.input<typeof FeedbackVoteSchema>; result: DeliveryFeedback };
  'feedback.preference': {
    params: z.input<typeof PersonalPreferenceSchema>;
    result: Record<string, never>;
  };
  'feedback.scope': { params: { projectId: string }; result: 'profile' | 'project' | 'off' };
  'feedback.reset': { params: { projectId: string }; result: Record<string, never> };
  'promptLab.list': { params: { projectId: string }; result: PromptLabEntry[] };
  'promptLab.save': { params: z.input<typeof PromptLabSchema>; result: PromptLabEntry };
  'prompt.preflight': { params: z.input<typeof PromptPreflightSchema>; result: PromptPreflight };
  'drafts.inbox': { params: { projectId: string }; result: InboxDraft[] };
  'drafts.import': { params: z.input<typeof DraftImportSchema>; result: InboxDraft };
  'drafts.use': { params: z.input<typeof DraftSelectSchema>; result: InboxDraft };
  'desktop.openGemini': { params: Record<string, never>; result: Record<string, never> };
  'desktop.dockGemini': { params: Record<string, never>; result: { docked: boolean } };
  'desktop.undockGemini': { params: Record<string, never>; result: { docked: boolean } };
  'desktop.geminiStatus': { params: Record<string, never>; result: { docked: boolean } };
  'desktop.captureShortcut': { params: Record<string, never>; result: { registered: boolean } };
  'catalog.usePrices': { params: z.input<typeof PriceVersionSchema>; result: CatalogStatus };
  'cache.status': { params: { projectId: string }; result: CacheProfileStatus };
  'cache.calibrate': { params: { projectId: string }; result: CacheProfileStatus };
  'cache.affinity': { params: z.input<typeof CacheAffinitySchema>; result: CacheProfileStatus };
  'cache.threshold': { params: z.input<typeof CacheThresholdSchema>; result: CacheProfileStatus };
  'operations.autoGrant': {
    params: z.input<typeof QuotaConsentSchema>;
    result: { expiresAt: string };
  };
  'operations.autoRevoke': {
    params: z.input<typeof OperationalRunSchema>;
    result: Record<string, never>;
  };
  'dispatch.recommend': { params: z.input<typeof RecommendationSchema>; result: Recommendation };
  'context.inventory': { params: { projectId: string }; result: ResourceInventory };
  'context.list': { params: z.input<typeof ResourceListSchema>; result: ContextPage };
  'context.add': { params: z.input<typeof ResourceAddSchema>; result: ContextEntry };
  'context.archive': { params: z.input<typeof ResourceEntrySchema>; result: Record<string, never> };
  'context.restore': { params: z.input<typeof ResourceEntrySchema>; result: Record<string, never> };
  'context.retention': {
    params: z.input<typeof ResourceRetentionSchema>;
    result: Record<string, never>;
  };
  'operations.continuation': {
    params: z.input<typeof ContinuationSchema>;
    result: ContinuationPlan | null;
  };
  'operations.prepareResume': {
    params: z.input<typeof ResumePrepareSchema>;
    result: OperationalProposal;
  };
  'workspace.draft': { params: z.input<typeof WriteDraftSchema>; result: WriteDraft };
  'workspace.adoptRun': { params: z.input<typeof OperationalRunSchema>; result: WriteDraft };
  'workspace.rewindPlan': { params: z.input<typeof OperationalRunSchema>; result: RewindPlan };
  'workspace.rewind': { params: z.input<typeof RewindApplySchema>; result: RewindRecord };
  'workspace.recoveryPlan': { params: z.input<typeof RecoveryScopeSchema>; result: RecoveryPlan };
  'workspace.recoverFiles': { params: z.input<typeof RecoveryApplySchema>; result: RewindRecord };
  'workspace.rewinds': {
    params: z.input<typeof OperationalRunSchema>;
    result: Array<{ previousPath: string; checkpointId: string; createdAt: string }>;
  };
  'workspace.review': { params: z.input<typeof WriteReviewSchema>; result: WriteReview };
  'workspace.publish': { params: z.input<typeof WritePublishSchema>; result: WriteReview };
  'providers.connections': { params: Record<string, never>; result: ProviderConnection[] };
  'providers.login': { params: z.input<typeof ProviderProbeSchema>; result: NativeLoginState };
  'providers.loginStatus': {
    params: z.input<typeof ProviderProbeSchema>;
    result: NativeLoginState;
  };
  'providers.loginCancel': {
    params: z.input<typeof ProviderProbeSchema>;
    result: NativeLoginState;
  };
  'providers.discover': { params: z.input<typeof ProviderProbeSchema>; result: ProviderConnection };
  'dispatch.operation.prepare': {
    params: z.input<typeof OperationalPrepareSchema>;
    result: OperationalProposal;
  };
  'dispatch.operation.confirm': {
    params: z.input<typeof OperationalConfirmSchema>;
    result: OperationalAttempt;
  };
  'operations.list': {
    params: { projectId: string; taskId?: string };
    result: OperationalAttempt[];
  };
  'operations.get': { params: z.input<typeof OperationalRunSchema>; result: OperationalAttempt };
  'orchestrator.requests': { params: { projectId: string }; result: DelegationRequest[] };
  'orchestrator.prepare': {
    params: z.input<typeof DelegationKeySchema>;
    result: OperationalProposal;
  };
  'orchestrator.decline': {
    params: z.input<typeof DelegationKeySchema>;
    result: Record<string, never>;
  };
  'approvals.list': { params: z.input<typeof OperationalRunSchema>; result: ToolApproval[] };
  'approvals.resolve': {
    params: z.input<typeof ToolApprovalKeySchema> & { approve: boolean };
    result: Record<string, never>;
  };
  'operations.stop': { params: z.input<typeof OperationalRunSchema>; result: OperationalAttempt };
  'dispatch.runFixture': { params: z.input<typeof FixtureStartSchema>; result: FixtureRunSummary };
  'runs.list': { params: z.input<typeof FixtureListSchema>; result: FixtureRunSummary[] };
  'runs.get': { params: z.input<typeof FixtureRunSchema>; result: FixtureRunSummary };
  'runs.events': { params: z.input<typeof FixtureEventsSchema>; result: FixtureEventPage };
  'runs.stop': { params: z.input<typeof FixtureStopSchema>; result: FixtureRunSummary };
  'dispatch.options': { params: { projectId: string }; result: DispatchOption[] };
  'companion.start': {
    params: { projectId: string };
    result: { url: string; token: string; expiresAt: string };
  };
  'companion.stop': { params: Record<string, never>; result: Record<string, never> };
  'direct.providers': { params: Record<string, never>; result: DirectProvider[] };
  'direct.terminal': {
    params: { projectId: string };
    result: import('./direct-chat.js').AgentTerminalEntry[];
  };
  'direct.history': {
    params: z.input<typeof DirectHistorySchema>;
    result: { conversations: DirectConversation[]; turns: DirectTurn[]; hasOlder?: boolean };
  };
  'direct.send': { params: z.input<typeof DirectSendSchema>; result: DirectSendResult };
  'direct.permissions': {
    params: z.input<typeof DirectPermissionKeySchema>;
    result: Record<string, never>;
  };
  'direct.stop': { params: z.input<typeof DirectTurnKeySchema>; result: Record<string, never> };
  'dispatch.setup': { params: { projectId: string }; result: DispatchSetup };
  'dispatch.setup.apply': {
    params: z.input<typeof DispatchSetupApplySchema>;
    result: { policyVersion: number };
  };
  'dispatch.setup.check': { params: z.input<typeof DispatchCheckSchema>; result: DispatchCheck };
  'dispatch.setup.initializeGit': { params: { projectId: string }; result: { head: string } };
  'dispatch.preview': { params: z.input<typeof DispatchPreviewSchema>; result: DispatchPreview };
  'attestations.list': {
    params: Record<string, never>;
    result: AttestationRow[];
  };
  'attestations.set': {
    params: { provider: ProviderId; name: string; value: boolean };
    result: Record<string, never>;
  };
  'git.status': {
    params: { projectId: string; worktreePath?: string };
    result: FileChange[];
  };
  'git.fileVersions': {
    params: { projectId: string; path: string };
    result: { head: string | null; working: string | null };
  };
  'git.worktrees': {
    params: { projectId: string };
    result: WorktreeInfo[];
  };
  'spec.status': {
    params: { projectId: string };
    result: SpecItemStatus[];
  };
  'tasks.create': {
    params: { projectId: string; title: string; specRef?: string; class?: TaskClass };
    result: Task;
  };
  'tasks.list': {
    params: { projectId: string };
    result: Task[];
  };
  'scripts.list': {
    params: Record<string, never>;
    result: ScriptInfo[];
  };
  'scripts.run': {
    params: { id: string; args: Record<string, unknown> };
    result: ScriptRunResult;
  };
  'verify.describe': {
    params: { id: string; operationalRunId?: string; manualTurnId?: string; taskId?: string };
    result: { digest: string; commands: Array<{ run: string[]; cwd: string; envKeys: string[] }> };
  };
  'verify.latest': { params: { projectId: string; taskId: string }; result: VerifyResult | null };
  'verify.run': {
    params: {
      projectId: string;
      worktreePath?: string;
      taskId?: string;
      requireActiveProject?: true;
      expectedConfigDigest?: string;
      operationalRunId?: string;
      manualTurnId?: string;
    };
    result: VerifyResult;
  };
  'report.build': {
    params: { projectId: string; taskId?: string; base?: string; summary?: string };
    result: { markdown: string; json: Record<string, unknown> };
  };
  'routing.get': {
    params: { projectId: string };
    result: {
      policyVersion: number;
      policy: RoutingPolicy | RoutingPolicyV2;
      activeRoutingMd: string | null;
    };
  };
  'routing.apply': {
    params: { projectId: string; policy: RoutingPolicy };
    result: { policyVersion: number; activeRoutingMd: string };
  };
  'routing.studio.get': {
    params: { projectId: string };
    result: { policyVersion: number; policy: RoutingPolicyV2; activeRoutingMd: string | null };
  };
  'routing.studio.apply': {
    params: { projectId: string; baseVersion: number; policy: RoutingPolicyV2 };
    result: { policyVersion: number; activeRoutingMd: string };
  };
  'routing.history': {
    params: { projectId: string };
    result: Array<{ policyVersion: number; appliedAt: string; yamlSha256: string }>;
  };
  'routing.simulate': { params: z.input<typeof RoutingSimulationSchema>; result: DispatchPreview };
  'routing.version': {
    params: { projectId: string; policyVersion: number };
    result: { yaml: string } | null;
  };
  'chat.ask': {
    /** `locale` selects the answer language; absent means `en`. */
    params: { projectId: string; text: string; previous?: string; locale?: AppLocale };
    result: ChatAnswer;
  };
  'perf.mark': {
    params: { name: 'first-useful-data'; ms: number };
    result: Record<string, never>;
  };
  /** Read-only, local. Quota comes from the quota repo; the rest is `unavailable` until v0.2. */
  'insights.summary': { params: Record<string, never>; result: InsightsSummary };
  'insights.spendByDay': { params: Record<string, never>; result: InsightsSpendByDay };
  'insights.lastTask': { params: Record<string, never>; result: InsightsLastTask };
  'insights.routingComparison': {
    params: Record<string, never>;
    result: InsightsRoutingComparison;
  };
  'insights.cache': { params: Record<string, never>; result: InsightsCache };
  'insights.operations': { params: Record<string, never>; result: InsightsOperations };
  'insights.models': { params: Record<string, never>; result: InsightsModels };
  'perf.snapshot': { params: Record<string, never>; result: PerfSnapshot };
  /** Real sessions arrive in v0.2 (ADR-0018); until then both answer an empty list. */
  'sessions.list': { params: { projectId?: string }; result: SessionSummary[] };
  'providers.registry': { params: Record<string, never>; result: ProviderAdapterManifest[] };
  'storage.audit': { params: Record<string, never>; result: StorageAudit };
  'storage.artifacts': {
    params: { projectId?: string; before?: string };
    result: StorageArtifact[];
  };
  'storage.policy': { params: Record<string, never>; result: StoragePolicy };
  'storage.policy.set': { params: StoragePolicy; result: StoragePolicy };
  'storage.pin.set': { params: { id: string; pinned: boolean }; result: Record<string, never> };
  'storage.decision.set': {
    params: { id: string; protected: boolean };
    result: Record<string, never>;
  };
  'storage.archive.preview': {
    params: { action: RetentionAction; ids: string[] };
    result: RetentionPreview;
  };
  'storage.retention.execute': {
    params: { action: RetentionAction; ids: string[]; digest: string };
    result: StorageReceipt[];
  };
  'storage.journal': { params: Record<string, never>; result: StorageReceipt[] };
  'storage.sqlite.maintenancePreview': {
    params: Record<string, never>;
    result: SqliteMaintenancePreview;
  };
  'storage.sqlite.maintenance': {
    params: { mode: 'incremental' | 'full' };
    result: { preview: SqliteMaintenancePreview; receipt: StorageReceipt | null };
  };
  'storage.pressure.status': {
    params: Record<string, never>;
    result: RpcNotifications['storage.pressure'] | null;
  };
  'sessions.manualTurns': {
    params: { projectId: string; sessionId: string };
    result: ManualTurn[];
  };
  'sessions.recordTurn': { params: z.input<typeof ManualTurnSchema>; result: ManualTurn };
  'sessions.resumeCandidates': {
    params: { provider: ProviderId };
    result: SessionSummary[];
  };
}

export type RpcMethodName = keyof RpcMethods;
export type RpcMethodParams<M extends RpcMethodName> = RpcMethods[M]['params'];
export type RpcMethodResult<M extends RpcMethodName> = RpcMethods[M]['result'];

export const RPC_NOTIFICATION_NAMES = [
  'projects.removed',
  'quota.updated',
  'storage.pressure',
  'verify.progress',
  'policy.updated',
  'run.event',
  'draft.created',
  'core.status',
] as const;
export type RpcNotificationName = (typeof RPC_NOTIFICATION_NAMES)[number];

export interface RpcNotifications {
  'projects.removed': { id: string; rootPath: string };
  /** Upserts the listed windows. A complete snapshot is returned only by quota.list. */
  'quota.updated': { kind: 'delta'; providerId?: string; windows: QuotaWindow[] };
  'storage.pressure': { code: string; at: string; freeBytes: number | null };
  'verify.progress': {
    projectId: string;
    taskId?: string;
    stepId: string;
    status: 'running' | VerifyStepStatus;
  };
  'policy.updated': { projectId: string; policyVersion: number };
  'run.event': HarnessEvent;
  'draft.created': { draftId: string; projectId: string | null; origin: string };
  'core.status': {
    state: 'starting' | 'ready' | 'node_missing' | 'crashed';
    detail?: string;
  };
}

export const RPC_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  UNAUTHORIZED: -32001,
} as const;

export type JsonRpcId = string | number;

export interface JsonRpcRequest<M extends RpcMethodName = RpcMethodName> {
  jsonrpc: '2.0';
  id: JsonRpcId;
  method: M;
  params: RpcMethods[M]['params'];
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcSuccessResponse<M extends RpcMethodName = RpcMethodName> {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: RpcMethods[M]['result'];
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: JsonRpcId | null;
  error: JsonRpcError;
}

export type JsonRpcResponse<M extends RpcMethodName = RpcMethodName> =
  | JsonRpcSuccessResponse<M>
  | JsonRpcErrorResponse;

export interface JsonRpcNotification<N extends RpcNotificationName = RpcNotificationName> {
  jsonrpc: '2.0';
  method: N;
  params: RpcNotifications[N];
}
