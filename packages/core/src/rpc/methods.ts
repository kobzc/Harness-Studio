import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppLocaleSchema,
  activeCoordinator,
  CacheAffinitySchema,
  CacheThresholdSchema,
  CatalogPreferenceSchema,
  ContinuationSchema,
  DelegationKeySchema,
  DirectHistorySchema,
  DirectPermissionKeySchema,
  DirectReserveSchema,
  DirectSendSchema,
  DirectTurnKeySchema,
  type DispatchCheck,
  DispatchCheckSchema,
  DispatchPreviewSchema,
  DispatchProjectSchema,
  DispatchSetupApplySchema,
  type DispatchSetupProfile,
  DraftImportSchema,
  DraftSelectSchema,
  FeedbackKeySchema,
  FeedbackVoteSchema,
  FixtureEventsSchema,
  FixtureListSchema,
  FixtureRunSchema,
  FixtureStartSchema,
  FixtureStopSchema,
  GeminiDockOnUndockSchema,
  type GeminiDockSettings,
  GeminiDockSettingsSchema,
  GeminiDockSplitPresetSchema,
  ManualTurnSchema,
  OperationalConfirmSchema,
  OperationalPrepareSchema,
  OperationalRunSchema,
  PersonalPreferenceSchema,
  PROVIDER_IDS,
  PriceVersionSchema,
  type Project,
  PromptLabSchema,
  PromptPreflightSchema,
  ProviderIdSchema,
  ProviderProbeSchema,
  ProviderSlugSchema,
  QuotaConsentSchema,
  type QuotaWindow,
  RecommendationSchema,
  RecoveryApplySchema,
  RecoveryScopeSchema,
  ResourceAddSchema,
  ResourceEntrySchema,
  ResourceListSchema,
  ResourceRetentionSchema,
  ResumePrepareSchema,
  RewindApplySchema,
  RoutingPolicySchema,
  RoutingPolicyV2Schema,
  RoutingSimulationSchema,
  RPC_ERROR_CODES,
  type RpcNotificationName,
  type RpcNotifications,
  TaskClassSchema,
  TaskPlanKeySchema,
  TaskPlanSaveSchema,
  ToolApprovalKeySchema,
  WriteDraftSchema,
  WritePublishSchema,
  WriteReviewSchema,
} from '@hs/protocol';
import {
  loadVerifyConfig,
  runVerifyBundle,
  VerifyConfigError,
  verifyConfigDigest,
} from '@hs/scripts';
import { ulid } from 'ulid';
import { z } from 'zod';
import { REQUIRED_ATTESTATIONS } from '../billing/attestations.js';
import { CAPABILITY_SEED } from '../capabilities/seed.js';
import { answerChatLayer0, ChatLayer0Error } from '../chat-l0/answer.js';
import { migrate } from '../db/migrate.js';
import { createRepositories, type Repositories } from '../db/repos/index.js';
import type { DatabaseHandle } from '../db/sqlite.js';
import { getFileVersions } from '../git/diff.js';
import { canonicalizeRepoPath, GitError, sameFilesystemPath } from '../git/git.js';
import { dispatchBaseline, initializeDispatchBaseline } from '../git/initial-baseline.js';
import { getGitStatus } from '../git/status.js';
import { listWorktrees } from '../git/worktrees.js';
import {
  buildCache,
  buildLastTask,
  buildModels,
  buildOperations,
  buildPerfSnapshot,
  buildRoutingComparison,
  buildSpendByDay,
  buildSummary,
} from '../insights/index.js';
import { benchmarkLookup } from '../pricing/public-sources.js';
import { seedDefaultPriceTables } from '../pricing/seed-2026-12-01.js';
import { PriceCatalog, pricingRates } from '../pricing/sync.js';
import { ProjectConfigError } from '../project/config.js';
import {
  ACTIVE_PROJECT_SETTING_KEY,
  ProjectServiceError,
  type ProjectsService,
} from '../projects/service.js';
import { ProviderRegistry } from '../providers/registry.js';
import { redact } from '../raw/redact.js';
import { buildProjectReport, ReportBuildError } from '../report/build.js';
import { decideRoute, listDispatchOptions } from '../routing/decision.js';
import {
  addChatProfiles,
  configuredForChat,
  readOnlySetupTargets,
} from '../routing/dispatch-setup.js';
import { recommend } from '../routing/recommend.js';
import { RoutingService, RoutingServiceError } from '../routing/service.js';
import { canPrepareContinuation, continuationPlan } from '../runs/continuation.js';
import type { DirectChatService } from '../runs/direct-chat.js';
import {
  antigravityCreditPreview,
  type OperationalService,
  OperationError,
} from '../runs/operational.js';
import { summarizeOperationalRun } from '../runs/operational-store.js';
import { QuotaAutomation } from '../runs/quota-automation.js';
import { FixtureRunError, type FixtureRunService, runSummary } from '../runs/service.js';
import { createDefaultScriptRegistry, type ScriptRegistry } from '../scripts-registry/registry.js';
import { ScriptRunner, ScriptRunnerError } from '../scripts-registry/runner.js';
import type { InteractiveSessions } from '../sessions/interactive.js';
import { ManualTurns } from '../sessions/manual-turns.js';
import { activeCacheProfiles, calibrateProjectCache } from '../sessions/warm-cache.js';
import { getProjectSpecStatus } from '../spec/status.js';
import { registerStorageMethods } from '../storage/rpc.js';
import type { StorageService } from '../storage/service.js';
import { TasksService, TasksServiceError } from '../tasks/service.js';
import { createCoreVerifyDeps } from '../verify/adapter.js';

export const CORE_VERSION = '0.1.0';
export const RPC_DOMAIN_ERROR_CODE = -32002;

export const DEFAULT_GEMINI_DOCK_SETTINGS: Readonly<GeminiDockSettings> = Object.freeze(
  GeminiDockSettingsSchema.parse(undefined),
);

/** Structured JSON-RPC error carrying a JSON-RPC error code and optional `data` payload. */
export class RpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

export interface RpcCallContext {
  readonly client: string;
  readonly role?: 'desktop' | 'tool' | null;
  readonly supervised?: boolean;
}

export type RpcMethodHandler = (params: unknown, ctx: RpcCallContext) => unknown | Promise<unknown>;

export interface RpcMethodDefinition {
  paramsSchema: z.ZodType;
  handler: RpcMethodHandler;
}

/** Extensible registry of JSON-RPC method definitions validated with Zod schemas. */
export class RpcMethodRegistry {
  private readonly methods = new Map<string, RpcMethodDefinition>();

  register(method: string, definition: RpcMethodDefinition): void {
    if (method.trim().length === 0) {
      throw new Error('RPC method name must not be empty');
    }
    this.methods.set(method, definition);
  }

  has(method: string): boolean {
    return this.methods.has(method);
  }

  get(method: string): RpcMethodDefinition | undefined {
    return this.methods.get(method);
  }

  list(): string[] {
    return Array.from(this.methods.keys()).sort();
  }
}

export interface CoreMethodDeps {
  companion?: import('../companion/service.js').Companion;
  supervised?: boolean;
  storage?: StorageService;
  providerRegistry?: ProviderRegistry;
  repos: Repositories;
  projects: ProjectsService;
  tasks?: TasksService;
  runs?: FixtureRunService;
  operations?: OperationalService;
  direct?: DirectChatService;
  interactive?: InteractiveSessions;
  routing?: RoutingService;
  scriptRegistry?: ScriptRegistry;
  scriptRunner?: ScriptRunner;
  rawDir?: string;
  logsDir?: string;
  broadcast?: <N extends RpcNotificationName>(method: N, params: RpcNotifications[N]) => void;
  onQuotaRefresh?: (provider?: string) => Promise<QuotaWindow[]> | QuotaWindow[];
  onPerfMark?: (mark: { name: 'first-useful-data'; ms: number }) => void;
}

function throwProjectRpcError(err: unknown): never {
  if (err instanceof ProjectServiceError) {
    throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { ...err.data, code: err.code });
  }
  throw err;
}

const EmptyParamsSchema = z.object({}).strict().default({});

const SettingsGetParamsSchema = z.object({
  key: z.string().min(1),
});

const SettingsSetParamsSchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
});

const ProjectsAddParamsSchema = z.object({
  rootPath: z.string().min(1),
  exactRoot: z.literal(true).optional(),
});

const ProjectsSetActiveParamsSchema = z.object({
  id: z.string().min(1),
});

const ProjectsIdParamsSchema = z.object({
  id: z.string().min(1),
});

const ProjectsRecentParamsSchema = z
  .object({
    limit: z.number().int().min(1).max(10).optional(),
  })
  .default({});

const QuotaListParamsSchema = z
  .object({
    provider: ProviderSlugSchema.optional(),
  })
  .default({});

const AttestationsListParamsSchema = z
  .object({
    provider: ProviderIdSchema.optional(),
  })
  .default({});

const AttestationsSetParamsSchema = z.object({
  provider: ProviderIdSchema,
  name: z.string().min(1),
  value: z.boolean(),
  nativeRevision: z.string().optional(),
});

const PerfMarkParamsSchema = z.object({
  name: z.literal('first-useful-data'),
  ms: z.number().finite().nonnegative(),
});

const GitStatusParamsSchema = z.object({
  projectId: z.string().min(1),
  worktreePath: z.string().min(1).optional(),
});

const GitFileVersionsParamsSchema = z.object({
  projectId: z.string().min(1),
  path: z.string().min(1),
});

const GitWorktreesParamsSchema = z.object({
  projectId: z.string().min(1),
});

const SpecStatusParamsSchema = z.object({
  projectId: z.string().min(1),
});

const TasksCreateParamsSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().trim().min(1),
  specRef: z.string().trim().min(1).optional(),
  class: TaskClassSchema.optional(),
});

const TasksListParamsSchema = z.object({
  projectId: z.string().min(1),
});

const ScriptsRunParamsSchema = z.object({
  id: z.string().min(1),
  args: z.record(z.string(), z.unknown()).default({}),
});

