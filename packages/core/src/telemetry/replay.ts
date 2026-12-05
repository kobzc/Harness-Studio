import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type ProviderId,
  ProviderIdSchema,
  type RuntimeId,
  RuntimeIdSchema,
  type TokenUsage,
  TokenUsageSchema,
} from '@hs/protocol';
import { type RecordedEntry, readRecording } from '../raw/ndjson-recorder.js';
import { type ArithmeticRule, resolveArithmeticRule } from './arithmetic-rules.js';
import { AntigravityTokenNormalizer } from './normalize/antigravity.js';
import { ClaudeTokenNormalizer } from './normalize/claude.js';
import { CodexTokenNormalizer } from './normalize/codex.js';
import type { NormalizedTokenDelta } from './shared.js';

export interface FixtureMeta {
  provider: ProviderId;
  cliVersion: string;
  runtimeId: RuntimeId;
  scenario: string;
  recordedAt: string;
  argv: string[];
  notes: string;
}

export interface FixtureExpectedTurn extends TokenUsage {
  turnId: string;
  model?: string;
  isSubagent?: boolean;
}

export interface FixtureExpected {
  turns?: FixtureExpectedTurn[];
  totals: TokenUsage;
  oracle: string;
  quota?: Record<string, unknown>;
}

export interface ReplayStreamOptions {
  provider: ProviderId;
  cliVersion: string;
  runtimeId?: RuntimeId;
  entries: readonly RecordedEntry[];
}

export interface ReplayResult {
  provider: ProviderId;
  cliVersion: string;
  runtimeId?: RuntimeId;
  rule: ArithmeticRule;
  deltas: NormalizedTokenDelta[];
  totals: TokenUsage;
}

export interface FixtureReplayResult extends ReplayResult {
  fixtureDir: string;
  meta: FixtureMeta;
  expected: FixtureExpected;
}

function primaryEventTypeFor(provider: ProviderId, runtimeId?: RuntimeId): string {
  if (provider === 'codex') {
    return 'thread/tokenUsage/updated';
  }
  if (provider === 'antigravity') {
    return runtimeId === 'agy-acp' ? 'acp/prompt_result' : 'result';
  }
  return 'result';
}

function tryParseJsonLine(line: string): unknown {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return null;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

/** Sums normalized `TokenUsage` deltas while keeping `reasoning` `null` if no entry has reasoning. */
export function sumTokenUsages(usages: readonly TokenUsage[]): TokenUsage {
  let input = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let output = 0;
  let reasoning: number | null = null;

  for (const usage of usages) {
    input += usage.input;
    cacheRead += usage.cacheRead;
    cacheWrite += usage.cacheWrite;
    output += usage.output;
    if (usage.reasoning !== null) {
      reasoning = (reasoning ?? 0) + usage.reasoning;
    }
  }

  return { input, cacheRead, cacheWrite, output, reasoning };
}

/** Replays recorded D.6 stream entries through the provider token normalizer. */
export function replayStreamEntries(options: ReplayStreamOptions): ReplayResult {
  const provider = ProviderIdSchema.parse(options.provider);
  const eventType = primaryEventTypeFor(provider, options.runtimeId);
  const rule = resolveArithmeticRule(provider, options.cliVersion, eventType);

  const normalizer =
    provider === 'codex'
      ? new CodexTokenNormalizer({ cliVersion: options.cliVersion })
      : provider === 'antigravity'
        ? new AntigravityTokenNormalizer({ cliVersion: options.cliVersion })
        : new ClaudeTokenNormalizer({ cliVersion: options.cliVersion });

  for (const entry of options.entries) {
    if (entry.dir !== 'in') {
      continue;
    }
    const parsed = tryParseJsonLine(entry.line);
    if (parsed !== null) {
      normalizer.push(parsed);
    }
  }

  const deltas = normalizer.getDeltas();
  return {
    provider,
    cliVersion: options.cliVersion,
    ...(options.runtimeId !== undefined ? { runtimeId: options.runtimeId } : {}),
    rule,
    deltas,
    totals: sumTokenUsages(deltas),
  };
}

/** Replays a D.6 fixture directory (`meta.json`, `expected.json`, `stream.ndjson`). */
export async function replayFixture(fixtureDir: string): Promise<FixtureReplayResult> {
  const [metaRaw, expectedRaw, entries] = await Promise.all([
    readFile(join(fixtureDir, 'meta.json'), 'utf8'),
    readFile(join(fixtureDir, 'expected.json'), 'utf8'),
    readRecording(join(fixtureDir, 'stream.ndjson')),
  ]);

  const metaJson = JSON.parse(metaRaw) as FixtureMeta;
  const meta: FixtureMeta = {
    ...metaJson,
    provider: ProviderIdSchema.parse(metaJson.provider),
    runtimeId: RuntimeIdSchema.parse(metaJson.runtimeId),
  };

  const expected = JSON.parse(expectedRaw) as FixtureExpected;
  TokenUsageSchema.parse(expected.totals);
  if (expected.turns !== undefined) {
    for (const turn of expected.turns) {
      TokenUsageSchema.parse(turn);
    }
  }

  const replayed = replayStreamEntries({
    provider: meta.provider,
    cliVersion: meta.cliVersion,
    runtimeId: meta.runtimeId,
    entries,
  });

  return {
    ...replayed,
    fixtureDir,
    meta,
    expected,
  };
}

/** Recursively discovers D.6 fixture directories under `fixturesRoot`. */
export async function discoverFixtures(fixturesRoot: string): Promise<string[]> {
  const discovered: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    const fileNames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    if (
      fileNames.has('stream.ndjson') &&
      fileNames.has('meta.json') &&
      fileNames.has('expected.json')
    ) {
      discovered.push(dir);
      return;
    }

    const subdirs = entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    for (const name of subdirs) {
      await walk(join(dir, name));
    }
  }

  await walk(fixturesRoot);
  return discovered.sort();
}
