import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type RecordedEntry, readRecording } from '@hs/core';
import {
  type ProviderId,
  ProviderIdSchema,
  type RuntimeId,
  RuntimeIdSchema,
  type TokenUsage,
  TokenUsageSchema,
} from '@hs/protocol';
import { Anonymizer, type AnonymizerOptions } from './anonymize.js';
import { isEntrypoint } from './common.js';

export interface D6Meta {
  provider: ProviderId;
  cliVersion: string;
  runtimeId: RuntimeId;
  scenario: string;
  recordedAt: string;
  argv: string[];
  notes: string;
}

export interface D6ExpectedTurn extends TokenUsage {
  turnId: string;
  model?: string;
  isSubagent?: boolean;
}

export interface D6Expected {
  turns?: D6ExpectedTurn[];
  totals: TokenUsage;
  oracle: string;
  quota?: Record<string, unknown>;
}

export type ExpectedResolver =
  | D6Expected
  | ((anonymizer: Anonymizer, entries: readonly RecordedEntry[]) => D6Expected);

export interface PromoteFixtureOptions {
  sourcePath: string;
  provider: ProviderId;
  cliVersion: string;
  runtimeId: RuntimeId;
  scenario: string;
  recordedAt?: string;
  argv: readonly string[];
  notes: string;
  expected: ExpectedResolver;
  fixturesRoot?: string;
  anonymizerOptions?: AnonymizerOptions;
}

export interface PromoteFixtureResult {
  fixtureDir: string;
  lineCount: number;
  meta: D6Meta;
  expected: D6Expected;
  anonymizer: Anonymizer;
}

export interface PromoteFixtureCliArgs {
  sourcePath: string;
  provider: ProviderId;
  cliVersion: string;
  runtimeId: RuntimeId;
  scenario: string;
  recordedAt?: string;
  argv: string[];
  notes: string;
  expectedPath: string;
  fixturesRoot: string;
  help: boolean;
}

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const DEFAULT_FIXTURES_ROOT = resolve(fileURLToPath(new URL('../../../fixtures', import.meta.url)));

function assertSafeSegment(label: string, value: string): string {
  if (!SAFE_SEGMENT_RE.test(value) || value === '.' || value === '..') {
    throw new Error(`Invalid ${label} "${value}": expected [A-Za-z0-9._-]+`);
  }
  return value;
}

function isValidJsonObjectOrArray(raw: string): boolean {
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return false;
  }
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

function validateExpected(expected: D6Expected): D6Expected {
  TokenUsageSchema.parse(expected.totals);
  if (typeof expected.oracle !== 'string' || expected.oracle.trim().length === 0) {
    throw new Error('D.6 expected.json requires a non-empty oracle field');
  }
  if (expected.turns !== undefined) {
    for (const [idx, turn] of expected.turns.entries()) {
      if (typeof turn.turnId !== 'string' || turn.turnId.trim().length === 0) {
        throw new Error(`D.6 expected.json turn[${idx}] requires a non-empty turnId`);
      }
      TokenUsageSchema.parse(turn);
    }
  }
  return expected;
}

/**
 * Promotes a raw M0 NDJSON capture into an anonymized D.6 fixture directory:
 * `<fixturesRoot>/<provider>/<cliVersion>/<scenario>/{stream.ndjson, meta.json, expected.json}`.
 */
