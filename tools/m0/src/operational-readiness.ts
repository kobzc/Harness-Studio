import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexAdapter } from '../../../packages/core/src/adapters/operational/codex.js';
import {
  readCommand,
  resolveProviderCommand,
  version,
} from '../../../packages/core/src/adapters/operational/process.js';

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
    version: '1.5.23',
    operations: ['-p /credits --output-format json'],
  },
} as const;

type Provider = keyof typeof checks;
type Cli = Awaited<ReturnType<typeof resolveProviderCommand>>;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid record');
  return value as Record<string, unknown>;
}

async function codexAccount(cwd: string) {
  const transport = await codexAdapter.open(cwd);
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
    const plans = ['pro', 'max', 'team', 'enterprise'];
    const method =
      methods.find((entry) => entry === a.authMethod && entry === b.authMethod) ?? null;
    const plan =
      plans.find((entry) => entry === a.subscriptionType && entry === b.subscriptionType) ?? null;
    const stableFields = ['accountId', 'orgId', 'accountUuid', 'orgUuid', 'organizationId'].filter(
      (key) => typeof a[key] === 'string' && a[key].length > 0 && a[key] === b[key],
    );
    const loggedIn = a.loggedIn === true && b.loggedIn === true;
    return {
      loggedIn,
      method,
      plan,
      stableFields,
      passed: loggedIn && method === 'claude.ai' && plan !== null && stableFields.length > 0,
    };
  }
  const response = await readCommand(cli, cwd, ['-p', '/credits', '--output-format', 'json']);
  if (response.code !== 0) throw new Error('Credits observation unavailable');
  const result = record(JSON.parse(response.stdout));
  const command = record(result.command);
  const { remaining_credits } = record(command.data);
  if (
    result.num_turns !== 0 ||
    command.name !== 'credits' ||
    typeof remaining_credits !== 'number' ||
    !Number.isFinite(remaining_credits) ||
    remaining_credits < 0
  )
    throw new Error('Unexpected credit observation');
  return { num_turns: 0, command: { name: 'credits', data: { remaining_credits } }, passed: true };
}

const args = process.argv.slice(2);
if (args.length === 0 || (args.length === 1 && args[0] === '--plan')) {
  console.log(JSON.stringify(checks, null, 2));
} else {
  const provider = args[1];
  if (
    args.length !== 2 ||
    args[0] !== '--capture' ||
    (provider !== 'codex' && provider !== 'claude' && provider !== 'antigravity')
  ) {
    console.error('Use --plan or --capture codex|claude|antigravity.');
    process.exitCode = 2;
  } else {
    const check = checks[provider];
    const cwd = await mkdtemp(join(tmpdir(), 'hs-readiness-'));
    try {
      const cli = await resolveProviderCommand(check.binary);
      const release = await version(cli, cwd);
      if (release !== check.version) {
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
        const evidence = await capture(provider, cli, cwd);
        console.log(
          JSON.stringify(
            {
              check: check.id,
              provider,
              version: release,
              capturedAt: new Date().toISOString(),
              evidence,
            },
            null,
            2,
          ),
        );
        if (!evidence.passed) process.exitCode = 2;
      }
    } catch {
      console.log(JSON.stringify({ check: check.id, provider, result: 'capture_unavailable' }));
      process.exitCode = 2;
    } finally {
      await rmdir(cwd).catch(() => undefined);
    }
  }
}
