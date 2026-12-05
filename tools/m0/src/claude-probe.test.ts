import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readRecording } from '@hs/core';
import { afterEach, describe, expect, test } from 'vitest';
import {
  assertModelAllowed,
  assertQuotaGuard,
  assertSandboxSettingsPath,
  assertUsageCreditsAttestation,
  buildClaudeChildEnv,
  buildReadOnlyArgs,
  CLAUDE_SCENARIO_CATALOG,
  CLAUDE_STEP2_FLAGS,
  type ClaudeScenarioId,
  collectStatuslineInbox,
  DEFAULT_CLAUDE_MODEL,
  extractClaudeAuthError,
  extractClaudeModelError,
  extractClaudeRateLimitSnapshot,
  FableModelForbiddenError,
  normalizeClaudeUsage,
  parseClaudeHelpFlags,
  parseClaudeProbeArgs,
  parseClaudeStreamJsonLines,
  QuotaConfirmationError,
  resolveClaudeScenarioSelection,
  runClaudeProbes,
  UsageCreditsAttestationError,
  writeSandboxStatuslineSettings,
} from './claude-probe.js';
import { SANDBOX_DIR } from './common.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'hs-m0-claude-probe-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  const probeScript = resolve(import.meta.dirname, 'claude-probe.ts');
  const registerScript = resolve(import.meta.dirname, 'ts-register.mjs');
  try {
    const stdout = execFileSync(
      process.execPath,
      ['--import', pathToFileURL(registerScript).href, probeScript, ...args],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    const procErr = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: procErr.status ?? 1,
      stdout: procErr.stdout ?? '',
      stderr: procErr.stderr ?? '',
    };
  }
}

