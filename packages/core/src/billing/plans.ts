import type { PlanId, ProviderId } from '@hs/protocol';

export const QUOTA_WINDOW_NAMES = ['5h', '7d'] as const;
export type QuotaWindowName = (typeof QUOTA_WINDOW_NAMES)[number];

export interface PlanCoverageEntry {
  readonly plan: PlanId;
  readonly provider: ProviderId | null;
  readonly includedModels: readonly string[];
  readonly excludedModels: readonly string[];
  readonly notApplicableWindows: readonly QuotaWindowName[];
}

const CODEX_ALL_MODELS = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra'] as const;

const ANTIGRAVITY_FREE_MODELS = ['gemini-4-hydrogen'] as const;

const ANTIGRAVITY_PAID_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'Orchestrator',
] as const;

const CLAUDE_PRO_MODELS = [
  'claude-haiku-5-5',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
  'opusplan',
] as const;

const CLAUDE_MAX_MODELS = [...CLAUDE_PRO_MODELS, 'claude-fable-5-2'] as const;

/**
 * Codex models observed in M0.3 (`codex-cli 0.173.0`, P2/P12) returning
 * `defaultServiceTier: "priority"` in `model/list`.
 */
export const CODEX_DEFAULT_PRIORITY_MODELS = ['gpt-6.1-terra', 'gpt-6.2-astra'] as const;

/**
 * Authoritative plan coverage and applicable quota windows per `PlanId`.
 *
 * `notApplicableWindows` encodes plans without a 5-hour quota window (spec §0 & §5):
 * - `codex:pro` → `['5h']`
 * - `antigravity:free`, `antigravity:plus` → `['5h']`
 * - `claude:ultra` → `['5h']`
 * - `codex:team` → `[]` (M0.3 P8 empirically confirmed both 5h and 7d windows)
 */
export const PLAN_COVERAGE: Readonly<Record<PlanId, PlanCoverageEntry>> = {
  'codex:plus': {
    plan: 'codex:plus',
    provider: 'codex',
    includedModels: CODEX_ALL_MODELS,
    excludedModels: [],
    notApplicableWindows: [],
  },
  'codex:pro': {
    plan: 'codex:pro',
    provider: 'codex',
    includedModels: CODEX_ALL_MODELS,
    excludedModels: [],
    notApplicableWindows: ['5h'],
  },
  'codex:team': {
    plan: 'codex:team',
    provider: 'codex',
    includedModels: CODEX_ALL_MODELS,
    excludedModels: [],
    notApplicableWindows: [],
  },
  'antigravity:free': {
    plan: 'antigravity:free',
    provider: 'antigravity',
    includedModels: ANTIGRAVITY_FREE_MODELS,
    excludedModels: ['gemini-4-neon', 'gemini-4-carbon', 'Orchestrator'],
    notApplicableWindows: ['5h'],
  },
  'antigravity:plus': {
    plan: 'antigravity:plus',
    provider: 'antigravity',
    includedModels: ANTIGRAVITY_PAID_MODELS,
    excludedModels: [],
    notApplicableWindows: ['5h'],
  },
  'antigravity:pro': {
    plan: 'antigravity:pro',
    provider: 'antigravity',
    includedModels: ANTIGRAVITY_PAID_MODELS,
    excludedModels: [],
    notApplicableWindows: [],
  },
  'antigravity:ultra': {
    plan: 'antigravity:ultra',
    provider: 'antigravity',
    includedModels: ANTIGRAVITY_PAID_MODELS,
    excludedModels: [],
    notApplicableWindows: [],
  },
  'claude:pro': {
    plan: 'claude:pro',
    provider: 'claude',
    includedModels: CLAUDE_PRO_MODELS,
    excludedModels: ['claude-fable-5-2'],
    notApplicableWindows: [],
  },
  'claude:max': {
    plan: 'claude:max',
    provider: 'claude',
    includedModels: CLAUDE_MAX_MODELS,
    excludedModels: [],
    notApplicableWindows: [],
  },
  'claude:ultra': {
    plan: 'claude:ultra',
    provider: 'claude',
    includedModels: CLAUDE_MAX_MODELS,
    excludedModels: [],
    notApplicableWindows: ['5h'],
  },
  unknown: {
    plan: 'unknown',
    provider: null,
    includedModels: [],
    excludedModels: [],
    notApplicableWindows: [],
  },
};

