import type {
  ModelSpeed,
  PlanId,
  ProviderId,
  RouteTarget,
  RoutingPolicy,
  SplitRouteTarget,
} from '@hs/protocol';

export const MAX_ACTIVE_ROUTING_CHARS = 1200;

export interface ModelCatalogEntry {
  readonly id: string;
  readonly label: string;
  readonly efforts: readonly (string | null)[];
  readonly defaultPriority?: boolean;
}

export const PROVIDER_PLAN_OPTIONS: Readonly<Record<ProviderId, readonly PlanId[]>> = {
  codex: ['codex:plus', 'codex:pro', 'codex:team'],
  antigravity: ['antigravity:free', 'antigravity:plus', 'antigravity:pro', 'antigravity:ultra'],
  claude: ['claude:pro', 'claude:max', 'claude:ultra'],
};

const CODEX_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
const AGY_CARBON_EFFORTS = ['low', 'medium', 'high'] as const;

/**
 * T1.2 reference model catalog per provider (including `gpt-6-luna` on Codex).
 */
export const PROVIDER_MODEL_CATALOG: Readonly<Record<ProviderId, readonly ModelCatalogEntry[]>> = {
  codex: [
    { id: 'gpt-6-luna', label: 'gpt-6-luna', efforts: CODEX_EFFORTS },
    { id: 'gpt-6.1-terra', label: 'gpt-6.1-terra', efforts: CODEX_EFFORTS, defaultPriority: true },
    { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol', efforts: CODEX_EFFORTS },
    { id: 'gpt-6.2-astra', label: 'gpt-6.2-astra', efforts: CODEX_EFFORTS, defaultPriority: true },
  ],
  antigravity: [
    { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen', efforts: AGY_EFFORTS },
    { id: 'gemini-4-neon', label: 'gemini-4-neon', efforts: AGY_EFFORTS },
    { id: 'gemini-4-carbon', label: 'gemini-4-carbon', efforts: AGY_CARBON_EFFORTS },
    { id: 'Orchestrator', label: 'Orchestrator', efforts: [null] },
  ],
  claude: [
    { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5', efforts: CLAUDE_EFFORTS },
    { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5', efforts: CLAUDE_EFFORTS },
    { id: 'claude-opus-5-5', label: 'claude-opus-5-5', efforts: CLAUDE_EFFORTS },
    { id: 'opusplan', label: 'opusplan', efforts: [null, 'medium', 'high'] },
    { id: 'claude-fable-5-2', label: 'claude-fable-5-2', efforts: CLAUDE_EFFORTS },
  ],
};

/**
 * Default D.5 routing policy matching `DEFAULT_POLICY_YAML` from `@hs/protocol`.
 */
export const DEFAULT_ROUTING_POLICY: RoutingPolicy = {
  version: 1,
  allowed_providers: ['codex', 'antigravity', 'claude'],
  plans: {
    codex: 'codex:plus',
    antigravity: 'antigravity:pro',
    claude: 'claude:pro',
  },
  preference: ['codex', 'claude', 'antigravity'],
  orchestrator: {
    provider: 'claude',
    model: 'claude-opus-5-5',
    effort: 'medium',
    mode: 'copilot',
  },
  classes: {
    N1: {
      codex: { model: 'gpt-6.1-terra', effort: 'low' },
      antigravity: { model: 'gemini-4-hydrogen', effort: 'low' },
      claude: { model: 'claude-haiku-5-5', effort: 'medium' },
    },
    N2: {
      codex: { model: 'gpt-6.1-terra', effort: 'high' },
      antigravity: { model: 'gemini-4-hydrogen', effort: 'medium' },
      claude: { model: 'claude-sonnet-5-5', effort: 'medium' },
    },
    'N2+': {
      codex: {
        localized: { model: 'gpt-6.1-terra', effort: 'xhigh' },
        cross_module: { model: 'gpt-6.2-sol', effort: 'medium' },
      },
      antigravity: { model: 'gemini-4-hydrogen', effort: 'high' },
      claude: { model: 'claude-sonnet-5-5', effort: 'high' },
    },
    N3: {
      codex: { model: 'gpt-6.2-sol', effort: 'high' },
      antigravity: { model: 'gemini-4-neon', effort: 'medium' },
      claude: { model: 'claude-opus-5-5', effort: 'medium' },
    },
    'N3+': {
      codex: { model: 'gpt-6.2-sol', effort: 'xhigh', requires_justification: true },
      antigravity: { model: 'gemini-4-neon', effort: 'high' },
      claude: { model: 'claude-opus-5-5', effort: 'high' },
    },
    EXC: {
      codex: { model: 'gpt-6.2-astra', effort: 'high' },
      antigravity: { model: 'gemini-4-carbon', effort: 'high' },
      claude: { model: 'claude-opus-5-5', effort: 'xhigh', requires_confirmation: true },
    },
  },
};

const CODEX_INCLUDED = new Set(['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra']);
const CODEX_DEFAULT_PRIORITY = new Set(['gpt-6.1-terra', 'gpt-6.2-astra']);
const AGY_FREE_INCLUDED = new Set(['gemini-4-hydrogen']);
const AGY_PAID_INCLUDED = new Set([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'Orchestrator',
]);
const CLAUDE_PRO_INCLUDED = new Set([
  'claude-haiku-5-5',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
  'opusplan',
]);
const CLAUDE_MAX_INCLUDED = new Set([...CLAUDE_PRO_INCLUDED, 'claude-fable-5-2']);

const ALIAS_MAP: Readonly<Record<ProviderId, Readonly<Record<string, string>>>> = {
  codex: {
    luna: 'gpt-6-luna',
    'gpt-6-luna': 'gpt-6-luna',
    terra: 'gpt-6.1-terra',
    'gpt-6.1-terra': 'gpt-6.1-terra',
    sol: 'gpt-6.2-sol',
    'gpt-6.2-sol': 'gpt-6.2-sol',
    astra: 'gpt-6.2-astra',
    'gpt-6.2-astra': 'gpt-6.2-astra',
  },
  antigravity: {
    hydrogen: 'gemini-4-hydrogen',
    'gemini-4-hydrogen': 'gemini-4-hydrogen',
    neon: 'gemini-4-neon',
    'gemini-4-neon': 'gemini-4-neon',
    carbon: 'gemini-4-carbon',
    'gemini-4-carbon': 'gemini-4-carbon',
    orchestrator: 'Orchestrator',
  },
  claude: {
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
  },
};

function normalizeClientModel(provider: ProviderId, rawModel: string): string {
  const lowered = rawModel.trim().toLowerCase();
  if (lowered.length === 0) {
    return '';
  }
  return ALIAS_MAP[provider][lowered] ?? lowered;
}

function isClientFableModel(model: string): boolean {
  const lowered = model.trim().toLowerCase();
  return (
    lowered === 'fable' ||
    lowered.startsWith('fable-') ||
    lowered === 'claude-fable' ||
    lowered.startsWith('claude-fable-')
  );
}

export interface CellCoverageAssessment {
  readonly valid: boolean;
  readonly errorCode: string | null;
  readonly warningCode: string | null;
}

/**
 * Mirrors `@hs/core` `PLAN_COVERAGE` & billing guard rules for instant client-side feedback.
 */
export function evaluateCellCoverage(
  provider: ProviderId,
  plan: PlanId | undefined,
  model: string,
  speed: ModelSpeed = 'standard',
): CellCoverageAssessment {
  if (!plan || plan === 'unknown' || !plan.startsWith(`${provider}:`)) {
    return { valid: false, errorCode: 'coverage_unknown', warningCode: null };
  }

  const normalized = normalizeClientModel(provider, model);
  if (normalized.length === 0) {
    return { valid: false, errorCode: 'coverage_unknown', warningCode: null };
  }

  if (provider === 'claude' && plan === 'claude:pro' && isClientFableModel(model)) {
    return { valid: false, errorCode: 'fable_on_pro', warningCode: null };
  }

  if (speed !== 'standard') {
    return { valid: false, errorCode: 'speed_requires_confirmation', warningCode: null };
  }

  if (provider === 'codex') {
    if (!CODEX_INCLUDED.has(normalized)) {
      return { valid: false, errorCode: 'coverage_unknown', warningCode: null };
    }
    return {
      valid: true,
      errorCode: null,
      warningCode: CODEX_DEFAULT_PRIORITY.has(normalized) ? 'codex_default_priority_model' : null,
    };
  }

  if (provider === 'antigravity') {
    if (plan === 'antigravity:free') {
      if (AGY_FREE_INCLUDED.has(normalized)) {
        return { valid: true, errorCode: null, warningCode: null };
      }
      if (AGY_PAID_INCLUDED.has(normalized)) {
        return { valid: false, errorCode: 'model_not_in_plan', warningCode: null };
      }
      return { valid: false, errorCode: 'coverage_unknown', warningCode: null };
    }
    if (AGY_PAID_INCLUDED.has(normalized)) {
      return { valid: true, errorCode: null, warningCode: null };
    }
    return { valid: false, errorCode: 'coverage_unknown', warningCode: null };
  }

  // claude
  const allowedSet = plan === 'claude:pro' ? CLAUDE_PRO_INCLUDED : CLAUDE_MAX_INCLUDED;
  if (allowedSet.has(normalized)) {
    return { valid: true, errorCode: null, warningCode: null };
  }
  return { valid: false, errorCode: 'coverage_unknown', warningCode: null };
}

export function isSplitTarget(
  target: RouteTarget | SplitRouteTarget | undefined,
): target is SplitRouteTarget {
  return (
    target !== undefined &&
    typeof target === 'object' &&
    'localized' in target &&
    'cross_module' in target
  );
}

const MATRIX_CLASS_KEYS = ['N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;

const EFFORT_ABBREV: Readonly<Record<string, string>> = {
  none: '0',
  low: 'l',
  medium: 'm',
  high: 'h',
  xhigh: 'xh',
  max: 'mx',
};

function compactModel(model: string): string {
  return model
    .replace(/^claude-/, 'c-')
    .replace(/^gemini-/, 'g-')
    .replace(/^gpt-/, 'g')
    .replace(/-5-5$/, '')
    .replace(/-5-2$/, '');
}

function formatPreviewTarget(target: RouteTarget | undefined, compact: boolean): string {
  if (!target) {
    return '-';
  }
  const effort =
    target.effort === null
      ? ''
      : compact
        ? (EFFORT_ABBREV[target.effort] ?? target.effort)
        : target.effort;
  const speedTag =
    target.speed && target.speed !== 'standard'
      ? `/${compact ? target.speed[0] : target.speed}`
      : '';
  const flags = `${target.requires_justification ? '*' : ''}${target.requires_confirmation ? '!' : ''}`;
  const model = compact ? compactModel(target.model) : target.model;
  return `${model}${effort ? ` ${effort}` : ''}${speedTag}${flags}`;
}

function formatPreviewCell(
  target: RouteTarget | SplitRouteTarget | undefined,
  compact: boolean,
): string {
  if (!target) {
    return '-';
  }
  if (isSplitTarget(target)) {
    return `loc:${formatPreviewTarget(target.localized, compact)} / xm:${formatPreviewTarget(target.cross_module, compact)}`;
  }
  return formatPreviewTarget(target, compact);
}

/**
 * Browser-pure preview renderer matching `@hs/scripts` `renderActiveRoutingMd` (`<= 1200` chars).
 */
export function previewActiveRoutingMd(policy: RoutingPolicy, version: number): string {
  const allowed =
    policy.allowed_providers.length > 0 ? policy.allowed_providers.join(', ') : 'none';
  const pref = policy.preference.length > 0 ? policy.preference.join(' > ') : 'none';
  const planEntries = (['codex', 'antigravity', 'claude'] as const)
    .map((p) => (policy.plans[p] ? `${p}=${policy.plans[p]}` : null))
    .filter((v): v is string => v !== null);
  const orch = policy.orchestrator;
  const orchEffort = orch.effort ? ` (${orch.effort})` : '';

  const standardLines = [
    `# Active Routing Policy (v${version})`,
    '',
    `- **Allowed:** ${allowed} · **Preference:** ${pref}`,
    `- **Plans:** ${planEntries.length > 0 ? planEntries.join(' · ') : 'none'}`,
    `- **Orchestrator:** ${orch.provider} / ${orch.model}${orchEffort} [${orch.mode}]`,
    '',
    '| Class | Codex | Antigravity | Claude |',
    '| --- | --- | --- | --- |',
    '| N0 | scripts (0 LLM) | scripts (0 LLM) | scripts (0 LLM) |',
  ];

  for (const key of MATRIX_CLASS_KEYS) {
    const row = policy.classes[key];
    if (!row) {
      continue;
    }
    standardLines.push(
      `| ${key} | ${formatPreviewCell(row.codex, false)} | ${formatPreviewCell(row.antigravity, false)} | ${formatPreviewCell(row.claude, false)} |`,
    );
  }
  standardLines.push('');
  standardLines.push(
    '_Zero-token routing (`routing.apply`). `*`=justification, `!`=confirmation._',
  );

  const standard = `${standardLines.join('\n')}\n`;
  if (standard.length <= MAX_ACTIVE_ROUTING_CHARS) {
    return standard;
  }

  const compactPlans = (['codex', 'antigravity', 'claude'] as const)
    .map((p) => policy.plans[p] ?? null)
    .filter((v): v is PlanId => v !== null)
    .join(' · ');
  const compactOrchEffort = orch.effort ? ` ${EFFORT_ABBREV[orch.effort] ?? orch.effort}` : '';
  const compactLines = [
    `# Active Routing Policy (v${version})`,
    `Allowed:${policy.allowed_providers.join(',')} | Plans:${compactPlans || 'none'} | Orch:${orch.provider}/${compactModel(orch.model)}${compactOrchEffort}[${orch.mode}]`,
    '|Cls|Codex|Agy|Claude|',
    '|---|---|---|---|',
    '|N0|scripts|scripts|scripts|',
  ];

  for (const key of MATRIX_CLASS_KEYS) {
    const row = policy.classes[key];
    if (!row) {
      continue;
    }
    compactLines.push(
      `|${key}|${formatPreviewCell(row.codex, true)}|${formatPreviewCell(row.antigravity, true)}|${formatPreviewCell(row.claude, true)}|`,
    );
  }

  const compact = `${compactLines.join('\n')}\n`;
  if (compact.length <= MAX_ACTIVE_ROUTING_CHARS) {
    return compact;
  }
  return `${compact.slice(0, MAX_ACTIVE_ROUTING_CHARS - 2)}…\n`;
}

export function countInvalidCells(policy: RoutingPolicy): number {
  let count = 0;
  const orchCheck = evaluateCellCoverage(
    policy.orchestrator.provider,
    policy.plans[policy.orchestrator.provider],
    policy.orchestrator.model,
  );
  if (!orchCheck.valid) {
    count += 1;
  }

  for (const key of MATRIX_CLASS_KEYS) {
    const row = policy.classes[key];
    if (!row) {
      continue;
    }
    for (const provider of ['codex', 'antigravity', 'claude'] as const) {
      const entry = row[provider];
      if (!entry) {
        continue;
      }
      if (isSplitTarget(entry)) {
        if (
          !evaluateCellCoverage(
            provider,
            policy.plans[provider],
            entry.localized.model,
            entry.localized.speed,
          ).valid
        ) {
          count += 1;
        }
        if (
          !evaluateCellCoverage(
            provider,
            policy.plans[provider],
            entry.cross_module.model,
            entry.cross_module.speed,
          ).valid
        ) {
          count += 1;
        }
      } else if (
        !evaluateCellCoverage(provider, policy.plans[provider], entry.model, entry.speed).valid
      ) {
        count += 1;
      }
    }
  }

  return count;
}