describe('m0/claude-probe (offline guards, CLI, flag matrix & parsers)', () => {
  test('catalog covers C-P0..C-P8 and C-N1..C-N2 with safe consumesQuota classification', () => {
    const expectedIds: ClaudeScenarioId[] = [
      'C-P0',
      'C-P1',
      'C-P2',
      'C-P3',
      'C-P4',
      'C-P5',
      'C-P6',
      'C-P7',
      'C-P8',
      'C-N1',
      'C-N2',
    ];
    expect(CLAUDE_SCENARIO_CATALOG.map((s) => s.id)).toEqual(expectedIds);

    const nonTurn = CLAUDE_SCENARIO_CATALOG.filter((s) => !s.consumesQuota).map((s) => s.id);
    expect(nonTurn).toEqual(['C-P0', 'C-N1']);

    const quotaScenarios = CLAUDE_SCENARIO_CATALOG.filter((s) => s.consumesQuota).map((s) => s.id);
    expect(quotaScenarios).toEqual([
      'C-P1',
      'C-P2',
      'C-P3',
      'C-P4',
      'C-P5',
      'C-P6',
      'C-P7',
      'C-P8',
      'C-N2',
    ]);
  });

  test('parseClaudeProbeArgs validates flags, defaults to haiku, and rejects invalid arguments', () => {
    const parsed = parseClaudeProbeArgs(['--scenario', 'c-p1', '--date', '2026-12-03']);
    expect(parsed.scenario).toBe('C-P1');
    expect(parsed.model).toBe(DEFAULT_CLAUDE_MODEL);
    expect(parsed.model).toBe('haiku');
    expect(parsed.sandbox).toBe(SANDBOX_DIR);
    expect(parsed.confirmUsageCreditsOff).toBe(false);
    expect(parsed.confirmQuota).toBe(false);
    expect(parsed.collectInbox).toBe(false);

    const full = parseClaudeProbeArgs([
      '--scenario',
      'c-p7',
      '--confirm-usage-credits-off',
      '--confirm-quota',
      '--collect-inbox',
      '--effort',
      'low',
      '--timeout-ms',
      '30000',
    ]);
    expect(full.scenario).toBe('C-P7');
    expect(full.confirmUsageCreditsOff).toBe(true);
    expect(full.confirmQuota).toBe(true);
    expect(full.collectInbox).toBe(true);
    expect(full.effort).toBe('low');
    expect(full.timeoutMs).toBe(30_000);

    const helpParsed = parseClaudeProbeArgs(['--help']);
    expect(helpParsed.help).toBe(true);

    expect(() => parseClaudeProbeArgs([])).toThrow();
    expect(() => parseClaudeProbeArgs(['--scenario', 'INVALID'])).toThrow();
    expect(() => parseClaudeProbeArgs(['--scenario', 'C-P0', '--date', '2026-02-30'])).toThrow();
    expect(() => parseClaudeProbeArgs(['--scenario', 'C-P0', '--timeout-ms', '0'])).toThrow();
    expect(() => parseClaudeProbeArgs(['--unknown-flag'])).toThrow();
  });

  test('strict Fable model guard refuses any fable model across parser, args builder, runner, and CLI', async () => {
    for (const model of ['fable', 'claude-fable-5-2', 'CLAUDE-FABLE-PRO']) {
      expect(() => assertModelAllowed(model)).toThrow(FableModelForbiddenError);
      expect(() => parseClaudeProbeArgs(['--scenario', 'C-P1', '--model', model])).toThrow(
        FableModelForbiddenError,
      );
      expect(() =>
        buildReadOnlyArgs({
          prompt: 'hello',
          model,
          restrictedFlag: 'supported',
        }),
      ).toThrow(FableModelForbiddenError);
    }

    expect(() => assertModelAllowed('haiku')).not.toThrow();
    expect(() => assertModelAllowed('hs-nonexistent-model-xyz-999')).not.toThrow();

    await expect(
      runClaudeProbes({
        scenario: 'C-P1',
        confirmUsageCreditsOff: true,
        confirmQuota: true,
        date: '2026-12-03',
        sandbox: SANDBOX_DIR,
        model: 'claude-fable-5-2',
        timeoutMs: 60_000,
        collectInbox: false,
        help: false,
      }),
    ).rejects.toBeInstanceOf(FableModelForbiddenError);

    const cliRes = runCli(['--scenario', 'C-P1', '--model', 'fable']);
    expect(cliRes.status).not.toBe(0);
    expect(cliRes.stderr.toLowerCase()).toContain('fable');
  });

  test('enforces UsageCreditsAttestationError and QuotaConfirmationError for turn/quota scenarios', async () => {
    expect(() => assertUsageCreditsAttestation(false)).toThrow(UsageCreditsAttestationError);
    expect(() => assertUsageCreditsAttestation(true)).not.toThrow();

    const readonlySelection = resolveClaudeScenarioSelection('readonly-only');
    expect(readonlySelection.map((s) => s.id)).toEqual(['C-P0', 'C-N1']);
    expect(() => assertQuotaGuard(readonlySelection, false)).not.toThrow();

    for (const id of ['C-P0', 'C-N1'] as const) {
      expect(() => assertQuotaGuard(resolveClaudeScenarioSelection(id), false)).not.toThrow();
    }

    for (const id of [
      'C-P1',
      'C-P2',
      'C-P3',
      'C-P4',
      'C-P5',
      'C-P6',
      'C-P7',
      'C-P8',
      'C-N2',
      'all',
    ] as const) {
      const selected = resolveClaudeScenarioSelection(id);
      expect(() => assertQuotaGuard(selected, false)).toThrow(QuotaConfirmationError);
      expect(() => assertQuotaGuard(selected, true)).not.toThrow();
    }

    await expect(
      runClaudeProbes(
        parseClaudeProbeArgs(['--scenario', 'C-P1', '--confirm-quota', '--date', '2026-12-03']),
      ),
    ).rejects.toBeInstanceOf(UsageCreditsAttestationError);

    await expect(
      runClaudeProbes(
        parseClaudeProbeArgs([
          '--scenario',
          'C-P6',
          '--confirm-usage-credits-off',
          '--date',
          '2026-12-03',
        ]),
      ),
    ).rejects.toBeInstanceOf(QuotaConfirmationError);

    await expect(
      runClaudeProbes(
        parseClaudeProbeArgs([
          '--scenario',
          'C-P7',
          '--confirm-usage-credits-off',
          '--date',
          '2026-12-03',
        ]),
      ),
    ).rejects.toBeInstanceOf(QuotaConfirmationError);

    const cliMissingCredits = runCli(['--scenario', 'C-P1', '--confirm-quota']);
    expect(cliMissingCredits.status).not.toBe(0);
    expect(cliMissingCredits.stderr).toContain('--confirm-usage-credits-off');

    const cliMissingQuota = runCli(['--scenario', 'C-P1', '--confirm-usage-credits-off']);
    expect(cliMissingQuota.status).not.toBe(0);
    expect(cliMissingQuota.stderr).toContain('--confirm-quota');
  });

  test('parseClaudeHelpFlags detects all 14 Step 2 flags and restrictedFlag supported vs unsupported', () => {
    const fullHelp = `
Usage: claude [options] [command] [prompt]

Options:
  --append-system-prompt <prompt>   Append a system prompt
  --disallowedTools <tools...>      Comma or space-separated list of denied tools
  --effort <level>                  Effort level for the current session
  --input-format <format>           Input format (only works with --print): "text" or "stream-json"
  --mcp-config <configs...>         Load MCP servers from JSON files or strings
  --model <model>                   Model for the current session
  --output-format <format>          Output format (only works with --print): "text", "json", "stream-json"
  --permission-mode <mode>          Permission mode to use for the session
  --permission-prompts <mode>       Permission prompt handler (host or none; replaces --permission-prompt-tool)
  --restricted                      Restrict tools to workspace and disable external access
  --resume [value]                  Resume a conversation by session ID
  --settings <file-or-json>         Path to a settings JSON file or JSON string
  --strict-mcp-config               Only use MCP servers from --mcp-config
  --tools <tools...>                Specify the list of available tools
  --verbose                         Override verbose mode setting from config
`;

    const supportedMatrix = parseClaudeHelpFlags(fullHelp);
    expect(supportedMatrix.restrictedFlag).toBe('supported');
    expect(supportedMatrix.missingFlags).toEqual([]);
    expect(supportedMatrix.presentFlags).toEqual([...CLAUDE_STEP2_FLAGS]);
    expect(supportedMatrix.strictMcpConfigSupported).toBe(true);
    expect(supportedMatrix.permissionPromptsSupported).toBe(true);

    const legacyHelp = `
Usage: claude [options]
  --append-system-prompt <prompt>
  --disallowedTools <tools...>
  --input-format <format>
  --mcp-config <configs...>
  --model <model>
  --output-format <format>
  --permission-mode <mode>
  --permission-prompts <mode>
  --resume [value]
  --settings <file-or-json>
  --verbose
`;

    const unsupportedMatrix = parseClaudeHelpFlags(legacyHelp);
    expect(unsupportedMatrix.restrictedFlag).toBe('unsupported');
    expect(unsupportedMatrix.missingFlags).toEqual([
      '--restricted',
      '--tools',
      '--effort',
      '--permission-prompt-tool',
    ]);
    expect(unsupportedMatrix.flags['--restricted']).toBe(false);
    expect(unsupportedMatrix.flags['--tools']).toBe(false);
    expect(unsupportedMatrix.flags['--permission-prompt-tool']).toBe(false);
    expect(unsupportedMatrix.permissionPromptsSupported).toBe(true);
  });

  test('buildReadOnlyArgs emits armored --restricted args when supported and falls back cleanly when unsupported', () => {
    const restrictedArgs = buildReadOnlyArgs({
      prompt: 'Liste os arquivos .ts; nao altere nada',
      model: 'haiku',
      restrictedFlag: 'supported',
    });
    expect(restrictedArgs).toEqual([
      '-p',
      'Liste os arquivos .ts; nao altere nada',
      '--output-format',
      'stream-json',
      '--verbose',
      '--restricted',
      '--permission-mode',
      'plan',
      '--tools',
      'Read,Grep,Glob',
      '--model',
      'haiku',
    ]);

    const fallbackArgs = buildReadOnlyArgs({
      prompt: 'Liste os arquivos .ts',
      model: 'haiku',
      restrictedFlag: 'unsupported',
      settingsPath: 'C:\\hs-poc\\sandbox\\.claude\\settings.json',
      resumeSessionId: 'sess-123',
    });
    expect(fallbackArgs).not.toContain('--restricted');
    expect(fallbackArgs).toContain('--permission-mode');
    expect(fallbackArgs).toContain('plan');
    expect(fallbackArgs).toContain('--tools');
    expect(fallbackArgs).toContain('Read,Grep,Glob');
    expect(fallbackArgs).toContain('--settings');
    expect(fallbackArgs).toContain('C:\\hs-poc\\sandbox\\.claude\\settings.json');
    expect(fallbackArgs).toContain('--resume');
    expect(fallbackArgs).toContain('sess-123');

    const disallowedFallback = buildReadOnlyArgs({
      inputFormat: 'stream-json',
      model: 'haiku',
      restrictedFlag: 'unsupported',
      toolsSupported: false,
    });
    expect(disallowedFallback).toContain('--input-format');
    expect(disallowedFallback).toContain('--disallowedTools');
    expect(disallowedFallback).toContain('Edit,Write,Bash,NotebookEdit,WebFetch');
  });

  test('buildClaudeChildEnv strips ANTHROPIC_API_KEY, auth token, base URL, Bedrock, and Vertex flags', () => {
    const env = buildClaudeChildEnv({
      base: {
        PATH: process.env.PATH,
        ANTHROPIC_API_KEY: 'sk-ant-should-not-leak',
        ANTHROPIC_AUTH_TOKEN: 'oauth-token-should-not-leak',
        ANTHROPIC_BASE_URL: 'https://proxy.invalid',
        CLAUDE_CODE_USE_BEDROCK: '1',
        CLAUDE_CODE_USE_VERTEX: '1',
      } as NodeJS.ProcessEnv,
      includeUserPath: false,
    });

    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBeUndefined();
    expect(env.CLAUDE_CODE_USE_VERTEX).toBeUndefined();
  });

  test('parses Claude stream-json events, usage excluding cache, modelUsage subagents, rate_limit_event, and errors', () => {
    const lines = [
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        session_id: 'sess-cp1',
        model: 'claude-haiku-4-5-20251001',
        permissionMode: 'plan',
        tools: ['Read', 'Grep', 'Glob'],
      }),
      JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed',
          rateLimitType: 'five_hour',
          resetsAt: 1796400000,
          utilization: 0.14,
          isUsingOverage: false,
        },
      }),
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: 'sess-cp1',
        num_turns: 1,
        total_cost_usd: 0.0042,
        usage: {
          input_tokens: 120,
          cache_creation_input_tokens: 2500,
          cache_read_input_tokens: 18000,
          output_tokens: 85,
        },
        modelUsage: {
          'claude-haiku-4-5-20251001': {
            inputTokens: 100,
            cacheCreationInputTokens: 2500,
            cacheReadInputTokens: 18000,
            outputTokens: 65,
            costUSD: 0.0032,
          },
          'claude-haiku-subagent': {
            inputTokens: 20,
            cacheCreationInputTokens: 0,
            cacheReadInputTokens: 0,
            outputTokens: 20,
            costUSD: 0.001,
          },
        },
      }),
    ];

    const parsed = parseClaudeStreamJsonLines(lines);
    expect(parsed.malformedLines).toEqual([]);
    expect(parsed.sessionIds).toEqual(['sess-cp1']);
    expect(parsed.systemInitEvents).toHaveLength(1);
    expect(parsed.systemInitEvents[0]?.permissionMode).toBe('plan');
    expect(parsed.systemInitEvents[0]?.tools).toEqual(['Read', 'Grep', 'Glob']);
    expect(parsed.results).toHaveLength(1);
    expect(parsed.results[0]?.totalCostUsd).toBe(0.0042);

    const usage = normalizeClaudeUsage(parsed.results[0]?.raw.usage);
    expect(usage).toEqual({
      inputTokens: 120,
      cacheReadInputTokens: 18000,
      cacheCreationInputTokens: 2500,
      outputTokens: 85,
      totalInputTokens: 20620,
    });

    expect(parsed.results[0]?.modelUsageBreakdown).toEqual([
      {
        model: 'claude-haiku-4-5-20251001',
        isSubagent: false,
        usage: {
          inputTokens: 100,
          cacheReadInputTokens: 18000,
          cacheCreationInputTokens: 2500,
          outputTokens: 65,
          totalInputTokens: 20600,
        },
        costUsd: 0.0032,
      },
      {
        model: 'claude-haiku-subagent',
        isSubagent: true,
        usage: {
          inputTokens: 20,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          outputTokens: 20,
          totalInputTokens: 20,
        },
        costUsd: 0.001,
      },
    ]);

    const rlSummary = extractClaudeRateLimitSnapshot(parsed.rateLimitEvents);
    expect(rlSummary.count).toBe(1);
    expect(rlSummary.fiveHour).toMatchObject({
      resetsAt: 1796400000,
      utilization: 0.14,
    });
    expect(rlSummary.overageEnabled).toBe(false);

    expect(extractClaudeAuthError('', 'Not logged in · Please run claude auth login', [])).toBe(
      true,
    );
    expect(
      extractClaudeModelError('', 'Error: model hs-nonexistent-model-xyz-999 not found (404)', []),
    ).toBe(true);
  });

  test('C-P7 writes statusLine ONLY to sandbox .claude/settings.json and reads inbox NDJSON safely', () => {
    const sandboxDir = createTempDir('hs-sandbox-cp7-');
    const settingsPath = writeSandboxStatuslineSettings(sandboxDir);
    expect(settingsPath).toBe(join(sandboxDir, '.claude', 'settings.json'));
    expect(existsSync(settingsPath)).toBe(true);

    const written = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
      statusLine: { type: string; command: string };
    };
    expect(written.statusLine.type).toBe('command');
    expect(written.statusLine.command).toContain('statusline-collector.mjs');

    const homeSettings = join(homedir(), '.claude', 'settings.json');
    expect(() => assertSandboxSettingsPath(homeSettings, sandboxDir)).toThrow();
    expect(() =>
      assertSandboxSettingsPath(join(sandboxDir, '..', 'escape.json'), sandboxDir),
    ).toThrow();

    const inboxDir = createTempDir('hs-inbox-cp7-');
    writeFileSync(
      join(inboxDir, 'statusline-9999.ndjson'),
      `${JSON.stringify({
        t: '2026-12-03T20:00:00.000Z',
        payload: {
          rate_limits: {
            five_hour: { used_percentage: 22, resets_at: 1796400000 },
            seven_day: { used_percentage: 11, resets_at: 1796900000 },
          },
          prompt_cache: { cache_read_input_tokens: 4500 },
        },
      })}\n`,
      'utf8',
    );

    const collected = collectStatuslineInbox(inboxDir);
    expect(collected.fileCount).toBe(1);
    expect(collected.entryCount).toBe(1);
    expect(collected.hasFiveHour).toBe(true);
    expect(collected.hasSevenDay).toBe(true);
    expect(collected.hasPromptCache).toBe(true);
  });

  test('executes C-P0 and C-N1 offline against synthetic claude shim and records redacted NDJSON', async () => {
    const dir = createTempDir('hs-claude-mock-');
    const outDir = createTempDir('hs-claude-evidence-');
    const sandboxDir = createTempDir('hs-claude-sandbox-');
    const mockScript = join(dir, 'fake-claude.mjs');

    writeFileSync(
      mockScript,
      `
const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write('2.1.334 (Claude Code)\\n');
  process.exit(0);
}
if (args.includes('--help')) {
  process.stdout.write([
    '--restricted',
    '--output-format',
    '--input-format',
    '--verbose',
    '--permission-mode',
    '--tools',
    '--disallowedTools',
    '--model',
    '--effort',
    '--resume',
    '--permission-prompts <host|none> (replaces --permission-prompt-tool)',
    '--mcp-config',
    '--settings',
    '--append-system-prompt',
    '--strict-mcp-config',
  ].join('\\n') + '\\n');
  process.exit(0);
}
if (process.env.CLAUDE_CONFIG_DIR) {
  process.stderr.write('Not logged in for user@example.com with sk-ant-secret12345. Run claude auth login.\\n');
  process.exit(1);
}
process.exit(0);
`,
      'utf8',
    );

    const outcomes = await runClaudeProbes(
      parseClaudeProbeArgs([
        '--scenario',
        'readonly-only',
        '--date',
        '2026-12-03',
        '--sandbox',
        sandboxDir,
      ]),
      {
        evidenceDirOverride: outDir,
        claudeCommandOverride: {
          file: process.execPath,
          prefixArgs: [mockScript],
          via: 'exe',
        },
      },
    );

    expect(outcomes).toHaveLength(2);
    const [cp0Outcome, cn1Outcome] = outcomes;
    if (!cp0Outcome || !cn1Outcome) {
      throw new Error('Expected 2 outcomes from readonly-only run');
    }
    expect(cp0Outcome.scenario).toBe('C-P0');
    expect(cp0Outcome.status).toBe('passed');
    expect(cp0Outcome.details).toMatchObject({
      version: '2.1.334 (Claude Code)',
      restrictedFlag: 'supported',
    });

    expect(cn1Outcome.scenario).toBe('C-N1');
    expect(cn1Outcome.status).toBe('blocked:auth');

    const cp0Entries = await readRecording(cp0Outcome.ndjsonFile);
    expect(cp0Entries.some((entry) => entry.line.includes('--restricted'))).toBe(true);

    const cn1Entries = await readRecording(cn1Outcome.ndjsonFile);
    const cn1Serialized = cn1Entries.map((entry) => entry.line).join('\n');
    expect(cn1Serialized).not.toContain('user@example.com');
    expect(cn1Serialized).not.toContain('sk-ant-secret12345');
    expect(cn1Serialized).toContain('[REDACTED]');
  });

  test('executes C-P7 --collect-inbox and C-P8 permission-mcp-stub offline end-to-end', async () => {
    const dir = createTempDir('hs-claude-cp7-cp8-');
    const outDir = createTempDir('hs-claude-cp7-cp8-evidence-');
    const sandboxDir = createTempDir('hs-claude-cp7-cp8-sandbox-');
    const inboxDir = createTempDir('hs-claude-cp7-inbox-');

    writeFileSync(join(sandboxDir, 'README.md'), '# Sandbox\n', 'utf8');
    writeFileSync(
      join(inboxDir, 'statusline-4242.ndjson'),
      `${JSON.stringify({
        t: '2026-12-03T20:10:00.000Z',
        payload: {
          rate_limits: {
            five_hour: { used_percentage: 8 },
            seven_day: { used_percentage: 3 },
          },
          prompt_cache: { cache_read_input_tokens: 1024 },
        },
      })}\n`,
      'utf8',
    );

    const cp7Outcomes = await runClaudeProbes(
      parseClaudeProbeArgs([
        '--scenario',
        'C-P7',
        '--confirm-usage-credits-off',
        '--confirm-quota',
        '--collect-inbox',
        '--inbox-dir',
        inboxDir,
        '--date',
        '2026-12-03',
        '--sandbox',
        sandboxDir,
      ]),
      { evidenceDirOverride: outDir },
    );
    expect(cp7Outcomes).toHaveLength(1);
    expect(cp7Outcomes[0]?.status).toBe('passed');
    expect(existsSync(join(sandboxDir, '.claude', 'settings.json'))).toBe(true);

    const fakeClaudeCp8 = join(dir, 'fake-claude-cp8.mjs');
    writeFileSync(
      fakeClaudeCp8,
      `
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const mcpIdx = args.indexOf('--mcp-config');
const mcpCfgPath = mcpIdx >= 0 ? args[mcpIdx + 1] : '';
const cfg = JSON.parse(readFileSync(mcpCfgPath, 'utf8'));
const hs = cfg.mcpServers.hs;
const requests = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'permission_prompt',
      arguments: { tool_name: 'Edit', input: { file_path: 'README.md' }, tool_use_id: 'toolu_1' },
    },
  },
];
const mcpRes = spawnSync(hs.command, hs.args, {
  env: { ...process.env, ...hs.env },
  input: requests.map((r) => JSON.stringify(r)).join('\\n') + '\\n',
  encoding: 'utf8',
});
const lines = mcpRes.stdout.trim().split(/\\r?\\n/);
const denyPayload = JSON.parse(JSON.parse(lines[2]).result.content[0].text);
process.stdout.write(JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: denyPayload.behavior === 'deny' ? 'Edit denied cleanly' : 'Unexpected allow',
  usage: { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 5 },
}) + '\\n');
`,
      'utf8',
    );

    const cp8Outcomes = await runClaudeProbes(
      parseClaudeProbeArgs([
        '--scenario',
        'C-P8',
        '--confirm-usage-credits-off',
        '--confirm-quota',
        '--date',
        '2026-12-03',
        '--sandbox',
        sandboxDir,
      ]),
      {
        evidenceDirOverride: outDir,
        claudeCommandOverride: {
          file: process.execPath,
          prefixArgs: [fakeClaudeCp8],
          via: 'exe',
        },
      },
    );
    expect(cp8Outcomes).toHaveLength(1);
    expect(cp8Outcomes[0]?.status).toBe('passed');
    expect(cp8Outcomes[0]?.details).toMatchObject({
      sandboxClean: true,
      permissionPromptCallCount: 1,
    });
    expect(readFileSync(join(sandboxDir, 'README.md'), 'utf8')).toBe('# Sandbox\n');
  });

  test('CLI --help exits 0 without invoking claude and lists all C-P0..C-N2 scenarios', () => {
    const res = runCli(['--help']);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('--confirm-usage-credits-off');
    expect(res.stdout).toContain('--confirm-quota');
    for (const id of ['C-P0', 'C-P1', 'C-P5', 'C-P6', 'C-P7', 'C-P8', 'C-N1', 'C-N2']) {
      expect(res.stdout).toContain(id);
    }
  });
});