const CLAUDE_ALIASES: Readonly<Record<string, string>> = {
  haiku: 'claude-haiku-5-5',
  'haiku-5-5': 'claude-haiku-5-5',
  'claude-haiku-5-5': 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  'sonnet-5-5': 'claude-sonnet-5-5',
  'claude-sonnet-5-5': 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  default: 'claude-opus-5-5',
  'opus-5-5': 'claude-opus-5-5',
  'claude-opus-5-5': 'claude-opus-5-5',
  opusplan: 'opusplan',
  fable: 'claude-fable-5-2',
  'fable-5-2': 'claude-fable-5-2',
  'claude-fable-5-2': 'claude-fable-5-2',
};

const ANTIGRAVITY_ALIASES: Readonly<Record<string, string>> = {
  hydrogen: 'gemini-4-hydrogen',
  'gemini-4-hydrogen': 'gemini-4-hydrogen',
  neon: 'gemini-4-neon',
  'gemini-4-neon': 'gemini-4-neon',
  carbon: 'gemini-4-carbon',
  'gemini-4-carbon': 'gemini-4-carbon',
  orchestrator: 'Orchestrator',
};

const CODEX_ALIASES: Readonly<Record<string, string>> = {
  luna: 'gpt-6-luna',
  'gpt-6-luna': 'gpt-6-luna',
  terra: 'gpt-6.1-terra',
  'gpt-6.1-terra': 'gpt-6.1-terra',
  sol: 'gpt-6.2-sol',
  'gpt-6.2-sol': 'gpt-6.2-sol',
  astra: 'gpt-6.2-astra',
  'gpt-6.2-astra': 'gpt-6.2-astra',
};

/**
 * Resolves known provider aliases to canonical model IDs while preserving
 * unknown model identifiers (lowercased and trimmed) for fail-closed checks.
 */
export function normalizeModelId(provider: ProviderId, rawModel: string): string {
  const trimmed = rawModel.trim();
  const lowered = trimmed.toLowerCase();
  if (lowered.length === 0) {
    return '';
  }

  if (provider === 'claude') {
    return CLAUDE_ALIASES[lowered] ?? lowered;
  }
  if (provider === 'antigravity') {
    return ANTIGRAVITY_ALIASES[lowered] ?? trimmed;
  }
  return CODEX_ALIASES[lowered] ?? lowered;
}

/**
 * Returns true if the given model identifier refers to any Claude Fable variant
 * (`fable`, `fable-*`, `claude-fable`, or `claude-fable-*`).
 */
export function isFableModel(model: string): boolean {
  const lowered = model.trim().toLowerCase();
  return (
    lowered === 'fable' ||
    lowered.startsWith('fable-') ||
    lowered === 'claude-fable' ||
    lowered.startsWith('claude-fable-')
  );
}

/** Returns true when `window` applies to `plan` (not listed in `notApplicableWindows`). */
export function isWindowApplicable(plan: PlanId, window: QuotaWindowName): boolean {
  return !PLAN_COVERAGE[plan].notApplicableWindows.includes(window);
}

/** Returns true when the given Codex model defaults to `serviceTier: "priority"` in M0.3. */
export function isCodexDefaultPriorityModel(provider: ProviderId, model: string): boolean {
  if (provider !== 'codex') {
    return false;
  }
  const normalized = normalizeModelId('codex', model);
  return (CODEX_DEFAULT_PRIORITY_MODELS as readonly string[]).includes(normalized);
}
