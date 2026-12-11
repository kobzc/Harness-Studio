import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DispatchTarget, PlanIdSchema } from '@hs/protocol';
import { probeAcp } from '../../../packages/core/src/adapters/operational/acp.js';
import {
  AGY_JSON_CREDITS_VERSION,
  ANTIGRAVITY_CREDITS_ARGS,
  antigravityAcpVersion,
  antigravityCreditBalance,
} from '../../../packages/core/src/adapters/operational/antigravity-observation.js';
import { openCodex } from '../../../packages/core/src/adapters/operational/codex.js';
import type { NativeObservation } from '../../../packages/core/src/adapters/operational/contracts.js';
import {
  readCommand,
  resolveProviderCommand,
  version,
} from '../../../packages/core/src/adapters/operational/process.js';
import {
  antigravityAdapter,
  claudeAdapter,
} from '../../../packages/core/src/adapters/operational/stream-adapters.js';
import { evaluateReadOnlyAdmission } from '../../../packages/core/src/billing/provider-context.js';
import { migrate } from '../../../packages/core/src/db/migrate.js';
import { ProviderContextsRepo } from '../../../packages/core/src/db/repos/provider-contexts.js';
import { openDatabase } from '../../../packages/core/src/db/sqlite.js';
import { ANTIGRAVITY_USAGE_ARGS } from '../../../packages/core/src/telemetry/quota/antigravity.js';

const checks = {
  codex: {
    id: 'X1',
    binary: 'codex',
    version: '0.173.0',
    operations: ['initialize', 'account/read', 'model/list', 'account/rateLimits/read'],
  },
  claude: { id: 'C1', binary: 'claude', version: '2.1.334', operations: ['auth status'] },
  antigravity: {
    id: 'A1',
    binary: 'agy',
    version: AGY_JSON_CREDITS_VERSION,
    operations: [ANTIGRAVITY_CREDITS_ARGS.join(' ')],
  },
} as const;

type Provider = keyof typeof checks;
type Cli = Awaited<ReturnType<typeof resolveProviderCommand>>;
const profiles = {
  codex: {
    provider: 'codex',
    model: 'gpt-6-luna',
    effort: 'low',
    serviceTier: 'standard',
    speed: 'standard',
  },
  claude: {
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'low',
    serviceTier: 'standard',
    speed: 'standard',
  },
  antigravity: {
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    effort: 'low',
    serviceTier: 'standard',
    speed: 'standard',
  },
} as const satisfies Record<Provider, DispatchTarget>;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid record');
  return value as Record<string, unknown>;
}

async function codexAccount(cwd: string) {
  const transport = await openCodex(cwd);
  try {
    const sample = await transport.probe();
    if (sample.connection.version !== checks.codex.version) throw new Error('Version changed');
    return {
      userIdObserved: sample.connection.accountObserved,
      identity: sample.authorization?.identity,
    };
  } finally {
    await transport.close();
  }
}

