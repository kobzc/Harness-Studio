import type {
  DispatchTarget,
  ProviderConnection,
  ProviderId,
  RuntimeId,
  ToolApproval,
} from '@hs/protocol';
import type {
  AdmissionAction,
  ContextEvidence,
  ProviderIdentity,
} from '../../billing/provider-context.js';
import type { JsonlPeerLike } from '../../proc/jsonl-peer.js';
import type { NormalizedTokenDelta } from '../../telemetry/shared.js';
import type { acpClientFiles } from './acp-files.js';
import type { acpTerminals } from './acp-terminals.js';

export type TurnEvent =
  | { type: 'progress'; item: string }
  | { type: 'message'; text: string }
  | { type: 'tool_started' | 'tool_finished'; id: string; tool?: string };

export interface TurnResult {
  status: 'done' | 'failed' | 'interrupted' | 'waiting_quota';
  sessionRef: string | null;
  text: string | null;
  /** Ambiguous effects require reconciliation before using a checkpoint. */
  effectsUnknown: boolean;
  failureCode?: string;
  retryAt?: string;
  contextUsedFraction?: number;
  effectiveTarget?: DispatchTarget;
  usage?: NormalizedTokenDelta[];
}

export interface TurnRequest {
  worktree: string;
  target: DispatchTarget;
  prompt: string;
  resumeSession?: string;
  access?: 'read_only' | 'isolated_write';
  directChat?: boolean;
  /** Only the scoped bridge can edit the live folder. No native sandbox escalation. */
  editableBridge?: boolean;
  acpFiles?: ReturnType<typeof acpClientFiles>;
  acpTerminals?: ReturnType<typeof acpTerminals>;
  commandAccess?: boolean;
  projectToolNames?: string[];
  projectContext?: boolean;
  bridgeUrl?: string;
  waitForBridge?: () => Promise<void>;
  approveTool?: (
    operation: ToolApproval['operation'],
    paths: string[],
    detail?: string,
  ) => Promise<boolean>;
  signal: AbortSignal;
  beforeSend: (profile?: PreparedProfile) => Promise<void>;
  onSession?: (nativeSessionRef: string) => void;
  onEvent: (event: TurnEvent) => void;
  onPolicyViolation?: (kind: 'billing' | 'target') => void;
}

export interface AuthorizationScope {
  projectId: string;
  projectRoot: string;
  target: DispatchTarget;
  action?: AdmissionAction;
  antigravityCreditConfirmedAt?: number;
}
export interface PreparedProfile {
  tier?: string;
  models: ProviderConnection['models'];
}

export interface NativeObservation {
  connection: ProviderConnection;
  revokeBillingAttestation?: boolean;
  /** Only an authenticated native source can supply the scoped, exact evidence. */
  authorization: { identity: ProviderIdentity; evidence: ContextEvidence } | null;
}

export interface ProviderTransport {
  probe(scope?: AuthorizationScope, profile?: PreparedProfile): Promise<NativeObservation>;
  run(request: TurnRequest): Promise<TurnResult>;
  close(): Promise<void>;
}

export interface OperationalAdapter {
  provider: ProviderId;
  runtime: RuntimeId;
  supportsReadOnlyAdmission(version: string, target?: DispatchTarget): boolean;
  supportsWriteAdmission?(version: string): boolean;
  supportsSemiAutonomousAdmission?(version: string): boolean;
  composesCoverage?: boolean;
  open(cwd: string): Promise<ProviderTransport>;
}

export interface CodexPeer extends JsonlPeerLike {
  stop(): Promise<void>;
}

export function unchecked(provider: ProviderId, runtime: RuntimeId): ProviderConnection {
  return {
    provider,
    runtime,
    version: null,
    state: 'unchecked',
    auth: 'unknown',
    accountObserved: false,
    workspaceName: null,
    stableWorkspaceObserved: false,
    plan: null,
    models: [],
    quota: [],
    ordinaryUsageAllowed: null,
    coverage: 'unverified',
    observedAt: null,
  };
}