const VerifyRunParamsSchema = z.object({
  projectId: z.string().min(1),
  worktreePath: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
  operationalRunId: z.string().min(1).max(80).optional(),
  manualTurnId: z.ulid().optional(),
  requireActiveProject: z.literal(true).optional(),
  expectedConfigDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

const ReportBuildParamsSchema = z.object({
  projectId: z.string().min(1),
  taskId: z.string().min(1).optional(),
  base: z.string().min(1).optional(),
  summary: z.string().optional(),
});

const RoutingGetParamsSchema = z.object({
  projectId: z.string().min(1),
});

const RoutingApplyParamsSchema = z.object({
  projectId: z.string().min(1),
  policy: RoutingPolicySchema,
});

const ChatAskParamsSchema = z.object({
  projectId: z.string().min(1),
  text: z.string().trim().min(1),
  previous: z.string().max(10_000).optional(),
  locale: AppLocaleSchema.optional(),
});

const GeminiDockSettingsPatchSchema = z
  .object({
    onUndock: GeminiDockOnUndockSchema.optional(),
    autoFullscreenOnDispatch: z.boolean().optional(),
    splitPreset: GeminiDockSplitPresetSchema.optional(),
    preferredBrowserProfile: z.string().nullable().optional(),
  })
  .strict();

const KNOWN_SETTING_SCHEMAS: Readonly<Record<string, z.ZodType>> = {
  theme: z.enum(['dark', 'light', 'system']),
  theme_name: z.enum(['midnight', 'violet', 'neon']),
  quota_orb_mode: z.enum(['compact', 'percent']),
  direct_quota_floor: DirectReserveSchema,
  locale: AppLocaleSchema,
  allow_additional_billing: z.literal(false),
  active_project_id: z.string().min(1).nullable(),
  capture_shortcut: z.boolean(),
};

function validateAndNormalizeSettingValue(
  key: string,
  value: unknown,
  repos: Repositories,
): unknown {
  if (key === 'gemini_dock') {
    const patch = GeminiDockSettingsPatchSchema.safeParse(value);
    if (!patch.success) {
      throw new RpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'Invalid gemini_dock settings', {
        issues: patch.error.issues,
      });
    }
    const current = GeminiDockSettingsSchema.parse(
      repos.settings.get<Partial<GeminiDockSettings>>('gemini_dock'),
    );
    const merged: GeminiDockSettings = {
      onUndock: patch.data.onUndock ?? current.onUndock,
      autoFullscreenOnDispatch:
        patch.data.autoFullscreenOnDispatch ?? current.autoFullscreenOnDispatch,
      splitPreset: patch.data.splitPreset ?? current.splitPreset,
      preferredBrowserProfile:
        patch.data.preferredBrowserProfile !== undefined
          ? patch.data.preferredBrowserProfile
          : current.preferredBrowserProfile,
    };
    return GeminiDockSettingsSchema.parse(merged);
  }

  const knownSchema = KNOWN_SETTING_SCHEMAS[key];
  if (knownSchema) {
    const parsed = knownSchema.safeParse(value);
    if (!parsed.success) {
      throw new RpcError(RPC_ERROR_CODES.INVALID_PARAMS, `Invalid value for setting "${key}"`, {
        issues: parsed.error.issues,
      });
    }
    return parsed.data;
  }

  if (value === undefined) {
    throw new RpcError(RPC_ERROR_CODES.INVALID_PARAMS, `Setting value for "${key}" is required`);
  }

  try {
    JSON.stringify(value);
  } catch {
    throw new RpcError(
      RPC_ERROR_CODES.INVALID_PARAMS,
      `Setting value for "${key}" must be JSON-serializable`,
    );
  }

  return value;
}

/**
 * Runs migrations and idempotently seeds default price tables and M0 capabilities on a database.
 */
export function initializeCoreDatabase(handle: DatabaseHandle): {
  schemaVersion: number;
  repos: Repositories;
} {
  const migrationResult = migrate(handle);
  const repos = createRepositories(handle);
  seedDefaultPriceTables(repos.pricing);
  repos.capabilities.upsertMany(CAPABILITY_SEED);
  return {
    schemaVersion: migrationResult.currentVersion,
    repos,
  };
}

/** Registers the baseline v0.1 JSON-RPC methods into a fresh extensible registry. */
export function createCoreMethodRegistry(deps: CoreMethodDeps): RpcMethodRegistry {
  const providerRegistry = deps.providerRegistry ?? new ProviderRegistry();
  const manualTurns = new ManualTurns(deps.repos);
  const registry = new RpcMethodRegistry();

  registry.register('core.ping', {
    paramsSchema: EmptyParamsSchema,
    handler: () => ({ ok: true as const }),
  });

  registry.register('settings.get', {
    paramsSchema: SettingsGetParamsSchema,
    handler: (rawParams) => {
      const { key } = rawParams as z.infer<typeof SettingsGetParamsSchema>;
      if (key === 'allow_additional_billing') {
        // A legacy setting cannot authorize spending, even if the database contains true.
        return false;
      }
      if (key === 'gemini_dock') {
        const stored = deps.repos.settings.get<Partial<GeminiDockSettings>>('gemini_dock');
        return GeminiDockSettingsSchema.parse(stored);
      }
      const value = deps.repos.settings.get(key);
      return value === undefined ? null : value;
    },
  });

  registry.register('settings.set', {
    paramsSchema: SettingsSetParamsSchema,
    handler: (rawParams, context) => {
      const { key, value } = rawParams as z.infer<typeof SettingsSetParamsSchema>;
      if (context.supervised) {
        const layoutId = key.startsWith('layout:') ? key.slice('layout:'.length) : null;
        const allowed =
          key === 'gemini_dock' ||
          (Object.hasOwn(KNOWN_SETTING_SCHEMAS, key) && key !== 'allow_additional_billing') ||
          layoutId === '_none' ||
          (layoutId && deps.repos.projects.getById(layoutId));
        if (!allowed || (key === ACTIVE_PROJECT_SETTING_KEY && value !== null)) {
          throw new RpcError(
            RPC_ERROR_CODES.UNAUTHORIZED,
            'This setting cannot be changed through supervised IPC',
            { code: 'E_IPC_SETTING_SCOPE' },
          );
        }
      }
      const normalized = validateAndNormalizeSettingValue(key, value, deps.repos);
      deps.repos.settings.set(key, normalized);
      return {};
    },
  });

  registry.register('projects.add', {
    paramsSchema: ProjectsAddParamsSchema,
    handler: async (rawParams, context) => {
      const { rootPath, exactRoot } = rawParams as z.infer<typeof ProjectsAddParamsSchema>;
      if (context.supervised && exactRoot !== true) {
        throw new RpcError(
          RPC_ERROR_CODES.UNAUTHORIZED,
          'Select the exact root using the desktop folder picker',
          { code: 'E_IPC_EXACT_ROOT_REQUIRED' },
        );
      }
      try {
        return await deps.projects.add(rootPath, { exactRoot });
      } catch (err) {
        throwProjectRpcError(err);
      }
    },
  });

  registry.register('projects.list', {
    paramsSchema: EmptyParamsSchema,
    handler: () => deps.projects.list(),
  });

  registry.register('projects.setActive', {
    paramsSchema: ProjectsSetActiveParamsSchema,
    handler: (rawParams) => {
      const { id } = rawParams as z.infer<typeof ProjectsSetActiveParamsSchema>;
      try {
        deps.companion?.stop();
        deps.projects.setActive(id);
        return {};
      } catch (err) {
        throwProjectRpcError(err);
      }
    },
  });

  registry.register('projects.open', {
    paramsSchema: ProjectsIdParamsSchema,
    handler: (rawParams) => {
      const { id } = rawParams as z.infer<typeof ProjectsIdParamsSchema>;
      try {
        deps.companion?.stop();
        return deps.projects.open(id);
      } catch (err) {
        throwProjectRpcError(err);
      }
    },
  });

  registry.register('projects.recent', {
    paramsSchema: ProjectsRecentParamsSchema,
    handler: (rawParams) => {
      const { limit } = rawParams as z.infer<typeof ProjectsRecentParamsSchema>;
      return deps.projects.recent(limit);
    },
  });

  registry.register('projects.clearRecent', {
    paramsSchema: ProjectsIdParamsSchema,
    handler: (rawParams) => {
      const { id } = rawParams as z.infer<typeof ProjectsIdParamsSchema>;
      try {
        deps.projects.clearRecent(id);
        return {};
      } catch (err) {
        throwProjectRpcError(err);
      }
    },
  });

  registry.register('projects.remove', {
    paramsSchema: ProjectsIdParamsSchema,
    handler: (rawParams) => {
      const { id } = rawParams as z.infer<typeof ProjectsIdParamsSchema>;
      try {
        if (deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) === id) deps.companion?.stop();
        const { rootPath } = deps.projects.remove(id);
        deps.broadcast?.('projects.removed', { id, rootPath });
        return {};
      } catch (err) {
        throwProjectRpcError(err);
      }
    },
  });

  registry.register('capabilities.list', {
    paramsSchema: EmptyParamsSchema,
    handler: () => deps.repos.capabilities.list(),
  });

  registry.register('attestations.list', {
    paramsSchema: AttestationsListParamsSchema,
    handler: (rawParams, ctx) => {
      const { provider } = rawParams as z.infer<typeof AttestationsListParamsSchema>;
      if (ctx.supervised) {
        const projectId = deps.repos.settings.get<string>(ACTIVE_PROJECT_SETTING_KEY);
        return (provider ? [provider] : (['antigravity', 'claude'] as const)).flatMap((id) =>
          (deps.repos.providerContexts.current(id)?.evidence.attestations ?? [])
            .filter(
              (entry) =>
                entry.projectId === projectId &&
                entry.source === 'native_user_confirmation' &&
                entry.action === 'read_only_session',
            )
            .map(({ name, value, attestedAt }) => ({ provider: id, name, value, attestedAt })),
        );
      }
      return deps.repos.attestations.list(provider);
    },
  });

  registry.register('attestations.describe', {
    paramsSchema: AttestationsSetParamsSchema,
    handler: (raw, ctx) => {
      const { provider, name, value } = raw as z.output<typeof AttestationsSetParamsSchema>;
      if (!ctx.supervised || !REQUIRED_ATTESTATIONS[provider].some((item) => item.name === name))
        throw new RpcError(
          RPC_ERROR_CODES.UNAUTHORIZED,
          'This attestation requires the native desktop.',
        );
      if (!value) return { revision: 'revoke' };
      const id = deps.repos.settings.get<string>(ACTIVE_PROJECT_SETTING_KEY);
      const project = id ? deps.repos.projects.getById(id) : null;
      const current = deps.repos.providerContexts.current(provider);
      if (!project || current?.mode !== 'subscription')
        throw new RpcError(
          RPC_DOMAIN_ERROR_CODE,
          'Select a project and discover the signed-in subscription first.',
        );
      return { revision: current.revision, projectRoot: project.rootPath, plan: current.plan };
    },
  });
  registry.register('attestations.set', {
    paramsSchema: AttestationsSetParamsSchema,
    handler: (rawParams, context) => {
      const { provider, name, value, nativeRevision } = rawParams as z.infer<
        typeof AttestationsSetParamsSchema
      >;
      if (
        context.supervised &&
        !REQUIRED_ATTESTATIONS[provider].some((item) => item.name === name)
      ) {
        throw new RpcError(
          RPC_ERROR_CODES.INVALID_PARAMS,
          'Unknown manual attestation for this provider',
          { code: 'E_IPC_ATTESTATION_SCOPE' },
        );
      }
      const projectId = deps.repos.settings.get<string>(ACTIVE_PROJECT_SETTING_KEY);
      if (context.supervised) {
        if (!value && nativeRevision === 'revoke') {
          deps.repos.providerContexts.revokeAttestation(provider, name);
          deps.repos.attestations.set(provider, name, false);
          return {};
        }
        const current = deps.repos.providerContexts.current(provider);
        if (
          !value ||
          !nativeRevision ||
          nativeRevision !== current?.revision ||
          !projectId ||
          !deps.repos.projects.getById(projectId) ||
          !deps.repos.providerContexts.attest(projectId, provider, name, value)
        )
          throw new RpcError(
            RPC_ERROR_CODES.UNAUTHORIZED,
            'The native attestation scope expired or changed.',
          );
      }
      deps.repos.attestations.set(provider, name, value);
      return {};
    },
  });

  registry.register('quota.list', {
    paramsSchema: QuotaListParamsSchema,
    handler: (rawParams) => {
      const { provider } = rawParams as z.infer<typeof QuotaListParamsSchema>;
      return deps.repos.quota.listLatestWindows(provider);
    },
  });

  registry.register('quota.refresh', {
    paramsSchema: QuotaListParamsSchema,
    handler: async (rawParams) => {
      const { provider } = rawParams as z.infer<typeof QuotaListParamsSchema>;
      if (!deps.onQuotaRefresh) {
        throw new RpcError(RPC_DOMAIN_ERROR_CODE, 'Quota scheduler unavailable', {
          code: 'E_SCHEDULER_UNAVAILABLE',
        });
      }
      return deps.onQuotaRefresh(provider);
    },
  });

  let firstUsefulDataMs: number | null = null;

  registry.register('perf.mark', {
    paramsSchema: PerfMarkParamsSchema,
    handler: (rawParams) => {
      const mark = rawParams as z.infer<typeof PerfMarkParamsSchema>;
      if (mark.name === 'first-useful-data' && firstUsefulDataMs === null) {
        firstUsefulDataMs = mark.ms;
      }
      if (deps.logsDir) {
        try {
          mkdirSync(deps.logsDir, { recursive: true });
          const entry = JSON.stringify({
            t: new Date().toISOString(),
            name: mark.name,
            ms: mark.ms,
          });
          appendFileSync(join(deps.logsDir, 'perf.ndjson'), `${entry}\n`, 'utf8');
        } catch {
          // Best-effort observability log; never fail perf.mark RPC on I/O errors.
        }
      }
      deps.onPerfMark?.(mark);
      return {};
    },
  });

  // Insights and Warm Chats contracts (ADR-0023, ADR-0021): read-only and local.
  registry.register('insights.summary', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildSummary(deps.repos, providerRegistry),
  });
  registry.register('providers.registry', {
    paramsSchema: EmptyParamsSchema,
    handler: () => providerRegistry.list(),
  });
  if (deps.storage) registerStorageMethods(registry, deps.storage);
  registry.register('insights.spendByDay', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildSpendByDay(),
  });
  registry.register('insights.lastTask', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildLastTask(),
  });
  registry.register('insights.routingComparison', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildRoutingComparison(),
  });
  registry.register('insights.cache', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildCache(deps.repos),
  });
  registry.register('insights.operations', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildOperations(deps.repos),
  });
  registry.register('insights.models', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildModels(),
  });
  registry.register('perf.snapshot', {
    paramsSchema: EmptyParamsSchema,
    handler: () => buildPerfSnapshot(firstUsefulDataMs),
  });
  // Listing history cannot authorize a provider resume.
  registry.register('sessions.resumeCandidates', {
    paramsSchema: z.object({ provider: ProviderIdSchema }).strict(),
    handler: () => [],
  });

  const requireProject = (projectId: string) => {
    const project = deps.repos.projects.getById(projectId);
    if (!project) {
      throw new RpcError(RPC_DOMAIN_ERROR_CODE, `Project not found: ${projectId}`, {
        code: 'PROJECT_NOT_FOUND',
      });
    }
    return project;
  };

  const sessionsListParams = z
    .object({ projectId: z.string().min(1).optional() })
    .strict()
    .default({});
  registry.register('sessions.list', {
    paramsSchema: sessionsListParams,
    handler: (rawParams) => {
      const { projectId } = rawParams as z.infer<typeof sessionsListParams>;
      return projectId === undefined
        ? []
        : deps.repos.sessions.list(
            requireProject(projectId).id,
            activeCacheProfiles(deps.repos, projectId),
          );
    },
  });

  const rethrowGitRpcError = (err: unknown): never => {
    if (err instanceof GitError) {
      const notARepo = /not a git repository/i.test(err.stderr ?? err.message);
      throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, {
        code: notARepo ? 'E_NOT_A_GIT_REPO' : err.code,
      });
    }
    throw err;
  };

  const resolveAuthorizedWorktree = async (
    project: Project,
    worktreePath?: string,
  ): Promise<string> => {
    const canonicalRoot = await canonicalizeRepoPath(project.rootPath);
    if (worktreePath === undefined) {
      return canonicalRoot;
    }

    const candidate = await canonicalizeRepoPath(worktreePath);
    if (sameFilesystemPath(candidate, canonicalRoot)) {
      return canonicalRoot;
    }
    if (await deps.operations?.ownsWorktree(project, candidate)) return candidate;

    const worktrees = await listWorktrees(canonicalRoot);
    for (const wt of worktrees) {
      const canonicalWt = await canonicalizeRepoPath(wt.path);
      if (sameFilesystemPath(candidate, canonicalWt)) {
        return canonicalWt;
      }
    }

    throw new RpcError(
      RPC_DOMAIN_ERROR_CODE,
      `Worktree path is not associated with project: ${worktreePath}`,
      { code: 'INVALID_WORKTREE' },
    );
  };

  registry.register('git.status', {
    paramsSchema: GitStatusParamsSchema,
    handler: async (rawParams) => {
      const { projectId, worktreePath } = rawParams as z.infer<typeof GitStatusParamsSchema>;
      const project = requireProject(projectId);
      try {
        const targetDir = await resolveAuthorizedWorktree(project, worktreePath);
        return await getGitStatus(targetDir);
      } catch (err) {
        rethrowGitRpcError(err);
      }
    },
  });

  registry.register('git.fileVersions', {
    paramsSchema: GitFileVersionsParamsSchema,
    handler: async (rawParams) => {
      const { projectId, path } = rawParams as z.infer<typeof GitFileVersionsParamsSchema>;
      const project = requireProject(projectId);
      try {
        return await getFileVersions(project.rootPath, path);
      } catch (err) {
        rethrowGitRpcError(err);
      }
    },
  });

  registry.register('git.worktrees', {
    paramsSchema: GitWorktreesParamsSchema,
    handler: async (rawParams) => {
      const { projectId } = rawParams as z.infer<typeof GitWorktreesParamsSchema>;
      const project = requireProject(projectId);
      try {
        return await listWorktrees(project.rootPath);
      } catch (err) {
        rethrowGitRpcError(err);
      }
    },
  });

  const tasksService =
    deps.tasks ??
    new TasksService({
      tasksRepo: deps.repos.tasks,
      projectsRepo: deps.repos.projects,
    });

  registry.register('spec.status', {
    paramsSchema: SpecStatusParamsSchema,
    handler: async (rawParams) => {
      const { projectId } = rawParams as z.infer<typeof SpecStatusParamsSchema>;
      const project = requireProject(projectId);
      try {
        return await getProjectSpecStatus({
          projectRoot: project.rootPath,
          projectId: project.id,
          verificationRepo: deps.repos.verification,
          tasksRepo: deps.repos.tasks,
        });
      } catch (err) {
        if (err instanceof ProjectConfigError || err instanceof GitError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
        }
        throw err;
      }
    },
  });

  registry.register('tasks.create', {
    paramsSchema: TasksCreateParamsSchema,
    handler: async (rawParams) => {
      const {
        projectId,
        title,
        specRef,
        class: taskClass,
      } = rawParams as z.infer<typeof TasksCreateParamsSchema>;
      try {
        return await tasksService.create({
          projectId,
          title,
          specRef,
          class: taskClass,
        });
      } catch (err) {
        if (err instanceof TasksServiceError || err instanceof GitError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
        }
        throw err;
      }
    },
  });

  registry.register('tasks.list', {
    paramsSchema: TasksListParamsSchema,
    handler: (rawParams) => {
      const { projectId } = rawParams as z.infer<typeof TasksListParamsSchema>;
      try {
        return tasksService.list(projectId);
      } catch (err) {
        if (err instanceof TasksServiceError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
        }
        throw err;
      }
    },
  });

  const routingService =
    deps.routing ??
    new RoutingService({
      projectsRepo: deps.repos.projects,
      routingPoliciesRepo: deps.repos.routingPolicies,
      settingsRepo: deps.repos.settings,
      onPolicyUpdated: (payload) => {
        deps.broadcast?.('policy.updated', payload);
      },
    });

  const scriptRegistry =
    deps.scriptRegistry ??
    createDefaultScriptRegistry({
      repos: deps.repos,
      rawDir: deps.rawDir,
      routingService,
    });
  const scriptRunner =
    deps.scriptRunner ??
    new ScriptRunner({
      registry: scriptRegistry,
      scriptsRepo: deps.repos.scripts,
      repos: deps.repos,
      rawDir: deps.rawDir,
    });

  registry.register('scripts.list', {
    paramsSchema: EmptyParamsSchema,
    handler: () => scriptRegistry.list(),
  });

  const SCRIPT_TARGET_PATH_KEYS = ['worktreePath', 'repoPath', 'projectRoot'] as const;

  const authorizeScriptRunTarget = async (
    rawArgs: Record<string, unknown>,
  ): Promise<{
    cwd: string;
    projectId: string;
    taskId: string | null;
    sanitizedArgs: Record<string, unknown>;
  }> => {
    const rawProjectId = rawArgs.projectId;
    if (
      rawProjectId !== undefined &&
      (typeof rawProjectId !== 'string' || rawProjectId.trim().length === 0)
    ) {
      throw new RpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'projectId must be a non-empty string');
    }

    const providedPathEntries: Array<{
      key: (typeof SCRIPT_TARGET_PATH_KEYS)[number];
      value: string;
    }> = [];
    for (const key of SCRIPT_TARGET_PATH_KEYS) {
      const value = rawArgs[key];
      if (value === undefined) {
        continue;
      }
      if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RpcError(RPC_ERROR_CODES.INVALID_PARAMS, `${key} must be a non-empty string`);
      }
      providedPathEntries.push({ key, value });
    }

    const taskId =
      typeof rawArgs.taskId === 'string' && rawArgs.taskId.trim().length > 0
        ? rawArgs.taskId
        : null;

    let authorizedProjectId: string;
    let authorizedCwd: string;

    if (typeof rawProjectId === 'string') {
      const project = requireProject(rawProjectId);
      authorizedProjectId = project.id;
      try {
        if (providedPathEntries.length === 0) {
          authorizedCwd = await canonicalizeRepoPath(project.rootPath);
        } else {
          let resolvedFirst: string | null = null;
          for (const entry of providedPathEntries) {
            const candidate = await resolveAuthorizedWorktree(project, entry.value);
            if (resolvedFirst === null) {
              resolvedFirst = candidate;
            } else if (!sameFilesystemPath(resolvedFirst, candidate)) {
              throw new RpcError(
                RPC_DOMAIN_ERROR_CODE,
                'Conflicting target paths in scripts.run arguments',
                { code: 'INVALID_WORKTREE' },
              );
            }
          }
          authorizedCwd = resolvedFirst ?? (await canonicalizeRepoPath(project.rootPath));
        }
      } catch (err) {
        if (err instanceof RpcError) {
          throw err;
        }
        throw rethrowGitRpcError(err);
      }
    } else if (providedPathEntries.length > 0) {
      let candidatePath: string;
      try {
        let resolvedFirst: string | null = null;
        for (const entry of providedPathEntries) {
          const canonical = await canonicalizeRepoPath(entry.value);
          if (resolvedFirst === null) {
            resolvedFirst = canonical;
          } else if (!sameFilesystemPath(resolvedFirst, canonical)) {
            throw new RpcError(
              RPC_DOMAIN_ERROR_CODE,
              'Conflicting target paths in scripts.run arguments',
              { code: 'INVALID_WORKTREE' },
            );
          }
        }
        candidatePath = resolvedFirst ?? '';
      } catch (err) {
        if (err instanceof RpcError) {
          throw err;
        }
        throw rethrowGitRpcError(err);
      }

      let matchedProjectId: string | null = null;
      let matchedCwd: string | null = null;
      for (const project of deps.repos.projects.list()) {
        let canonicalRoot: string;
        try {
          canonicalRoot = await canonicalizeRepoPath(project.rootPath);
        } catch {
          continue;
        }
        if (sameFilesystemPath(candidatePath, canonicalRoot)) {
          matchedProjectId = project.id;
          matchedCwd = canonicalRoot;
          break;
        }
        try {
          if (await deps.operations?.ownsWorktree(project, candidatePath)) {
            matchedProjectId = project.id;
            matchedCwd = candidatePath;
            break;
          }
          const worktrees = await listWorktrees(canonicalRoot);
          for (const wt of worktrees) {
            const canonicalWt = await canonicalizeRepoPath(wt.path);
            if (sameFilesystemPath(candidatePath, canonicalWt)) {
              matchedProjectId = project.id;
              matchedCwd = canonicalWt;
              break;
            }
          }
        } catch {
          // Ignore projects whose worktree listing cannot be inspected
        }
        if (matchedProjectId !== null) {
          break;
        }
      }

      if (matchedProjectId === null || matchedCwd === null) {
        throw new RpcError(
          RPC_DOMAIN_ERROR_CODE,
          `Target path is not associated with any registered project: ${providedPathEntries[0]?.value ?? ''}`,
          { code: 'UNAUTHORIZED_PATH' },
        );
      }
      authorizedProjectId = matchedProjectId;
      authorizedCwd = matchedCwd;
    } else {
      throw new RpcError(
        RPC_DOMAIN_ERROR_CODE,
        'scripts.run requires a registered projectId or an authorized project/worktree path',
        { code: 'PROJECT_REQUIRED' },
      );
    }

    const sanitizedArgs: Record<string, unknown> = { ...rawArgs };
    for (const entry of providedPathEntries) {
      sanitizedArgs[entry.key] = authorizedCwd;
    }

    return {
      cwd: authorizedCwd,
      projectId: authorizedProjectId,
      taskId,
      sanitizedArgs,
    };
  };

  registry.register('scripts.run', {
    paramsSchema: ScriptsRunParamsSchema,
    handler: async (rawParams) => {
      const { id, args } = rawParams as z.infer<typeof ScriptsRunParamsSchema>;
      const script = scriptRegistry.get(id);
      if (!script) {
        throw new RpcError(RPC_DOMAIN_ERROR_CODE, `Script not found: ${id}`, {
          code: 'SCRIPT_NOT_FOUND',
        });
      }
      if (script.effects.mutatesLocalState) {
        throw new RpcError(
          RPC_ERROR_CODES.UNAUTHORIZED,
          'Use the supervised storage confirmation.',
        );
      }
      const target = await authorizeScriptRunTarget(args);
      try {
        deps.storage?.pressure.assertWritable();
        return await scriptRunner.run(id, target.sanitizedArgs, {
          cwd: target.cwd,
          projectId: target.projectId,
          taskId: target.taskId,
        });
      } catch (err) {
        if (err instanceof ScriptRunnerError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
        }
        throw err;
      }
    },
  });

  const checkedOperation = (projectId: string, runId: string) => {
    const operation = deps.operations?.store.get(projectId, runId);
    if (!operation?.worktree || operation.status !== 'done') {
      throw new RpcError(
        RPC_DOMAIN_ERROR_CODE,
        'The operational worktree is unavailable for verification',
        {
          code: 'OPERATION_WORKTREE_UNAVAILABLE',
        },
      );
    }
    return { ...operation, worktree: operation.worktree };
  };
  const VerifyDescribeSchema = ProjectsIdParamsSchema.extend({
    operationalRunId: z.string().min(1).max(80).optional(),
    manualTurnId: z.ulid().optional(),
    taskId: z.string().min(1).max(80).optional(),
  });
  registry.register('verify.describe', {
    paramsSchema: VerifyDescribeSchema,
    handler: async (rawParams) => {
      const { id, operationalRunId, manualTurnId, taskId } = rawParams as z.infer<
        typeof VerifyDescribeSchema
      >;
      const project = requireProject(id);
      try {
        if (manualTurnId) {
          if (operationalRunId)
            throw new RpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'Choose one verification subject.');
          await operationCall(() => manualTurns.assertTree(project, manualTurnId, taskId));
        }
        const target = operationalRunId ? checkedOperation(id, operationalRunId) : null;
        const path = await resolveAuthorizedWorktree(project, target?.worktree);
        if (target && !sameFilesystemPath(path, target.worktree)) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, 'The operational worktree identity changed.');
        }
        const config = await loadVerifyConfig(path);
        return {
          digest: verifyConfigDigest(config),
          commands: config.steps.map((step) => ({
            run: [step.cmd, ...step.args],
            cwd: step.cwd ?? '.',
            envKeys: Object.keys(step.env ?? {}),
          })),
        };
      } catch (error) {
        if (error instanceof VerifyConfigError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, error.message, { code: error.code });
        }
        throw error;
      }
    },
  });

  registry.register('verify.latest', {
    paramsSchema: DispatchProjectSchema.extend({ taskId: z.string().min(1) }),
    handler: (params) => {
      const { projectId, taskId } = params as { projectId: string; taskId: string };
      requireProject(projectId);
      return deps.repos.verification.getLatestForProject(projectId, taskId)?.result ?? null;
    },
  });

  registry.register('verify.run', {
    paramsSchema: VerifyRunParamsSchema,
    handler: async (rawParams, context) => {
      const {
        projectId,
        worktreePath,
        taskId,
        operationalRunId,
        manualTurnId,
        requireActiveProject,
        expectedConfigDigest,
      } = rawParams as z.infer<typeof VerifyRunParamsSchema>;
      const project = requireProject(projectId);
      if (
        context.supervised &&
        (!requireActiveProject || !expectedConfigDigest || worktreePath !== undefined)
      ) {
        throw new RpcError(
          RPC_ERROR_CODES.UNAUTHORIZED,
          'Verification requires a native confirmation for the active project',
          { code: 'E_IPC_VERIFY_SCOPE' },
        );
      }
      if (
        requireActiveProject &&
        deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) !== projectId
      ) {
        throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The project is no longer active', {
          code: 'E_DESKTOP_NOT_AUTHORIZED',
        });
      }

      if (taskId !== undefined) {
        const task = deps.repos.tasks.getById(taskId);
        if (!task || task.projectId !== project.id) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, `Task not found in project: ${taskId}`, {
            code: 'TASK_NOT_FOUND',
          });
        }
      }

      const operation = operationalRunId ? checkedOperation(projectId, operationalRunId) : null;
      if (manualTurnId && (operation || worktreePath !== undefined))
        throw new RpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'Choose one verification subject.');
      const manual = manualTurnId
        ? await operationCall(() => manualTurns.assertTree(project, manualTurnId, taskId))
        : null;
      if (operation && (taskId !== operation.taskId || worktreePath !== undefined)) {
        throw new RpcError(
          RPC_ERROR_CODES.UNAUTHORIZED,
          'Verify requires the task that owns the operational worktree',
        );
      }
      let targetWorktree: string;
      try {
        targetWorktree = await resolveAuthorizedWorktree(
          project,
          operation?.worktree ?? worktreePath,
        );
        if (operation && !sameFilesystemPath(targetWorktree, operation.worktree)) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, 'The operational worktree identity changed.');
        }
      } catch (err) {
        if (err instanceof RpcError) {
          throw err;
        }
        throw rethrowGitRpcError(err);
      }

      try {
        const [latestFixture] =
          taskId && sameFilesystemPath(project.rootPath, targetWorktree)
            ? deps.repos.fixtureRuns.list(projectId, 1, taskId)
            : [];
        deps.storage?.pressure.assertWritable();
        const verifyDeps = createCoreVerifyDeps(
          deps.rawDir,
          deps.storage?.recording('verification_and_script_logs', {
            projectId,
            taskId,
            sessionId: operation?.sessionId ?? manual?.sessionId,
            review: true,
          }),
        );
        const runCommand = verifyDeps.runCommand;
        let manualChecked = false;
        if (manual && runCommand) {
          verifyDeps.runCommand = async (input) => {
            if (!manualChecked) {
              await operationCall(() => manualTurns.assertTree(project, manual.id, taskId));
              if (requireActiveProject) requireActiveDesktop(projectId, context);
              manualChecked = true;
            }
            return runCommand(input);
          };
        }
        let result = await runVerifyBundle({
          repoRoot: targetWorktree,
          expectedConfigDigest,
          runId: ulid(),
          rawDir: deps.rawDir,
          onProgress: (event) => {
            deps.broadcast?.('verify.progress', {
              projectId: project.id,
              ...(taskId !== undefined ? { taskId } : {}),
              stepId: event.stepId,
              status: event.status,
            });
          },
          deps: verifyDeps,
        });

        if (manual) {
          const intact = await manualTurns
            .assertTree(project, manual.id, taskId)
            .then(() => true)
            .catch(() => false);
          if (!intact) result = { ...result, status: 'stale' };
          deps.repos.productRecords.handle.transaction(() => {
            const verification = deps.repos.verification.insert({
              projectId,
              taskId: manual.taskId,
              worktreePath: targetWorktree,
              result,
            });
            manualTurns.linkCheck(manual, verification.id);
            if (!deps.operations?.store.active(projectId, manual.taskId)) {
              deps.repos.tasks.updateStatus({
                taskId: manual.taskId,
                actor: 'core',
                evidenceRef: verification.id,
                toStatus: result.status === 'passed' ? 'completed_verified' : 'done_unverified',
              });
            }
          });
        } else if (operation && deps.operations) {
          const store = deps.operations.store;
          const event = store.db.transaction(() => {
            const verification = deps.repos.verification.insert({
              projectId,
              taskId,
              worktreePath: targetWorktree,
              result,
            });
            const evidence = store.append(operation, 'verify.finished', {
              verificationId: verification.id,
              status: result.status,
              headSha: result.headSha,
              treeStateHash: result.treeStateHash,
            });
            if (operation.stepId)
              deps.repos.taskPlans.recordEvent(
                projectId,
                operation.taskId,
                operation.stepId,
                evidence.eventId,
              );
            if (store.list(projectId, operation.taskId)[0]?.id === operation.id) {
              deps.repos.tasks.updateStatus({
                taskId: operation.taskId,
                actor: 'core',
                evidenceRef: evidence.eventId,
                toStatus: result.status === 'passed' ? 'completed_verified' : 'done_unverified',
              });
            }
            return evidence;
          });
          deps.broadcast?.('run.event', event);
        } else if (deps.runs) {
          deps.runs.recordVerification(
            projectId,
            taskId ?? null,
            targetWorktree,
            result,
            latestFixture?.status === 'done' ? runSummary(latestFixture) : undefined,
          );
        } else {
          deps.repos.verification.insert({
            projectId,
            taskId: taskId ?? null,
            worktreePath: targetWorktree,
            result,
          });
        }

        return result;
      } catch (err) {
        if (err instanceof VerifyConfigError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
        }
        if (err instanceof GitError) {
          rethrowGitRpcError(err);
        }
        throw err;
      }
    },
  });

  registry.register('report.build', {
    paramsSchema: ReportBuildParamsSchema,
    handler: async (rawParams) => {
      const { projectId, taskId, base, summary } = rawParams as z.infer<
        typeof ReportBuildParamsSchema
      >;
      const project = requireProject(projectId);

      try {
        const built = await buildProjectReport({
          repoRoot: project.rootPath,
          projectId: project.id,
          projectName: project.name,
          taskId,
          base,
          summary,
          repos: deps.repos,
        });
        const operationalRuns =
          deps.operations?.store.list(projectId, taskId).map((run) => ({
            ...summarizeOperationalRun(run),
            verificationEvents: deps.repos.events.listRecent(25, {
              projectId,
              runId: run.id,
              type: 'verify.finished',
            }),
          })) ?? [];
        const lines = operationalRuns.map((run) => {
          const checkpoint = run.checkpointId ?? '—';
          const verification =
            run.verificationEvents.map((event) => event.eventId).join(', ') || '—';
          return `| ${run.id} | ${run.provider} | ${run.status} | ${checkpoint} | ${verification} |`;
        });
        const section = [
          '\n## Execuções operacionais',
          '',
          '| Execução | Provedor | Estado | Checkpoint | Verify |',
          '| --- | --- | --- | --- | --- |',
          ...lines,
          '',
        ].join('\n');
        const manual = manualTurns.list(projectId, { taskId });
        const manualSection = manual.length
          ? [
              '\n## Turnos interativos atribuídos pelo usuário',
              '',
              '| Turno | Provedor | Sessão | Tarefa | Verify |',
              '| --- | --- | --- | --- | --- |',
              ...manual.map(
                (turn) =>
                  `| ${turn.id} | ${turn.provider} | ${turn.sessionId} | ${turn.taskId} | ${turn.verificationStatus ?? '—'} ${turn.verificationId ?? ''} |`,
              ),
              '',
            ].join('\n')
          : '';
        return {
          markdown: built.markdown + (lines.length ? section : '') + manualSection,
          json: {
            ...built.json,
            ...(lines.length ? { operationalRuns } : {}),
            ...(manual.length ? { manualTurns: manual } : {}),
          },
        };
      } catch (err) {
        if (err instanceof ReportBuildError || err instanceof ProjectConfigError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
        }
        if (err instanceof GitError) {
          rethrowGitRpcError(err);
        }
        throw err;
      }
    },
  });

  const rethrowRoutingRpcError = (err: unknown): never => {
    if (err instanceof RoutingServiceError) {
      throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, {
        code: err.code,
        ...(err.reason !== null ? { reason: err.reason } : {}),
        ...(err.violations.length > 0 ? { violations: err.violations } : {}),
      });
    }
    throw err;
  };

  const dispatchContext = (projectId: string) => ({
    project: requireProject(projectId),
    policy: routingService.readPolicy(projectId),
    capabilities: deps.repos.capabilities.list(),
    quota: deps.repos.quota.listLatestWindows(),
    providerContexts: Object.fromEntries(
      PROVIDER_IDS.map((provider) => [provider, deps.repos.providerContexts.current(provider)]),
    ),
    now: Date.now(),
  });

  const recommendFor = (request: z.output<typeof RecommendationSchema>, affinityTarget?: string) =>
    recommend(
      dispatchContext(request.projectId),
      request,
      deps.repos.routingPolicies.getLatest(request.projectId)?.policyVersion ?? 0,
      pricingRates(deps.repos),
      deps.operations?.connections() ?? [],
      (target) =>
        deps.repos.productRecords.signals(
          target,
          request.nature,
          deps.repos.settings.get<'off' | 'project' | 'profile'>(
            `personalization:${request.projectId}`,
          ) ?? 'profile',
          request.projectId,
        ),
      affinityTarget ? (target) => JSON.stringify(target) === affinityTarget : undefined,
      benchmarkLookup(deps.repos),
    );
  registry.register('dispatch.recommend', {
    paramsSchema: RecommendationSchema,
    handler: (raw) => recommendFor(raw as z.output<typeof RecommendationSchema>),
  });
  const memory = deps.repos.projectContext;
  const requireActiveDesktop = (projectId: string, ctx: RpcCallContext) => {
    const project = requireProject(projectId);
    if (!ctx.supervised || deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) !== project.id)
      throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The active desktop project is required.');
    return project;
  };
  const readCacheSettings = (projectId: string) => {
    const profiles = activeCacheProfiles(deps.repos, projectId);
    return {
      enabled:
        profiles.some((profile) => profile.result.passed) &&
        deps.repos.settings.get<boolean>(`cache_affinity:${projectId}`) === true,
      thresholdPercent: deps.repos.settings.get<number>(`cache_threshold:${projectId}`) ?? 70,
      profiles: profiles.map(({ provider, model, result, pairs }) => ({
        provider,
        model,
        result,
        pairs,
      })),
    };
  };
  const operationCall = async <T>(work: () => T | Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof OperationError) {
        throw new RpcError(RPC_DOMAIN_ERROR_CODE, error.message, { code: error.code });
      }
      throw error;
    }
  };
  const interactive = deps.interactive;
  registry.register('sessions.manualTurns', {
    paramsSchema: DispatchProjectSchema.extend({ sessionId: z.ulid() }),
    handler: (raw, ctx) => {
      const { projectId, sessionId } = raw as { projectId: string; sessionId: string };
      return manualTurns.list(requireActiveDesktop(projectId, ctx).id, { sessionId });
    },
  });
  registry.register('sessions.recordTurn', {
    paramsSchema: ManualTurnSchema,
    handler: (raw, ctx) =>
      operationCall(() => {
        const input = raw as z.output<typeof ManualTurnSchema>;
        return manualTurns.record(requireActiveDesktop(input.projectId, ctx), input, () =>
          requireActiveDesktop(input.projectId, ctx),
        );
      }),
  });
  if (interactive) {
    const TerminalBegin = DispatchProjectSchema.extend({
      provider: ProviderIdSchema,
      collector: z.boolean(),
      nativeApproved: z.literal(true),
    });
    registry.register('terminal.begin', {
      paramsSchema: TerminalBegin,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, provider, collector } = raw as z.output<typeof TerminalBegin>;
          return interactive.begin(requireActiveDesktop(projectId, ctx), provider, collector, () =>
            requireActiveDesktop(projectId, ctx),
          );
        }),
    });
    const TerminalStarted = DispatchProjectSchema.extend({ id: z.ulid() });
    registry.register('terminal.started', {
      paramsSchema: TerminalStarted,
      handler: (raw, ctx) => {
        const { projectId, id } = raw as z.output<typeof TerminalStarted>;
        requireActiveDesktop(projectId, ctx);
        return interactive.started(id, projectId);
      },
    });
    for (const method of ['terminal.sample', 'terminal.finish'] as const) {
      const TerminalUpdate = z.strictObject({
        id: z.ulid(),
        state: z.enum(['done', 'failed', 'interrupted']).optional(),
      });
      registry.register(method, {
        paramsSchema: TerminalUpdate,
        handler: (raw, ctx) => {
          if (!ctx.supervised)
            throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The supervised desktop is required.');
          const { id, state } = raw as z.output<typeof TerminalUpdate>;
          return method === 'terminal.sample'
            ? interactive.sample(id)
            : interactive.finish(id, state ?? 'interrupted');
        },
      });
    }
  }
  registry.register('cache.status', {
    paramsSchema: DispatchProjectSchema,
    handler: (raw, ctx) =>
      readCacheSettings(requireActiveDesktop((raw as { projectId: string }).projectId, ctx).id),
  });
  registry.register('cache.calibrate', {
    paramsSchema: DispatchProjectSchema,
    handler: (raw, ctx) => {
      const project = requireActiveDesktop((raw as { projectId: string }).projectId, ctx);
      const profiles = calibrateProjectCache(deps.repos.productRecords.handle, project.id);
      deps.repos.settings.set(`cache_calibration:${project.id}`, profiles);
      if (!profiles.some((profile) => profile.result.passed))
        deps.repos.settings.set(`cache_affinity:${project.id}`, false);
      return readCacheSettings(project.id);
    },
  });
  registry.register('cache.affinity', {
    paramsSchema: CacheAffinitySchema,
    handler: (raw, ctx) => {
      const { projectId, enabled } = raw as z.output<typeof CacheAffinitySchema>;
      requireActiveDesktop(projectId, ctx);
      if (
        enabled &&
        !readCacheSettings(projectId).profiles.some((profile) => profile.result.passed)
      )
        throw new RpcError(
          RPC_ERROR_CODES.INVALID_PARAMS,
          'A successful paired calibration is required.',
        );
      deps.repos.settings.set(`cache_affinity:${projectId}`, enabled);
      return readCacheSettings(projectId);
    },
  });
  registry.register('cache.threshold', {
    paramsSchema: CacheThresholdSchema,
    handler: (raw, ctx) => {
      const { projectId, thresholdPercent } = raw as z.output<typeof CacheThresholdSchema>;
      requireActiveDesktop(projectId, ctx);
      deps.repos.settings.set(`cache_threshold:${projectId}`, thresholdPercent);
      return readCacheSettings(projectId);
    },
  });
  registry.register('context.inventory', {
    paramsSchema: DispatchProjectSchema,
    handler: (raw, ctx) =>
      memory.inventory(requireActiveDesktop((raw as { projectId: string }).projectId, ctx).id),
  });
  registry.register('context.list', {
    paramsSchema: ResourceListSchema,
    handler: (raw, ctx) => {
      const input = raw as z.output<typeof ResourceListSchema>;
      requireActiveDesktop(input.projectId, ctx);
      return memory.page(input);
    },
  });
  registry.register('context.add', {
    paramsSchema: ResourceAddSchema,
    handler: (raw, ctx) => {
      const input = raw as z.output<typeof ResourceAddSchema>;
      requireActiveDesktop(input.projectId, ctx);
      return memory.add(input);
    },
  });
  registry.register('taskPlan.get', {
    paramsSchema: TaskPlanKeySchema,
    handler: (raw, ctx) => {
      const { projectId, taskId } = TaskPlanKeySchema.parse(raw);
      requireActiveDesktop(projectId, ctx);
      if (deps.repos.tasks.getById(taskId)?.projectId !== projectId)
        throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'Task is outside this project.');
      return deps.repos.taskPlans.get(projectId, taskId);
    },
  });
  registry.register('taskPlan.save', {
    paramsSchema: TaskPlanSaveSchema,
    handler: (raw, ctx) => {
      const { projectId, taskId, revision, steps } = TaskPlanSaveSchema.parse(raw);
      requireActiveDesktop(projectId, ctx);
      return deps.repos.taskPlans.save(projectId, taskId, revision, steps);
    },
  });
  registry.register('context.retention', {
    paramsSchema: ResourceRetentionSchema,
    handler: (raw, ctx) => {
      const { projectId, archiveAfterDays } = raw as z.output<typeof ResourceRetentionSchema>;
      requireActiveDesktop(projectId, ctx);
      memory.setRetention(projectId, archiveAfterDays);
      return {};
    },
  });
  for (const [method, restore] of [
    ['context.archive', false],
    ['context.restore', true],
  ] as const) {
    registry.register(method, {
      paramsSchema: ResourceEntrySchema,
      handler: (raw, ctx) => {
        const { projectId, entryId } = raw as z.output<typeof ResourceEntrySchema>;
        requireActiveDesktop(projectId, ctx);
        return memory.archive(projectId, entryId, restore);
      },
    });
  }
  const product = deps.repos.productRecords;
  const pricing = new PriceCatalog(deps.repos);
  const automaticCatalog = () => deps.repos.settings.get<boolean>('catalog_auto_refresh') === true;
  const catalogStatus = () => ({
    ...product.catalogs(automaticCatalog()),
    prices: pricing.status(),
  });
  registry.register('catalog.status', {
    paramsSchema: EmptyParamsSchema,
    handler: catalogStatus,
  });
  registry.register('catalog.preference', {
    paramsSchema: CatalogPreferenceSchema,
    handler: (raw, ctx) => {
      if (!ctx.supervised)
        throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The supervised desktop is required.');
      const { automatic } = raw as z.output<typeof CatalogPreferenceSchema>;
      deps.repos.settings.set('catalog_auto_refresh', automatic);
      return catalogStatus();
    },
  });
  registry.register('catalog.usePrices', {
    paramsSchema: PriceVersionSchema,
    handler: (raw, ctx) => {
      if (!ctx.supervised)
        throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The supervised desktop is required.');
      pricing.use((raw as z.output<typeof PriceVersionSchema>).version);
      return catalogStatus();
    },
  });
  registry.register('feedback.get', {
    paramsSchema: FeedbackKeySchema,
    handler: (raw, ctx) => {
      const { projectId, taskId } = raw as z.output<typeof FeedbackKeySchema>;
      requireActiveDesktop(projectId, ctx);
      return product.feedback(projectId, taskId);
    },
  });
  registry.register('feedback.vote', {
    paramsSchema: FeedbackVoteSchema,
    handler: (raw, ctx) => {
      const input = raw as z.output<typeof FeedbackVoteSchema>;
      requireActiveDesktop(input.projectId, ctx);
      return product.vote(input);
    },
  });
  registry.register('feedback.preference', {
    paramsSchema: PersonalPreferenceSchema,
    handler: (raw, ctx) => {
      const { projectId, scope } = raw as z.output<typeof PersonalPreferenceSchema>;
      requireActiveDesktop(projectId, ctx);
      deps.repos.settings.set(`personalization:${projectId}`, scope);
      return {};
    },
  });
  registry.register('feedback.scope', {
    paramsSchema: DispatchProjectSchema,
    handler: (raw, ctx) => {
      const { projectId } = raw as { projectId: string };
      requireActiveDesktop(projectId, ctx);
      return (
        deps.repos.settings.get<'off' | 'project' | 'profile'>(`personalization:${projectId}`) ??
        'profile'
      );
    },
  });
  registry.register('feedback.reset', {
    paramsSchema: DispatchProjectSchema,
    handler: (raw, ctx) => {
      const { projectId } = raw as { projectId: string };
      requireActiveDesktop(projectId, ctx);
      product.reset(projectId);
      return {};
    },
  });
  registry.register('promptLab.list', {
    paramsSchema: DispatchProjectSchema,
    handler: (raw, ctx) =>
      product.prompts(requireActiveDesktop((raw as { projectId: string }).projectId, ctx).id),
  });
  registry.register('promptLab.save', {
    paramsSchema: PromptLabSchema,
    handler: (raw, ctx) => {
      const input = raw as z.output<typeof PromptLabSchema>;
      requireActiveDesktop(input.projectId, ctx);
      return product.prompt(input);
    },
  });
  registry.register('prompt.preflight', {
    paramsSchema: PromptPreflightSchema,
    handler: (raw) => {
      const { text, precision } = raw as z.output<typeof PromptPreflightSchema>;
      const sanitized = redact(text);
      const cleaned = sanitized.trim();
      const limit = precision ? 320 : 4800;
      return {
        text: cleaned,
        characters: cleaned.length,
        originalCharacters: text.length,
        redacted: sanitized !== text,
        fits: cleaned.length <= limit,
        limit,
      };
    },
  });
  registry.register('drafts.inbox', {
    paramsSchema: DispatchProjectSchema,
    handler: (raw, ctx) => {
      const { projectId } = raw as { projectId: string };
      requireActiveDesktop(projectId, ctx);
      return deps.repos.drafts.list({ projectId, status: 'new' }, 20);
    },
  });
  registry.register('companion.start', {
    paramsSchema: DispatchProjectSchema.extend({ nativeApproved: z.literal(true) }),
    handler: async (raw, ctx) => {
      const { projectId } = DispatchProjectSchema.parse({
        projectId: (raw as { projectId: string }).projectId,
      });
      requireActiveDesktop(projectId, ctx);
      if (!deps.companion) throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'Unavailable');
      try {
        return await deps.companion.start(
          projectId,
          deps,
          () => deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) === projectId,
        );
      } catch {
        throw new RpcError(RPC_DOMAIN_ERROR_CODE, 'TLS_REQUIRED');
      }
    },
  });
  registry.register('companion.stop', {
    paramsSchema: EmptyParamsSchema,
    handler: () => deps.companion?.stop() ?? {},
  });
  registry.register('drafts.import', {
    paramsSchema: DraftImportSchema,
    handler: (raw, ctx) => {
      const { projectId, text } = raw as z.output<typeof DraftImportSchema>;
      requireActiveDesktop(projectId, ctx);
      const body = redact(text.trim()).replace(/[A-Z]:\\Users\\[^\\\s]+/gi, 'C:\\Users\\[USER]');
      if (!body || Buffer.byteLength(body) > 204800)
        throw new RpcError(
          RPC_ERROR_CODES.INVALID_PARAMS,
          'The sanitized draft exceeds the inbox limits.',
        );
      return deps.repos.drafts.create({ projectId, origin: 'user', body });
    },
  });
  registry.register('drafts.use', {
    paramsSchema: DraftSelectSchema,
    handler: (raw, ctx) => {
      const { projectId, id } = raw as z.output<typeof DraftSelectSchema>;
      requireActiveDesktop(projectId, ctx);
      const draft = deps.repos.drafts.getById(id);
      if (!draft || draft.projectId !== projectId || draft.status !== 'new')
        throw new RpcError(RPC_DOMAIN_ERROR_CODE, 'The draft is unavailable in this project.');
      return deps.repos.drafts.updateStatus(id, 'promoted');
    },
  });
  const direct = deps.direct;
  if (direct) {
    const desktopChat = (ctx: RpcCallContext) => {
      if (!ctx.supervised)
        throw new RpcError(
          RPC_ERROR_CODES.UNAUTHORIZED,
          'Direct conversations require the supervised desktop.',
        );
    };
    registry.register('direct.providers', {
      paramsSchema: EmptyParamsSchema,
      handler: (_raw, ctx) => {
        desktopChat(ctx);
        return direct.providers();
      },
    });
    registry.register('direct.terminal', {
      paramsSchema: DispatchProjectSchema,
      handler: (raw, ctx) => {
        const { projectId } = DispatchProjectSchema.parse(raw);
        requireActiveDesktop(projectId, ctx);
        return direct.terminal(projectId);
      },
    });
    registry.register('direct.history', {
      paramsSchema: DirectHistorySchema,
      handler: (raw, ctx) => {
        desktopChat(ctx);
        const { projectId, ...filter } = raw as z.output<typeof DirectHistorySchema>;
        return direct.history(projectId, filter);
      },
    });
    const NativeDirectSend = DirectSendSchema.extend({ nativeTicket: z.uuid().optional() });
    registry.register('direct.send', {
      paramsSchema: NativeDirectSend,
      handler: (raw, ctx) => {
        desktopChat(ctx);
        const { nativeTicket, ...request } = raw as z.output<typeof NativeDirectSend>;
        return direct.send(request, nativeTicket);
      },
    });
    registry.register('direct.stop', {
      paramsSchema: DirectTurnKeySchema,
      handler: (raw, ctx) => {
        desktopChat(ctx);
        const { projectId, turnId } = raw as z.output<typeof DirectTurnKeySchema>;
        direct.stop(projectId, turnId);
        return {};
      },
    });
    registry.register('direct.permissions', {
      paramsSchema: DirectPermissionKeySchema,
      handler: (raw, ctx) => {
        desktopChat(ctx);
        const { projectId, conversationId, permission } = raw as z.output<
          typeof DirectPermissionKeySchema
        >;
        direct.setPermission(projectId, conversationId, permission);
        return {};
      },
    });
  }
  const operations = deps.operations;
  if (operations) {
    const active = (projectId: string, context: RpcCallContext) => {
      if (
        !context.supervised ||
        deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) !== projectId
      ) {
        throw new RpcError(
          RPC_ERROR_CODES.UNAUTHORIZED,
          'The operation requires the active supervised desktop project',
        );
      }
    };
    const routeGuard =
      (
        projectId: string,
        context: RpcCallContext,
        requireAccepted: boolean,
        automatic = false,
        antigravityZeroDeclared = false,
      ) =>
      (
        taskId: string,
        target: z.output<typeof OperationalPrepareSchema>['target'],
        access = 'read_only',
        role: z.output<typeof OperationalPrepareSchema>['role'] = 'implementation',
        runId = '',
      ) => {
        active(projectId, context);
        const task = deps.repos.tasks.getById(taskId);
        if (!task || task.projectId !== projectId)
          throw new OperationError('TASK_NOT_FOUND', 'Task unavailable in this project.');
        const current = dispatchContext(projectId);
        if (antigravityZeroDeclared && target.provider === 'antigravity') {
          const observed = current.providerContexts.antigravity ?? null;
          current.providerContexts.antigravity = antigravityCreditPreview(observed) ?? observed;
        }
        const db = operations.store.db.db;
        const scenario =
          role === 'implementation'
            ? undefined
            : {
                concurrentSessions: Number(
                  db
                    .prepare(`SELECT count(*) AS count FROM runs
            WHERE project_id = ? AND id != ? AND status IN ('starting','running')`)
                    .get(projectId, runId)?.count ?? 0,
                ),
                depth: 1,
                delegations: Number(
                  db
                    .prepare(`SELECT count(*) AS count FROM runs
            WHERE project_id = ? AND task_id = ? AND id != ? AND purpose IN ('orchestrator','review')`)
                    .get(projectId, taskId, runId)?.count ?? 0,
                ),
                independentReview: true,
                implementationProvider:
                  operations.store
                    .list(projectId, taskId)
                    .find((run) => run.role === 'implementation')?.provider ??
                  deps.repos.fixtureRuns.list(projectId, 1, taskId)[0]?.provider,
              };
        const result = decideRoute(current, {
          taskClass: task.class ?? 'N1',
          target,
          role,
          access: 'read_only',
          scope: 'localized',
          scenario,
        });
        if (
          result.reason === 'target_not_allowed' ||
          [
            'budget_exceeded',
            'review_requires_independence',
            'review_requires_different_provider',
          ].includes(result.reason) ||
          (automatic &&
            ![
              'target_verified',
              'quota_exhausted',
              'quota_floor',
              'coverage_unverified',
              'quota_unverified',
              'attestation_required',
              'capability_unverified',
            ].includes(result.reason)) ||
          (requireAccepted &&
            (access === 'read_only'
              ? !result.accepted
              : [
                  'billing_blocked',
                  'no_route',
                  'route_requires_justification',
                  'route_requires_confirmation',
                  'tier_requires_confirmation',
                ].includes(result.reason)))
        ) {
          throw new OperationError(
            'OPERATION_ROUTE_DENIED',
            'Routing does not admit this exact target.',
          );
        }
        const coordinator = activeCoordinator(current.policy, target.provider);
        return {
          policyVersion: deps.repos.routingPolicies.getLatest(projectId)?.policyVersion ?? 0,
          quotaFloor: current.policy.budget.quota_floor_pct,
          coordinator: coordinator && {
            ...coordinator,
            individual: current.policy.coordination === 'individual',
            budget: current.policy.budget.max_delegations_per_task,
            depth: current.policy.budget.max_depth,
          },
        };
      };
    const automation = new QuotaAutomation(operations);
    registry.register('orchestrator.requests', {
      paramsSchema: DispatchProjectSchema,
      handler: (raw, ctx) => {
        const { projectId } = raw as z.output<typeof DispatchProjectSchema>;
        requireActiveDesktop(projectId, ctx);
        return operations.delegations.list(projectId);
      },
    });
    registry.register('orchestrator.prepare', {
      paramsSchema: DelegationKeySchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, id } = raw as z.output<typeof DelegationKeySchema>;
          return operations.prepareDelegation(
            requireActiveDesktop(projectId, ctx),
            id,
            routeGuard(projectId, ctx, false),
          );
        }),
    });
    registry.register('orchestrator.decline', {
      paramsSchema: DelegationKeySchema,
      handler: (raw, ctx) => {
        const { projectId, id } = raw as z.output<typeof DelegationKeySchema>;
        requireActiveDesktop(projectId, ctx);
        operations.delegations.update(projectId, id, 'pending', 'declined');
        return {};
      },
    });
    registry.register('approvals.list', {
      paramsSchema: OperationalRunSchema,
      handler: (raw, ctx) => {
        const { projectId, runId } = raw as z.output<typeof OperationalRunSchema>;
        requireActiveDesktop(projectId, ctx);
        return operations.approvals.list(projectId, runId);
      },
    });
    registry.register('approvals.describe', {
      paramsSchema: ToolApprovalKeySchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId, id } = raw as z.output<typeof ToolApprovalKeySchema>;
          requireActiveDesktop(projectId, ctx);
          return operations.approvals.describe(projectId, runId, id);
        }),
    });
    registry.register('approvals.claimBrowser', {
      paramsSchema: ToolApprovalKeySchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId, id } = ToolApprovalKeySchema.parse(raw);
          requireActiveDesktop(projectId, ctx);
          return operations.approvals.claimBrowser(projectId, runId, id);
        }),
    });
    const ResolveToolApprovalSchema = ToolApprovalKeySchema.extend({
      result: z.string().max(12000).optional(),
      approve: z.boolean(),
      nativeApproved: z.literal(true),
    });
    registry.register('approvals.resolve', {
      paramsSchema: ResolveToolApprovalSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId, id, approve, result } = raw as z.output<
            typeof ResolveToolApprovalSchema
          >;
          requireActiveDesktop(projectId, ctx);
          return operations.approvals.resolve(projectId, runId, id, approve, result);
        }),
    });
    if (deps.supervised)
      operations.installMaintenance(async () => {
        const ctx = { client: 'scheduler', supervised: true };
        const lastPriceCheck = pricing.status().lastCheck?.at;
        if (
          automaticCatalog() &&
          (!lastPriceCheck || Date.now() - Date.parse(lastPriceCheck) >= 24 * 60 * 60 * 1000)
        ) {
          void pricing.refresh().catch(() => undefined);
        }
        const projectId = deps.repos.settings.get<string>(ACTIVE_PROJECT_SETTING_KEY);
        if (!projectId || !deps.repos.projects.getById(projectId)) return;
        const project = requireActiveDesktop(projectId, ctx);
        try {
          await automation.sweep(project, routeGuard(projectId, ctx, false, true), (id) =>
            deps.repos.tasks.getById(id),
          );
        } finally {
          const ticket = operations.delegations.findAutomatic(project.id);
          if (ticket && !operations.store.hasImpasse(project.id, ticket.taskId, ticket.target)) {
            try {
              const guard = routeGuard(projectId, ctx, true);
              const route = guard(ticket.taskId, ticket.target, 'read_only', ticket.role);
              if (route.coordinator?.mode === 'semi_autonomous') {
                const prepared = await operations.prepareDelegation(project, ticket.id, guard);
                if (prepared.authorization === 'requires_confirmation')
                  await operations.confirm(projectId, prepared.id, guard);
              }
            } catch {
              operations.delegations.update(projectId, ticket.id, 'pending', 'blocked');
            }
          }
          const previous = deps.repos.settings.get<number>('catalog_last_refresh') ?? 0;
          if (automaticCatalog() && Date.now() - previous >= 6 * 60 * 60 * 1000) {
            deps.repos.settings.set('catalog_last_refresh', Date.now());
            for (const provider of project.allowedProviders) {
              if (
                !automaticCatalog() ||
                deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) !== projectId
              )
                break;
              await operations.probe(provider);
            }
          }
        }
      });
    registry.register('operations.autoDescribe', {
      paramsSchema: QuotaConsentSchema,
      handler: (raw, ctx) =>
        operationCall(async () => {
          const input = raw as z.output<typeof QuotaConsentSchema>;
          const project = requireActiveDesktop(input.projectId, ctx);
          await operations.probeTarget(project, input.target);
          return automation.describe(
            input,
            requireActiveDesktop(project.id, ctx),
            routeGuard(input.projectId, ctx, false, true),
          );
        }),
    });
    registry.register('operations.autoGrant', {
      paramsSchema: QuotaConsentSchema.extend({
        nativeApproved: z.literal(true),
        approvalDigest: z.string().regex(/^[a-f0-9]{64}$/),
      }),
      handler: (raw, ctx) =>
        operationCall(() => {
          const input = raw as z.output<typeof QuotaConsentSchema> & { approvalDigest: string };
          return automation.grant(
            input,
            input.approvalDigest,
            requireActiveDesktop(input.projectId, ctx),
            routeGuard(input.projectId, ctx, false, true),
          );
        }),
    });
    registry.register('operations.autoRevoke', {
      paramsSchema: OperationalRunSchema,
      handler: (raw, ctx) => {
        const { projectId, runId } = raw as z.output<typeof OperationalRunSchema>;
        requireActiveDesktop(projectId, ctx);
        return automation.revoke(projectId, runId);
      },
    });
    const continuationFor = (projectId: string, runId: string) => {
      const attempt = operations.get(projectId, runId);
      const task = deps.repos.tasks.getById(attempt.taskId);
      if (!task || task.projectId !== projectId)
        throw new OperationError('TASK_NOT_FOUND', 'Task unavailable in this project.');
      const cache = readCacheSettings(projectId);
      const cachedSession = cache.enabled
        ? deps.repos.sessions
            .list(projectId, activeCacheProfiles(deps.repos, projectId))
            .find(
              (session) =>
                session.id === attempt.sessionId &&
                session.warmth.resumable &&
                session.warmth.state === 'hot' &&
                session.warmth.contextUsedFraction != null &&
                session.warmth.contextUsedFraction * 100 < cache.thresholdPercent &&
                !session.warmth.unsuitable &&
                session.worktree === attempt.worktree,
            )
        : undefined;
      const recommendations = recommendFor(
        {
          projectId,
          taskClass: task.class ?? 'N1',
          role: 'implementation',
          access: 'read_only',
          scope: 'localized',
          nature: 'localized_change',
        },
        cachedSession ? JSON.stringify(operations.store.target(attempt.id)) : undefined,
      );
      return {
        task,
        attempt,
        plan: continuationPlan(
          attempt,
          recommendations.candidates,
          memory,
          Date.now(),
          deps.repos.taskPlans.get(projectId, task.id),
        ),
      };
    };
    registry.register('operations.continuation', {
      paramsSchema: ContinuationSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId } = raw as z.output<typeof ContinuationSchema>;
          requireActiveDesktop(projectId, ctx);
          return continuationFor(projectId, runId).plan;
        }),
    });
    registry.register('operations.prepareResume', {
      paramsSchema: ResumePrepareSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId, provider } = raw as z.output<typeof ResumePrepareSchema>;
          const project = requireActiveDesktop(projectId, ctx);
          const { task, plan, attempt } = continuationFor(projectId, runId);
          const grant = automation.pending(projectId, runId);
          const elected = grant?.input.target.provider === provider ? grant : null;
          const target =
            elected?.input.target ??
            plan?.alternatives.find(
              (item) =>
                item.option.target.provider === provider &&
                ['ok', 'unverified'].includes(item.option.availability),
            )?.option.target;
          if (
            !plan?.context ||
            !target ||
            !canPrepareContinuation(plan, attempt, provider, Date.now())
          )
            throw new OperationError(
              'OPERATION_EVIDENCE_UNAVAILABLE',
              'No eligible successor has been observed.',
            );
          return operations.prepare(
            {
              projectId,
              taskId: task.id,
              checkpointId: plan.checkpointId,
              prompt: plan.context,
              target: { ...target, serviceTier: 'standard' },
              ...(elected?.input.mode === 'native' ? { resume: 'native' as const } : {}),
            },
            project,
            task,
            routeGuard(projectId, ctx, false),
          );
        }),
    });
    registry.register('workspace.draft', {
      paramsSchema: WriteDraftSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, taskId } = raw as z.output<typeof WriteDraftSchema>;
          const project = requireActiveDesktop(projectId, ctx);
          if (deps.repos.tasks.getById(taskId)?.projectId !== project.id)
            throw new OperationError('TASK_NOT_FOUND', 'Task unavailable in this project.');
          return operations.createWriteDraft(project, taskId, () =>
            requireActiveDesktop(projectId, ctx),
          );
        }),
    });
    registry.register('workspace.rewindPlan', {
      paramsSchema: OperationalRunSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId } = raw as z.output<typeof OperationalRunSchema>;
          return operations.rewinds.plan(requireActiveDesktop(projectId, ctx), runId);
        }),
    });
    const AuthorizedRewind = RewindApplySchema.extend({ nativeApproved: z.literal(true) });
    registry.register('workspace.rewind', {
      paramsSchema: AuthorizedRewind,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId, digest } = raw as z.output<typeof AuthorizedRewind>;
          return operations.rewinds.apply(requireActiveDesktop(projectId, ctx), runId, digest, () =>
            requireActiveDesktop(projectId, ctx),
          );
        }),
    });
    registry.register('workspace.rewinds', {
      paramsSchema: OperationalRunSchema,
      handler: (raw, ctx) => {
        const { projectId, runId } = raw as z.output<typeof OperationalRunSchema>;
        requireActiveDesktop(projectId, ctx);
        return operations.rewinds.history(projectId, runId);
      },
    });
    registry.register('workspace.recoveryPlan', {
      paramsSchema: RecoveryScopeSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId, checkpointId, paths } = raw as z.output<
            typeof RecoveryScopeSchema
          >;
          return operations.rewinds.recoveryPlan(
            requireActiveDesktop(projectId, ctx),
            runId,
            checkpointId,
            paths,
          );
        }),
    });
    const AuthorizedRecovery = RecoveryApplySchema.extend({ nativeApproved: z.literal(true) });
    registry.register('workspace.recoverFiles', {
      paramsSchema: AuthorizedRecovery,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId, checkpointId, paths, digest } = raw as z.output<
            typeof AuthorizedRecovery
          >;
          return operations.rewinds.apply(
            requireActiveDesktop(projectId, ctx),
            runId,
            digest,
            () => requireActiveDesktop(projectId, ctx),
            { checkpointId, paths },
          );
        }),
    });
    registry.register('workspace.adoptRun', {
      paramsSchema: OperationalRunSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId } = raw as z.output<typeof OperationalRunSchema>;
          return operations.adoptWriteRun(requireActiveDesktop(projectId, ctx), runId);
        }),
    });
    registry.register('workspace.review', {
      paramsSchema: WriteReviewSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, draftId } = raw as z.output<typeof WriteReviewSchema>;
          return operations.reviewWriteDraft(requireActiveDesktop(projectId, ctx), draftId);
        }),
    });
    registry.register('workspace.publish', {
      paramsSchema: WritePublishSchema.extend({ nativeApproved: z.literal(true) }),
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, draftId, digest } = raw as z.output<typeof WritePublishSchema>;
          const project = requireActiveDesktop(projectId, ctx);
          return operations.publishWriteDraft(project, draftId, digest, () =>
            requireActiveDesktop(projectId, ctx),
          );
        }),
    });
    registry.register('providers.connections', {
      paramsSchema: EmptyParamsSchema,
      handler: () => operations.connections(),
    });
    registry.register('catalog.refresh', {
      paramsSchema: DispatchProjectSchema,
      handler: async (raw, ctx) => {
        const { projectId } = raw as { projectId: string };
        const project = requireActiveDesktop(projectId, ctx);
        await Promise.allSettled([
          pricing.refresh(),
          ...[...new Set(project.allowedProviders)].map((provider) => operations.probe(provider)),
        ]);
        return catalogStatus();
      },
    });
    registry.register('providers.login', {
      paramsSchema: ProviderProbeSchema.extend({ nativeApproved: z.literal(true) }),
      handler: (raw, ctx) =>
        operationCall(() => {
          if (!ctx.supervised)
            throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The supervised desktop is required.');
          return operations.beginLogin((raw as z.output<typeof ProviderProbeSchema>).provider);
        }),
    });
    registry.register('providers.loginStatus', {
      paramsSchema: ProviderProbeSchema,
      handler: (raw) =>
        operations.loginState((raw as z.output<typeof ProviderProbeSchema>).provider),
    });
    registry.register('providers.loginCancel', {
      paramsSchema: ProviderProbeSchema,
      handler: (raw, ctx) => {
        if (!ctx.supervised)
          throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The supervised desktop is required.');
        return operations.cancelLogin((raw as z.output<typeof ProviderProbeSchema>).provider);
      },
    });
    registry.register('providers.discover', {
      paramsSchema: ProviderProbeSchema,
      handler: (raw, ctx) => {
        if (!ctx.supervised)
          throw new RpcError(
            RPC_ERROR_CODES.UNAUTHORIZED,
            'Discovery requires the supervised desktop',
          );
        return operations.probe((raw as z.output<typeof ProviderProbeSchema>).provider);
      },
    });
    const setupProfiles = (context: ReturnType<typeof dispatchContext>): DispatchSetupProfile[] => {
      const connections = operations.connections();
      return readOnlySetupTargets.flatMap((target) => {
        const connection = connections.find((row) => row.provider === target.provider);
        if (!connection) return [];
        const observed = context.providerContexts[target.provider];
        const plan =
          observed?.mode === 'subscription' && observed.plan !== 'unknown' ? observed.plan : null;
        return [
          {
            target,
            connection,
            plan,
            configured: configuredForChat(context, target),
            canConfigure:
              !!plan &&
              connection.auth === 'subscription' &&
              connection.state === 'connected' &&
              operations.hasReadOnlyProfile(target) &&
              connection.models.some(
                ({ id, efforts }) =>
                  id === target.model && target.effort !== null && efforts.includes(target.effort),
              ),
          },
        ];
      });
    };
    registry.register('dispatch.setup', {
      paramsSchema: DispatchProjectSchema,
      handler: async (raw) => {
        const { projectId } = raw as z.output<typeof DispatchProjectSchema>;
        const context = dispatchContext(projectId);
        const [state, baseline] = await Promise.all([
          routingService.setupState(projectId),
          dispatchBaseline(context.project.rootPath),
        ]);
        const profiles = setupProfiles(context).map((profile) => ({
          ...profile,
          configured: state.source === 'saved' && profile.configured,
        }));
        return { ...state, baseline, profiles };
      },
    });
    registry.register('dispatch.setup.apply', {
      paramsSchema: DispatchSetupApplySchema,
      handler: async (raw, ctx) => {
        const { projectId, providers, baseVersion } = raw as z.output<
          typeof DispatchSetupApplySchema
        >;
        requireActiveDesktop(projectId, ctx);
        deps.storage?.pressure.assertWritable();
        try {
          if (providers.length === 0) return await routingService.importStudio(projectId);
          const context = dispatchContext(projectId);
          const selection = new Set(providers);
          const profiles = setupProfiles(context).filter(({ target }) =>
            selection.has(target.provider),
          );
          if (
            profiles.length !== selection.size ||
            profiles.some((profile) => !profile.canConfigure)
          ) {
            throw new RoutingServiceError(
              'INVALID_ROUTING_POLICY',
              'Discover the signed-in subscription and an approved CLI profile first.',
            );
          }
          return await routingService.applyStudio(
            projectId,
            addChatProfiles(
              context.policy,
              profiles,
              baseVersion === 0,
              context.project.allowedProviders,
            ),
            baseVersion,
          );
        } catch (error) {
          return rethrowRoutingRpcError(error);
        }
      },
    });
    registry.register('dispatch.setup.initializeGit', {
      paramsSchema: DispatchProjectSchema.extend({ nativeApproved: z.literal(true) }),
      handler: async (raw, ctx) => {
        const { projectId } = raw as z.output<typeof DispatchProjectSchema>;
        const project = requireActiveDesktop(projectId, ctx);
        deps.storage?.pressure.assertWritable();
        try {
          return await initializeDispatchBaseline(project.rootPath);
        } catch (error) {
          return rethrowGitRpcError(error);
        }
      },
    });
    registry.register('dispatch.setup.check', {
      paramsSchema: DispatchCheckSchema,
      handler: async (raw, ctx): Promise<DispatchCheck> => {
        const { projectId, target } = raw as z.output<typeof DispatchCheckSchema>;
        const project = requireActiveDesktop(projectId, ctx);
        const request = DispatchPreviewSchema.parse({ projectId, taskClass: 'N1', target });
        if (decideRoute(dispatchContext(projectId), request).reason === 'target_not_allowed') {
          return { reason: 'target_not_allowed' };
        }
        await operations.probeTarget(project, target);
        requireActiveDesktop(projectId, ctx);
        const context = dispatchContext(projectId);
        if (!operations.hasReadOnlyProfile(target)) return { reason: 'runtime_unavailable' };
        const creditPreview = antigravityCreditPreview(
          context.providerContexts[target.provider] ?? null,
        );
        if (creditPreview) context.providerContexts[target.provider] = creditPreview;
        const result = decideRoute(context, request);
        return {
          reason: creditPreview && result.accepted ? 'zero_credit_confirmation' : result.reason,
        };
      },
    });
    registry.register('dispatch.operation.prepare', {
      paramsSchema: OperationalPrepareSchema,
      handler: (raw, ctx) =>
        operationCall(async () => {
          const request = raw as z.output<typeof OperationalPrepareSchema>;
          const project = requireProject(request.projectId);
          active(request.projectId, ctx);
          const priorRun = request.previousRunId
            ? operations.store.get(project.id, request.previousRunId)
            : null;
          const taskId = request.taskId ?? priorRun?.taskId;
          if (request.previousRunId && (!priorRun || priorRun.taskId !== taskId))
            throw new OperationError(
              'NATIVE_RESUME_UNAVAILABLE',
              'The conversation turn is unavailable.',
            );
          const task = taskId
            ? deps.repos.tasks.getById(taskId)
            : await tasksService.create({
                projectId: project.id,
                title:
                  redact(request.prompt).split(/\r?\n/, 1)[0]?.trim().slice(0, 120) || 'Dispatcher',
                class: 'N1',
              });
          if (task?.projectId !== project.id)
            throw new OperationError('TASK_NOT_FOUND', 'Task unavailable in this project.');
          return operations.prepare(request, project, task, routeGuard(project.id, ctx, false));
        }),
    });
    registry.register('dispatch.operation.describe', {
      paramsSchema: OperationalConfirmSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, proposalId } = raw as z.output<typeof OperationalConfirmSchema>;
          active(projectId, ctx);
          return operations.describe(projectId, proposalId);
        }),
    });
    const NativeConfirmSchema = OperationalConfirmSchema.extend({
      nativeApproved: z.literal(true),
      accountConfirmed: z.literal(true).optional(),
      zeroCreditConfirmed: z.literal(true).optional(),
    });
    registry.register('dispatch.operation.confirm', {
      paramsSchema: NativeConfirmSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, proposalId, accountConfirmed, zeroCreditConfirmed } = raw as z.output<
            typeof NativeConfirmSchema
          >;
          const project = requireActiveDesktop(projectId, ctx);
          const proposal = operations.describe(projectId, proposalId);
          const guard = routeGuard(
            projectId,
            ctx,
            true,
            false,
            accountConfirmed === true &&
              zeroCreditConfirmed === true &&
              proposal.requiresZeroCreditConfirmation === true,
          );
          const source =
            proposal.checkpointId &&
            operations.store
              .list(projectId, proposal.taskId)
              .find((run) => run.checkpointId === proposal.checkpointId);
          const pending = source ? automation.pending(projectId, source.id) : null;
          const consume =
            pending &&
            JSON.stringify(pending.input.target) === JSON.stringify(proposal.target) &&
            pending.input.mode === (proposal.resume === 'native' ? 'native' : 'transfer')
              ? () => automation.consume(pending.input, project, guard, pending.digest)
              : undefined;
          return operations.confirm(projectId, proposalId, guard, {
            accountConfirmed,
            zeroCreditConfirmed,
            consumeFuture: consume,
          });
        }),
    });
    const OperationListSchema = DispatchProjectSchema.extend({
      taskId: z.string().min(1).max(80).optional(),
    });
    registry.register('operations.list', {
      paramsSchema: OperationListSchema,
      handler: (raw) => {
        const { projectId, taskId } = raw as z.output<typeof OperationListSchema>;
        operations.store.expireQueue();
        return operations.store
          .list(requireProject(projectId).id, taskId)
          .map(summarizeOperationalRun);
      },
    });
    registry.register('operations.get', {
      paramsSchema: OperationalRunSchema,
      handler: (raw) =>
        operationCall(() => {
          const { projectId, runId } = raw as z.output<typeof OperationalRunSchema>;
          return operations.get(projectId, runId);
        }),
    });
    registry.register('operations.stop', {
      paramsSchema: OperationalRunSchema,
      handler: (raw, ctx) =>
        operationCall(() => {
          const { projectId, runId } = raw as z.output<typeof OperationalRunSchema>;
          active(projectId, ctx);
          return operations.stop(projectId, runId);
        }),
    });
  }

  const runs = deps.runs;
  if (runs) {
    const failRun = (err: unknown): never => {
      if (err instanceof FixtureRunError || err instanceof OperationError) {
        throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
      }
      throw err;
    };
    const requireRuntimeProject = (projectId: string, ctx: RpcCallContext) => {
      if (ctx.supervised && deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) !== projectId) {
        throw new RpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'The project is no longer active', {
          code: 'E_DESKTOP_NOT_AUTHORIZED',
        });
      }
    };
    registry.register('dispatch.runFixture', {
      paramsSchema: FixtureStartSchema,
      handler: async (raw, ctx) => {
        const request = raw as z.output<typeof FixtureStartSchema>;
        const project = requireProject(request.projectId);
        const checkActive = () => requireRuntimeProject(project.id, ctx);
        checkActive();
        try {
          deps.storage?.pressure.assertWritable();
          return await runs.start(project, request, checkActive, () => {
            const context = dispatchContext(project.id);
            const task = deps.repos.tasks.getById(request.taskId);
            const routeRequest = {
              taskClass: task?.class ?? 'N1',
              role: 'implementation',
              access: 'read_only',
              scope: 'localized',
            } as const;
            const preview = decideRoute(context, routeRequest);
            const policyVersion =
              deps.repos.routingPolicies.getLatest(project.id)?.policyVersion ?? 0;
            const options = [preview.target, ...preview.alternatives];
            const matching = options.find((option) => option?.target.provider === request.provider);
            if (request.provider && !request.target && !matching) {
              return {
                route: {
                  accepted: false,
                  target: null,
                  reason: 'no_route',
                  alternatives: options.filter((item) => item !== null),
                },
                policyVersion,
              };
            }
            return {
              route:
                request.target || matching
                  ? decideRoute(context, {
                      ...routeRequest,
                      target: request.target ?? matching?.target,
                    })
                  : preview,
              policyVersion,
            };
          });
        } catch (err) {
          failRun(err);
        }
      },
    });
    registry.register('runs.list', {
      paramsSchema: FixtureListSchema,
      handler: (raw) => {
        const { projectId, limit, taskId } = raw as z.output<typeof FixtureListSchema>;
        return deps.repos.fixtureRuns
          .list(requireProject(projectId).id, limit, taskId)
          .map(runSummary);
      },
    });
    registry.register('runs.get', {
      paramsSchema: FixtureRunSchema,
      handler: (raw) => {
        const { projectId, runId } = raw as z.output<typeof FixtureRunSchema>;
        try {
          return runSummary(runs.get(projectId, runId));
        } catch (err) {
          failRun(err);
        }
      },
    });
    registry.register('runs.events', {
      paramsSchema: FixtureEventsSchema,
      handler: (raw) => {
        const { projectId, runId, limit, after } = raw as z.output<typeof FixtureEventsSchema>;
        try {
          if (runId.startsWith('op_') && deps.operations) deps.operations.get(projectId, runId);
          else runs.get(projectId, runId);
          const page = deps.repos.events.pageRun(projectId, runId, limit, after);
          if (!page)
            throw new FixtureRunError(
              'RUN_CURSOR_INVALID',
              'The cursor does not belong to this run.',
            );
          return page;
        } catch (err) {
          failRun(err);
        }
      },
    });
    registry.register('runs.stop', {
      paramsSchema: FixtureStopSchema,
      handler: (raw, ctx) => {
        const { projectId, runId, action } = raw as z.output<typeof FixtureStopSchema>;
        requireRuntimeProject(projectId, ctx);
        try {
          return runs.stop(projectId, runId, action);
        } catch (err) {
          failRun(err);
        }
      },
    });
  }

  registry.register('dispatch.options', {
    paramsSchema: DispatchProjectSchema,
    handler: (params) =>
      listDispatchOptions(
        dispatchContext((params as z.infer<typeof DispatchProjectSchema>).projectId),
      ),
  });

  registry.register('dispatch.preview', {
    paramsSchema: DispatchPreviewSchema,
    handler: (params) => {
      const request = params as z.infer<typeof DispatchPreviewSchema>;
      return decideRoute(dispatchContext(request.projectId), request);
    },
  });

  registry.register('routing.get', {
    paramsSchema: RoutingGetParamsSchema,
    handler: async (rawParams) => {
      const { projectId } = rawParams as z.infer<typeof RoutingGetParamsSchema>;
      try {
        return await routingService.get(projectId);
      } catch (err) {
        rethrowRoutingRpcError(err);
      }
    },
  });

  const RoutingStudioApplyParams = DispatchProjectSchema.extend({
    baseVersion: z.number().int().nonnegative(),
    policy: RoutingPolicyV2Schema,
  });
  const RoutingVersionParams = DispatchProjectSchema.extend({
    policyVersion: z.number().int().positive(),
  });
  registry.register('routing.studio.get', {
    paramsSchema: DispatchProjectSchema,
    handler: async (params) => {
      try {
        return await routingService.getStudio(
          (params as z.infer<typeof DispatchProjectSchema>).projectId,
        );
      } catch (err) {
        rethrowRoutingRpcError(err);
      }
    },
  });
  registry.register('routing.studio.apply', {
    paramsSchema: RoutingStudioApplyParams,
    handler: async (params) => {
      const { projectId, baseVersion, policy } = params as z.infer<typeof RoutingStudioApplyParams>;
      try {
        return await routingService.applyStudio(projectId, policy, baseVersion);
      } catch (err) {
        rethrowRoutingRpcError(err);
      }
    },
  });
  registry.register('routing.history', {
    paramsSchema: DispatchProjectSchema,
    handler: (params) => {
      const { projectId } = params as z.infer<typeof DispatchProjectSchema>;
      requireProject(projectId);
      return routingService.history(projectId);
    },
  });
  registry.register('routing.simulate', {
    paramsSchema: RoutingSimulationSchema,
    handler: (params) => {
      const request = params as z.infer<typeof RoutingSimulationSchema>;
      const current = dispatchContext(request.projectId);
      return decideRoute(
        {
          ...current,
          policy: request.policy,
          project: {
            ...current.project,
            allowedProviders: PROVIDER_IDS.filter(
              (provider) => (request.policy.allowed[provider]?.length ?? 0) > 0,
            ),
          },
        },
        request,
      );
    },
  });
  registry.register('routing.version', {
    paramsSchema: RoutingVersionParams,
    handler: (params) => {
      const { projectId, policyVersion } = params as z.infer<typeof RoutingVersionParams>;
      requireProject(projectId);
      return routingService.version(projectId, policyVersion);
    },
  });

  registry.register('routing.apply', {
    paramsSchema: RoutingApplyParamsSchema,
    handler: async (rawParams) => {
      const { projectId, policy } = rawParams as z.infer<typeof RoutingApplyParamsSchema>;
      try {
        return await routingService.apply(projectId, policy);
      } catch (err) {
        rethrowRoutingRpcError(err);
      }
    },
  });

  registry.register('chat.ask', {
    paramsSchema: ChatAskParamsSchema,
    handler: async (rawParams, context) => {
      const { projectId, text, locale, previous } = rawParams as z.infer<
        typeof ChatAskParamsSchema
      >;
      const project = requireProject(projectId);
      try {
        return await answerChatLayer0({
          projectId: project.id,
          text,
          previous,
          direct: deps.direct,
          operations: deps.operations,
          repos: deps.repos,
          locale,
          allowFileContext:
            context.supervised === true &&
            context.role === 'desktop' &&
            deps.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) === project.id,
          auditStorage: deps.storage
            ? () => deps.storage?.audit() as ReturnType<StorageService['audit']>
            : undefined,
        });
      } catch (err) {
        if (err instanceof ChatLayer0Error || err instanceof ProjectConfigError) {
          throw new RpcError(RPC_DOMAIN_ERROR_CODE, err.message, { code: err.code });
        }
        if (err instanceof GitError) {
          rethrowGitRpcError(err);
        }
        throw err;
      }
    },
  });

  return registry;
}