async function capture(provider: Provider, cli: Cli, cwd: string) {
  if (provider === 'codex') {
    const first = await codexAccount(cwd);
    const second = await codexAccount(cwd);
    const a = first.identity;
    const b = second.identity;
    const pairObserved = a?.identityKind === 'observed_pair' && b?.identityKind === 'observed_pair';
    const stable = pairObserved && a.nativeAccountId === b.nativeAccountId && a.plan === b.plan;
    return {
      userIdObserved: first.userIdObserved && second.userIdObserved,
      pairObserved,
      stable,
      plan: stable ? a.plan : null,
      passed: stable,
    };
  }
  if (provider === 'claude') {
    const read = async () => {
      const result = await readCommand(cli, cwd, ['auth', 'status']);
      if (result.code !== 0) throw new Error('Auth status unavailable');
      return record(JSON.parse(result.stdout));
    };
    const a = await read();
    const b = await read();
    const methods = ['claude.ai', 'oauth', 'api_key', 'console'];
    const method =
      methods.find((entry) => entry === a.authMethod && entry === b.authMethod) ?? null;
    const mapPlan = (value: unknown) =>
      typeof value === 'string'
        ? PlanIdSchema.safeParse(`claude:${value.toLowerCase()}`).data
        : undefined;
    const plan = mapPlan(a.subscriptionType);
    const stablePlan =
      plan && plan === mapPlan(b.subscriptionType) ? plan.slice('claude:'.length) : null;
    const stableFields = ['accountId', 'orgId', 'accountUuid', 'orgUuid', 'organizationId'].filter(
      (key) => typeof a[key] === 'string' && a[key].length > 0 && a[key] === b[key],
    );
    const loggedIn = a.loggedIn === true && b.loggedIn === true;
    return {
      loggedIn,
      method,
      plan: stablePlan,
      stableFields,
      passed:
        loggedIn && method === 'claude.ai' && stablePlan !== null && stableFields.includes('orgId'),
    };
  }
  const response = await readCommand(cli, cwd, [...ANTIGRAVITY_CREDITS_ARGS]);
  if (response.code !== 0) throw new Error('Credits observation unavailable');
  const remaining_credits = antigravityCreditBalance(JSON.parse(response.stdout));
  if (remaining_credits === undefined) throw new Error('Unexpected credit observation');
  return {
    num_turns: 0,
    totalTokens: 0,
    command: { name: 'credits', data: { remaining_credits } },
    passed: true,
  };
}

function quotaSummary(sample: NativeObservation) {
  return sample.connection.quota.map(({ bucket, window, state, remainingFraction, resetsAt }) => ({
    bucket,
    window,
    state,
    remainingFraction,
    resetsAt,
  }));
}

async function inspectCodex(cwd: string, executeX2: boolean) {
  const target = profiles.codex;
  const quotaFloor = 10;
  const project = { id: 'readiness', rootPath: cwd, allowedProviders: ['codex' as const] };
  const transport = await openCodex(cwd);
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    const contexts = new ProviderContextsRepo(db);
    const observe = async () => {
      const observation = contexts.beginDiscovery('codex');
      const sample = await transport.probe({ projectId: project.id, projectRoot: cwd, target });
      const auth = sample.authorization;
      const ref = auth ? contexts.finishDiscovery(observation, auth.identity) : null;
      if (ref && auth) contexts.recordEvidence(ref, auth.evidence);
      const result = evaluateReadOnlyAdmission(
        contexts.current('codex'),
        project,
        target,
        quotaFloor,
        Date.now(),
      );
      return { result, sample };
    };
    const first = await observe();
    const evidence = {
      target,
      quotaFloor,
      quota: quotaSummary(first.sample),
      preflight: first.result.allowed ? 'included' : first.result.reason,
      profile: first.result.allowed ? await transport.inspectReadOnly(target) : null,
    };
    if (!executeX2) return evidence;
    if (!first.result.allowed || evidence.profile?.effort !== target.effort)
      return { ...evidence, passed: false };
    const initial = first.result.binding;
    let veto: 'billing' | 'target' | null = null;
    let sendBoundaryReached = false;
    const response = await transport
      .run({
        target,
        worktree: cwd,
        access: 'read_only',
        prompt: 'Reply with exactly OK. Do not use tools.',
        signal: AbortSignal.timeout(120_000),
        async beforeSend() {
          const current = await observe();
          if (
            !current.result.allowed ||
            current.result.binding.identityEpoch !== initial.identityEpoch
          )
            throw new Error('Codex readiness changed before send.');
          sendBoundaryReached = true;
        },
        onPolicyViolation(kind) {
          veto = kind;
        },
        onEvent() {},
      })
      .catch(() => null);
    if (!response)
      return {
        ...evidence,
        status: sendBoundaryReached ? 'reconciliation_required' : 'preflight_refused',
        passed: false,
      };
    const cleanWorkspace = (await readdir(cwd)).length === 0;
    const exactResponse = response.text?.trim() === 'OK';
    return {
      ...evidence,
      status: response.status,
      failureCode: response.failureCode,
      veto,
      cleanWorkspace,
      exactResponse,
      effectiveTarget: response.effectiveTarget ?? null,
      measuredUsage: !!response.usage?.length,
      passed:
        response.status === 'done' &&
        veto === null &&
        cleanWorkspace &&
        exactResponse &&
        !!response.effectiveTarget &&
        !!response.usage?.length,
    };
  } finally {
    db.close();
    await transport.close();
  }
}

