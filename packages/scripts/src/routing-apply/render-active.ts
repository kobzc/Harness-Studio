import type {
  ProviderId,
  RouteTarget,
  RoutingPolicy,
  RoutingPolicyV2,
  SplitRouteTarget,
} from '@hs/protocol';
import yaml from 'yaml';

export const MAX_ACTIVE_ROUTING_CHARS = 1200;

const MATRIX_CLASS_KEYS = ['N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC'] as const;

const EFFORT_ABBREV: Readonly<Record<string, string>> = {
  none: '0',
  low: 'l',
  medium: 'm',
  high: 'h',
  xhigh: 'xh',
  max: 'mx',
};

export function isSplitRouteTarget(
  target: RouteTarget | SplitRouteTarget | undefined,
): target is SplitRouteTarget {
  return (
    target !== undefined &&
    typeof target === 'object' &&
    'localized' in target &&
    'cross_module' in target
  );
}

function formatSingleTarget(target: RouteTarget | undefined, compact: boolean): string {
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
  const model = compact ? compactModelName(target.model) : target.model;
  return `${model}${effort ? ` ${effort}` : ''}${speedTag}${flags}`;
}

function compactModelName(model: string): string {
  return model
    .replace(/^claude-/, 'c-')
    .replace(/^gemini-/, 'g-')
    .replace(/^gpt-/, 'g')
    .replace(/-5-5$/, '')
    .replace(/-5-2$/, '');
}

function formatCell(target: RouteTarget | SplitRouteTarget | undefined, compact: boolean): string {
  if (!target) {
    return '-';
  }
  if (isSplitRouteTarget(target)) {
    return `loc:${formatSingleTarget(target.localized, compact)} / xm:${formatSingleTarget(target.cross_module, compact)}`;
  }
  return formatSingleTarget(target, compact);
}

function formatPlans(policy: RoutingPolicy, compact: boolean): string {
  const providers: readonly ProviderId[] = ['codex', 'antigravity', 'claude'];
  const entries: string[] = [];
  for (const provider of providers) {
    const plan = policy.plans[provider];
    if (plan) {
      entries.push(compact ? plan : `${provider}=${plan}`);
    }
  }
  return entries.length > 0 ? entries.join(' · ') : 'none';
}

function renderStandard(policy: RoutingPolicy, version: number): string {
  const allowed =
    policy.allowed_providers.length > 0 ? policy.allowed_providers.join(', ') : 'none';
  const pref = policy.preference.length > 0 ? policy.preference.join(' > ') : 'none';
  const orch = policy.orchestrator;
  const orchEffort = orch.effort ? ` (${orch.effort})` : '';

  const lines: string[] = [
    `# Active Routing Policy (v${version})`,
    '',
    `- **Allowed:** ${allowed} · **Preference:** ${pref}`,
    `- **Plans:** ${formatPlans(policy, false)}`,
    `- **Orchestrator:** ${orch.provider} / ${orch.model}${orchEffort} [${orch.mode}]`,
    '',
    '| Class | Codex | Antigravity | Claude |',
    '| --- | --- | --- | --- |',
    '| N0 | scripts (0 LLM) | scripts (0 LLM) | scripts (0 LLM) |',
  ];

  for (const classKey of MATRIX_CLASS_KEYS) {
    const row = policy.classes[classKey];
    if (!row) {
      continue;
    }
    lines.push(
      `| ${classKey} | ${formatCell(row.codex, false)} | ${formatCell(row.antigravity, false)} | ${formatCell(row.claude, false)} |`,
    );
  }

  lines.push('');
  lines.push('_Zero-token routing (`routing.apply`). `*`=justification, `!`=confirmation._');
  return `${lines.join('\n')}\n`;
}

function renderCompact(policy: RoutingPolicy, version: number): string {
  const allowed = policy.allowed_providers.join(',');
  const orch = policy.orchestrator;
  const orchEffort = orch.effort ? ` ${EFFORT_ABBREV[orch.effort] ?? orch.effort}` : '';

  const lines: string[] = [
    `# Active Routing Policy (v${version})`,
    `Allowed:${allowed} | Plans:${formatPlans(policy, true)} | Orch:${orch.provider}/${compactModelName(orch.model)}${orchEffort}[${orch.mode}]`,
    '|Cls|Codex|Agy|Claude|',
    '|---|---|---|---|',
    '|N0|scripts|scripts|scripts|',
  ];

  for (const classKey of MATRIX_CLASS_KEYS) {
    const row = policy.classes[classKey];
    if (!row) {
      continue;
    }
    lines.push(
      `|${classKey}|${formatCell(row.codex, true)}|${formatCell(row.antigravity, true)}|${formatCell(row.claude, true)}|`,
    );
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Deterministically renders `.harness-studio/active-routing.md` for a validated `RoutingPolicy`.
 * Hard invariant: output length is ALWAYS `<= 1200` characters and always includes `v${version}`.
 */
export function renderActiveRoutingMd(policy: RoutingPolicy, version: number): string {
  if (!Number.isInteger(version) || version < 0) {
    throw new RangeError(`Routing policy version must be a non-negative integer, got ${version}`);
  }

  const standard = renderStandard(policy, version);
  if (standard.length <= MAX_ACTIVE_ROUTING_CHARS) {
    return standard;
  }

  const compact = renderCompact(policy, version);
  if (compact.length <= MAX_ACTIVE_ROUTING_CHARS) {
    return compact;
  }

  // Final deterministic hard cap preserving the `# Active Routing Policy (v${version})` header.
  const truncatedLines: string[] = [];
  let total = 0;
  for (const line of compact.split('\n')) {
    const nextLen = total + line.length + 1;
    if (nextLen > MAX_ACTIVE_ROUTING_CHARS - 2) {
      if (truncatedLines.length === 0) {
        return `${compact.slice(0, MAX_ACTIVE_ROUTING_CHARS - 2)}…\n`;
      }
      break;
    }
    truncatedLines.push(line);
    total = nextLen;
  }

  const result = `${truncatedLines.join('\n')}\n…\n`;
  return result.length <= MAX_ACTIVE_ROUTING_CHARS
    ? result
    : `${result.slice(0, MAX_ACTIVE_ROUTING_CHARS - 2)}…\n`;
}

/**
 * Serializes a validated `RoutingPolicy` into canonical YAML for `.harness-studio/routing.yaml`.
 */
export function serializeRoutingYaml(policy: RoutingPolicy | RoutingPolicyV2): string {
  const header =
    '# .harness-studio/routing.yaml — managed by routing.apply (0 tokens; policy_version stored in SQLite)\n';
  return `${header}${yaml.stringify(policy, { lineWidth: 120 })}`;
}
