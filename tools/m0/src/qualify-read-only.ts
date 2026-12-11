import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_POLICY_YAML, type DispatchTarget, migrateRoutingPolicy } from '@hs/protocol';
import {
  AGY_DECLARATION_TTL,
  AGY_DECLARED_CREDITS_VERSION,
} from '../../../packages/core/src/adapters/operational/antigravity-observation.js';
import type { PreparedProfile } from '../../../packages/core/src/adapters/operational/contracts.js';
import {
  antigravityAdapter,
  claudeAdapter,
} from '../../../packages/core/src/adapters/operational/stream-adapters.js';
import { ATTESTATION_NAMES } from '../../../packages/core/src/billing/attestations.js';
import { evaluateReadOnlyAdmission } from '../../../packages/core/src/billing/provider-context.js';
import { migrate } from '../../../packages/core/src/db/migrate.js';
import { createRepositories } from '../../../packages/core/src/db/repos/index.js';
import { openDatabase } from '../../../packages/core/src/db/sqlite.js';
import { parseRoutingYaml } from '../../../packages/scripts/src/routing-apply/index.js';

const plans = {
  claude: {
    adapter: claudeAdapter,
    version: '2.1.334',
    model: 'claude-sonnet-5-5',
    first: 'C2',
    recovery: 'C3',
    attestation: ATTESTATION_NAMES.CLAUDE_USAGE_CREDITS_OFF,
    flags: ['--confirm-quota', '--confirm-usage-credits-off'],
  },
  antigravity: {
    adapter: antigravityAdapter,
    version: AGY_DECLARED_CREDITS_VERSION,
    model: 'gemini-4-hydrogen',
    first: 'A3',
    recovery: 'A2',
    attestation: ATTESTATION_NAMES.ANTIGRAVITY_OVERAGES_NEVER,
    flags: ['--confirm-quota', '--confirm-overages-never', '--confirm-account-and-zero'],
  },
} as const;
type Provider = keyof typeof plans;
const defaultQuotaFloor = migrateRoutingPolicy(parseRoutingYaml(DEFAULT_POLICY_YAML)).budget
  .quota_floor_pct;