export async function promoteFixture(
  options: PromoteFixtureOptions,
): Promise<PromoteFixtureResult> {
  const provider = ProviderIdSchema.parse(options.provider);
  const runtimeId = RuntimeIdSchema.parse(options.runtimeId);
  const cliVersion = assertSafeSegment('cliVersion', options.cliVersion);
  const scenario = assertSafeSegment('scenario', options.scenario);
  const fixturesRoot = options.fixturesRoot ?? DEFAULT_FIXTURES_ROOT;

  const rawEntries = await readRecording(options.sourcePath);
  if (rawEntries.length === 0) {
    throw new Error(`Source recording is empty: ${options.sourcePath}`);
  }

  let recordedAt = options.recordedAt;
  if (!recordedAt) {
    const st = await stat(options.sourcePath);
    recordedAt = st.mtime.toISOString();
  }
  if (Number.isNaN(Date.parse(recordedAt))) {
    throw new Error(`Invalid recordedAt timestamp: "${recordedAt}"`);
  }

  const anonymizer = new Anonymizer(options.anonymizerOptions);
  const anonymizedEntries: RecordedEntry[] = [];
  const serializedLines: string[] = [];

  for (let idx = 0; idx < rawEntries.length; idx += 1) {
    const entry = rawEntries[idx];
    if (!entry) {
      continue;
    }
    const wasInnerJson = isValidJsonObjectOrArray(entry.line);
    const anonymizedLine = anonymizer.anonymize(entry.line);

    if (wasInnerJson) {
      try {
        JSON.parse(anonymizedLine);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Anonymization broke inner JSON at ${options.sourcePath} line ${idx + 1}: ${msg}`,
        );
      }
    }

    const normalizedEntry: RecordedEntry = {
      t: entry.t,
      dir: entry.dir,
      line: anonymizedLine,
    };
    const serialized = JSON.stringify(normalizedEntry);
    JSON.parse(serialized);

    anonymizedEntries.push(normalizedEntry);
    serializedLines.push(serialized);
  }

  const meta: D6Meta = {
    provider,
    cliVersion,
    runtimeId,
    scenario,
    recordedAt,
    argv: anonymizer.anonymizeList(options.argv),
    notes: anonymizer.anonymize(options.notes),
  };

  const resolvedExpected =
    typeof options.expected === 'function'
      ? options.expected(anonymizer, anonymizedEntries)
      : options.expected;
  const expected = validateExpected(resolvedExpected);

  const fixtureDir = join(fixturesRoot, provider, cliVersion, scenario);
  await mkdir(fixtureDir, { recursive: true });

  await writeFile(join(fixtureDir, 'stream.ndjson'), `${serializedLines.join('\n')}\n`, 'utf8');
  await writeFile(join(fixtureDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  await writeFile(
    join(fixtureDir, 'expected.json'),
    `${JSON.stringify(expected, null, 2)}\n`,
    'utf8',
  );

  return {
    fixtureDir,
    lineCount: anonymizedEntries.length,
    meta,
    expected,
    anonymizer,
  };
}

/** Parses CLI flags for promoting a single fixture via `promote-fixture.ts`. */
export function parsePromoteFixtureArgs(argv: readonly string[]): PromoteFixtureCliArgs {
  let sourcePath = '';
  let providerRaw = '';
  let cliVersion = '';
  let runtimeRaw = '';
  let scenario = '';
  let recordedAt: string | undefined;
  let argvJson = '[]';
  let notes = '';
  let expectedPath = '';
  let fixturesRoot = DEFAULT_FIXTURES_ROOT;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    const readValue = (flag: string): string => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return value;
    };
    if (token === '--source') {
      sourcePath = readValue('--source');
    } else if (token === '--provider') {
      providerRaw = readValue('--provider');
    } else if (token === '--version') {
      cliVersion = readValue('--version');
    } else if (token === '--runtime') {
      runtimeRaw = readValue('--runtime');
    } else if (token === '--scenario') {
      scenario = readValue('--scenario');
    } else if (token === '--recorded-at') {
      recordedAt = readValue('--recorded-at');
    } else if (token === '--argv-json') {
      argvJson = readValue('--argv-json');
    } else if (token === '--notes') {
      notes = readValue('--notes');
    } else if (token === '--expected-json') {
      expectedPath = readValue('--expected-json');
    } else if (token === '--out-root') {
      fixturesRoot = resolve(readValue('--out-root'));
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  if (help) {
    return {
      sourcePath,
      provider: 'codex',
      cliVersion,
      runtimeId: 'codex-appserver',
      scenario,
      recordedAt,
      argv: [],
      notes,
      expectedPath,
      fixturesRoot,
      help: true,
    };
  }

  if (!sourcePath || !providerRaw || !cliVersion || !runtimeRaw || !scenario || !expectedPath) {
    throw new Error(
      'Required flags: --source, --provider, --version, --runtime, --scenario, --expected-json',
    );
  }

  const parsedArgv = JSON.parse(argvJson) as unknown;
  if (!Array.isArray(parsedArgv) || !parsedArgv.every((item) => typeof item === 'string')) {
    throw new Error('--argv-json must be a JSON array of strings');
  }

  return {
    sourcePath,
    provider: ProviderIdSchema.parse(providerRaw),
    cliVersion,
    runtimeId: RuntimeIdSchema.parse(runtimeRaw),
    scenario,
    recordedAt,
    argv: parsedArgv,
    notes,
    expectedPath,
    fixturesRoot,
    help: false,
  };
}

function formatHelp(): string {
  return [
    'Usage: node --import ./src/ts-register.mjs ./src/promote-fixture.ts [options]',
    '',
    'Options:',
    '  --source <path>         Raw NDJSON capture file',
    '  --provider <id>         codex | antigravity | claude',
    '  --version <semver>      CLI version (e.g. 0.173.0)',
    '  --runtime <id>          codex-appserver | agy-headless | agy-acp | claude-streamjson',
    '  --scenario <name>       Scenario slug (e.g. single-turn)',
    '  --expected-json <path>  Path to D.6 expected.json payload',
    '  --recorded-at <iso>     Optional ISO-8601 timestamp (defaults to source mtime)',
    '  --argv-json <json>      JSON array of CLI arguments (default: [])',
    '  --notes <text>          Human notes for meta.json',
    '  --out-root <dir>        Fixtures root directory (default: <repo>/fixtures)',
    '  -h, --help              Show this help text',
  ].join('\n');
}

async function main(): Promise<void> {
  const args = parsePromoteFixtureArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${formatHelp()}\n`);
    return;
  }

  const expectedRaw = await readFile(args.expectedPath, 'utf8');
  const expected = JSON.parse(expectedRaw) as D6Expected;

  const res = await promoteFixture({
    sourcePath: args.sourcePath,
    provider: args.provider,
    cliVersion: args.cliVersion,
    runtimeId: args.runtimeId,
    scenario: args.scenario,
    recordedAt: args.recordedAt,
    argv: args.argv,
    notes: args.notes,
    expected,
    fixturesRoot: args.fixturesRoot,
  });

  process.stdout.write(
    `${JSON.stringify({ fixtureDir: res.fixtureDir, lineCount: res.lineCount }, null, 2)}\n`,
  );
}

if (isEntrypoint(import.meta.url)) {
  main().catch((err) => {
    const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