async function prepare(provider: Provider, cli: Cli, cwd: string, cliVersion: string) {
  if (provider === 'codex') return inspectCodex(cwd, false);
  const target = profiles[provider];
  const adapter = provider === 'claude' ? claudeAdapter : antigravityAdapter;
  const transport = await adapter.open(cwd);
  try {
    const sample = await transport.probe();
    const candidate =
      provider === 'antigravity' &&
      sample.connection.models.some(
        ({ id, efforts }) => id === target.model && efforts.includes(target.effort),
      );
    return {
      target,
      subscription: sample.connection.auth === 'subscription',
      quota: quotaSummary(sample),
      ...(provider === 'claude'
        ? {
            plan: sample.authorization?.identity.plan,
            ordinaryUsage: sample.connection.ordinaryUsageAllowed,
            approvedModel: adapter.supportsReadOnlyAdmission(cliVersion, target),
          }
        : {
            observedTier: sample.connection.plan,
            creditProof:
              sample.connection.ordinaryUsageAllowed === true ? 'zero' : 'unavailable_or_positive',
            profile: candidate
              ? {
                  acpVersion: (await probeAcp(cli, cwd, cliVersion, target)).serverVersion,
                  mode: 'plan',
                }
              : null,
          }),
    };
  } finally {
    await transport.close();
  }
}

const args = process.argv.slice(2);
if (args.length === 0 || (args.length === 1 && args[0] === '--plan')) {
  console.log(
    JSON.stringify(
      {
        ...checks,
        prepare: { profiles, antigravityStandalone: ANTIGRAVITY_USAGE_ARGS, sendsTurns: false },
        x2: { provider: 'codex', requires: '--confirm-quota', turns: 1, target: profiles.codex },
      },
      null,
      2,
    ),
  );
} else {
  const provider = args[1];
  const x2 =
    args[0] === '--x2' &&
    provider === 'codex' &&
    args.length === 3 &&
    args[2] === '--confirm-quota';
  if (
    !x2 &&
    (args.length !== 2 ||
      (args[0] !== '--capture' && args[0] !== '--prepare') ||
      (provider !== 'codex' && provider !== 'claude' && provider !== 'antigravity'))
  ) {
    console.error(
      'Use --plan, --capture|--prepare codex|claude|antigravity, or --x2 codex --confirm-quota.',
    );
    process.exitCode = 2;
  } else {
    const check = checks[provider];
    const cwd = await mkdtemp(join(tmpdir(), 'hs-readiness-'));
    try {
      const cli = await resolveProviderCommand(check.binary);
      const release = await version(cli, cwd);
      const profileOnly = args[0] === '--prepare';
      if (
        release !== check.version &&
        !(profileOnly && provider === 'antigravity' && antigravityAcpVersion(release))
      ) {
        console.log(
          JSON.stringify({
            check: check.id,
            provider,
            version: release,
            result: 'unsupported_version',
          }),
        );
        process.exitCode = 2;
      } else {
        const evidence = x2
          ? await inspectCodex(cwd, true)
          : profileOnly
            ? await prepare(provider, cli, cwd, release)
            : await capture(provider, cli, cwd);
        console.log(
          JSON.stringify(
            {
              check: x2 ? 'X2' : profileOnly ? 'profile' : check.id,
              provider,
              version: release,
              capturedAt: new Date().toISOString(),
              evidence,
            },
            null,
            2,
          ),
        );
        if ('passed' in evidence && !evidence.passed) process.exitCode = 2;
      }
    } catch {
      console.log(
        JSON.stringify({ check: x2 ? 'X2' : check.id, provider, result: 'capture_unavailable' }),
      );
      process.exitCode = 2;
    } finally {
      await rmdir(cwd).catch(() => undefined);
    }
  }
}