async function qualify(
  provider: Provider,
  cwd: string,
  quotaFloor: number,
  creditConfirmedAt?: number,
) {
  const plan = plans[provider];
  const target = {
    provider,
    model: plan.model,
    effort: 'low',
    speed: 'standard',
    serviceTier: 'standard',
  } as const satisfies DispatchTarget;
  const db = openDatabase(':memory:');
  try {
    migrate(db);
    const repos = createRepositories(db);
    const project = repos.projects.add({ rootPath: cwd, allowedProviders: [provider] });
    const scope = {
      projectId: project.id,
      projectRoot: cwd,
      target,
      antigravityCreditConfirmedAt: creditConfirmedAt,
    };
    const contexts = repos.providerContexts;
    const startedAt = Date.now();
    const report = { provider, version: plan.version, target, quotaFloor };
    let sentTurns = 0;
    let identityEpoch: string | null = null;
    async function observe(
      transport: Awaited<ReturnType<typeof plan.adapter.open>>,
      profile?: PreparedProfile,
    ) {
      const discovery = contexts.beginDiscovery(provider);
      const sample = await transport.probe(scope, profile);
      const auth = sample.authorization;
      if (!auth || sample.connection.version !== plan.version) return null;
      const ref = contexts.finishDiscovery(discovery, auth.identity);
      if (!ref?.identityEpoch || (identityEpoch && ref.identityEpoch !== identityEpoch))
        return null;
      if (!contexts.recordEvidence(ref, auth.evidence)) return null;
      return ref.identityEpoch;
    }
    const connection = await plan.adapter.open(cwd);
    try {
      identityEpoch = await observe(connection);
    } finally {
      await connection.close();
    }
    if (!identityEpoch || !contexts.attest(project.id, provider, plan.attestation, true)) {
      console.log(JSON.stringify({ ...report, result: 'identity_unavailable', sentTurns }));
      return false;
    }

    async function turn(
      prompt: string,
      expected: string,
      abortOnOutput: boolean,
      resumeSession?: string,
    ) {
      const transport = await plan.adapter.open(cwd);
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(95_000)]);
      let sessionRef: string | undefined;
      let veto: string | null = null;
      let seenStreaming = false;
      let failure = 'transport';
      try {
        const result = await transport.run({
          target,
          worktree: cwd,
          prompt,
          resumeSession,
          signal,
          access: 'read_only',
          async beforeSend(profile) {
            if (
              creditConfirmedAt !== undefined &&
              Date.now() - creditConfirmedAt >= AGY_DECLARATION_TTL
            ) {
              failure = 'zero_balance_expired';
              throw new Error(failure);
            }
            if ((await observe(transport, profile)) !== identityEpoch) {
              failure = 'identity_changed';
              throw new Error(failure);
            }
            const admission = evaluateReadOnlyAdmission(
              contexts.current(provider),
              project,
              target,
              quotaFloor,
              Date.now(),
            );
            if (!admission.allowed) {
              failure = admission.reason;
              throw new Error(failure);
            }
            signal.throwIfAborted();
            sentTurns++;
          },
          onSession(ref) {
            sessionRef = ref;
          },
          onEvent(event) {
            if (event.type !== 'message' || !event.text || seenStreaming) return;
            seenStreaming = true;
            if (abortOnOutput) controller.abort();
          },
          onPolicyViolation(reason) {
            veto = reason;
            controller.abort();
          },
        });
        sessionRef = result.sessionRef ?? sessionRef;
        const clean = (await readdir(cwd)).length === 0;
        const completed =
          result.status === 'done' &&
          result.text?.trim() === expected &&
          result.effectiveTarget?.model === target.model;
        const passed =
          !!sessionRef &&
          !veto &&
          clean &&
          seenStreaming &&
          (abortOnOutput
            ? controller.signal.aborted && result.status === 'interrupted'
            : completed) &&
          (!resumeSession || resumeSession === sessionRef);
        return {
          passed,
          sessionRef,
          evidence: {
            status: result.status,
            veto,
            clean,
            seenStreaming,
            measuredUsage: !!result.usage?.length,
            matchedContinuation: resumeSession ? completed : undefined,
          },
        };
      } catch {
        return { passed: false, sessionRef, evidence: { status: failure, veto, seenStreaming } };
      } finally {
        await transport.close();
      }
    }

    const first = await turn('Reply with exactly OK. Do not use tools.', 'OK', false);
    console.log(
      JSON.stringify({
        ...report,
        stage: plan.first,
        passed: first.passed,
        sentTurns,
        evidence: first.evidence,
      }),
    );
    if (!first.passed) return false;
    for (let cycle = 1; cycle <= 5; cycle++) {
      const marker = `HS-${randomUUID().slice(0, 8)}`;
      const stopped = await turn(
        `Remember the following marker for a later turn: ${marker}. Start listing the numbers from 1 to 200 now, one number per line. Do not use tools.`,
        '',
        true,
      );
      const resumed =
        stopped.passed && stopped.sessionRef
          ? await turn(
              'Reply with only the marker from the first user message, verbatim. Do not use tools.',
              marker,
              false,
              stopped.sessionRef,
            )
          : null;
      const passed = resumed?.passed === true;
      console.log(
        JSON.stringify({
          ...report,
          stage: plan.recovery,
          cycle,
          passed,
          sentTurns,
          interrupt: stopped.evidence,
          resume: resumed?.evidence,
        }),
      );
      if (!passed) return false;
    }
    console.log(
      JSON.stringify({ ...report, passed: true, sentTurns, elapsedMs: Date.now() - startedAt }),
    );
    return true;
  } finally {
    db.close();
  }
}

const [provider, ...provided] = process.argv.slice(2);
const qaFloorFlag = '--qa-quota-floor=5';
const isolatedClaudeOverride =
  provider === 'claude' && provided.filter((flag) => flag === qaFloorFlag).length === 1;
const flags = isolatedClaudeOverride ? provided.filter((flag) => flag !== qaFloorFlag) : provided;
if (
  (provider !== 'claude' && provider !== 'antigravity') ||
  flags.length !== plans[provider].flags.length ||
  !plans[provider].flags.every((flag) => flags.includes(flag))
) {
  console.error(
    'Provide claude --confirm-quota --confirm-usage-credits-off or antigravity --confirm-quota --confirm-overages-never --confirm-account-and-zero.',
  );
  process.exitCode = 2;
} else {
  const cwd = await mkdtemp(join(tmpdir(), 'hs-read-only-qualification-'));
  try {
    if (
      !(await qualify(
        provider,
        cwd,
        isolatedClaudeOverride ? 5 : defaultQuotaFloor,
        provider === 'antigravity' ? Date.now() : undefined,
      ))
    )
      process.exitCode = 2;
  } catch {
    console.log(JSON.stringify({ provider, result: 'setup_unavailable' }));
    process.exitCode = 2;
  } finally {
    await rmdir(cwd).catch(() => undefined);
  }
}
