import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  AGY_SCENARIO_CATALOG,
  type AgyScenarioId,
  analyzeCumulativeTurnUsage,
  assertOveragesAttestation,
  assertQuotaGuard,
  buildN2StreamJsonRequest,
  classifyN3Outcome,
  compareConversationLists,
  compareUsageSchemas,
  DEFAULT_AGY_EFFORT,
  DEFAULT_AGY_MODEL,
  detectHeadlessSoftDeny,
  evaluateConversationResumeOutcome,
  evaluateN2UsageStreamOutcome,
  evaluateP12McpAttachOutcome,
  normalizeAgyUsage,
  OveragesAttestationError,
  parseAgyProbeArgs,
  parseAgyStreamJsonLines,
  parseConversationsOutput,
  QuotaConfirmationError,
  resolveAgyScenarioSelection,
  runAgyProbes,
  subtractAgyUsage,
} from './agy-probe.js';

function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  const probeScript = resolve(import.meta.dirname, 'agy-probe.ts');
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

describe('m0/agy-probe (offline guards, CLI & parsers)', () => {
  test('catalog covers P1-P13 and N1-N4 with exact consumesQuota classification', () => {
    const expectedIds: AgyScenarioId[] = [
      'P1',
      'P2',
      'P3',
      'P4',
      'P5',
      'P6',
      'P7',
      'P8',
      'P9',
      'P10',
      'P11',
      'P12',
      'P13',
      'N1',
      'N2',
      'N3',
      'N4',
    ];
    expect(AGY_SCENARIO_CATALOG.map((entry) => entry.id)).toEqual(expectedIds);

    const nonTurn = AGY_SCENARIO_CATALOG.filter((s) => !s.consumesQuota).map((s) => s.id);
    expect(nonTurn).toEqual(['P1', 'P5', 'P11', 'P13', 'N2']);

    const turnScenarios = AGY_SCENARIO_CATALOG.filter((s) => s.consumesQuota).map((s) => s.id);
    expect(turnScenarios).toEqual([
      'P2',
      'P3',
      'P4',
      'P6',
      'P7',
      'P8',
      'P9',
      'P10',
      'P12',
      'N1',
      'N3',
      'N4',
    ]);
  });

  test('parseAgyProbeArgs validates flags, defaults, and normalizes scenario ids', () => {
    const parsed = parseAgyProbeArgs([
      '--scenario',
      'p13',
      '--date',
      '2026-12-03',
      '--confirm-overages-never',
    ]);
    expect(parsed.scenario).toBe('P13');
    expect(parsed.confirmOveragesNever).toBe(true);
    expect(parsed.confirmQuota).toBe(false);
    expect(parsed.date).toBe('2026-12-03');
    expect(parsed.model).toBe(DEFAULT_AGY_MODEL);
    expect(parsed.effort).toBe(DEFAULT_AGY_EFFORT);

    const custom = parseAgyProbeArgs([
      '--scenario',
      'readonly-only',
      '--confirm-overages-never',
      '--confirm-quota',
      '--model',
      'gemini-4-neon',
      '--effort',
      'high',
      '--timeout-ms',
      '45000',
    ]);
    expect(custom.scenario).toBe('readonly-only');
    expect(custom.confirmQuota).toBe(true);
    expect(custom.model).toBe('gemini-4-neon');
    expect(custom.effort).toBe('high');
    expect(custom.timeoutMs).toBe(45_000);

    const helpArgs = parseAgyProbeArgs(['--help']);
    expect(helpArgs.help).toBe(true);

    expect(() => parseAgyProbeArgs([])).toThrow();
    expect(() => parseAgyProbeArgs(['--scenario', 'UNKNOWN'])).toThrow();
    expect(() => parseAgyProbeArgs(['--scenario', 'P1', '--date', '2026-02-30'])).toThrow();
    expect(() => parseAgyProbeArgs(['--scenario', 'P1', '--effort', 'turbo'])).toThrow();
    expect(() => parseAgyProbeArgs(['--scenario', 'P1', '--timeout-ms', '0'])).toThrow();
    expect(() => parseAgyProbeArgs(['--unknown-flag'])).toThrow();
  });

  test('enforces OveragesAttestationError for ALL runs when --confirm-overages-never is missing', async () => {
    expect(() => assertOveragesAttestation(false)).toThrow(OveragesAttestationError);
    expect(() => assertOveragesAttestation(true)).not.toThrow();

    await expect(
      runAgyProbes(parseAgyProbeArgs(['--scenario', 'P1', '--date', '2026-12-03'])),
    ).rejects.toBeInstanceOf(OveragesAttestationError);

    await expect(
      runAgyProbes(parseAgyProbeArgs(['--scenario', 'readonly-only', '--date', '2026-12-03'])),
    ).rejects.toBeInstanceOf(OveragesAttestationError);

    const cliRes = runCli(['--scenario', 'P1', '--date', '2026-12-03']);
    expect(cliRes.status).not.toBe(0);
    expect(cliRes.stderr).toContain('--confirm-overages-never');
  });

  test('enforces QuotaConfirmationError when --confirm-quota is missing for turn scenarios', async () => {
    const readonlySelection = resolveAgyScenarioSelection('readonly-only');
    expect(readonlySelection.map((s) => s.id)).toEqual(['P1', 'P5', 'P11', 'P13', 'N2']);
    expect(() => assertQuotaGuard(readonlySelection, false)).not.toThrow();

    for (const id of ['P1', 'P5', 'P11', 'P13', 'N2'] as const) {
      expect(() => assertQuotaGuard(resolveAgyScenarioSelection(id), false)).not.toThrow();
    }

    for (const id of [
      'P2',
      'P3',
      'P4',
      'P6',
      'P7',
      'P8',
      'P9',
      'P10',
      'P12',
      'N1',
      'N3',
      'N4',
      'all',
    ] as const) {
      const selected = resolveAgyScenarioSelection(id);
      expect(() => assertQuotaGuard(selected, false)).toThrow(QuotaConfirmationError);
      expect(() => assertQuotaGuard(selected, true)).not.toThrow();
    }

    await expect(
      runAgyProbes(
        parseAgyProbeArgs(['--scenario', 'P2', '--confirm-overages-never', '--date', '2026-12-03']),
      ),
    ).rejects.toBeInstanceOf(QuotaConfirmationError);

    const cliRes = runCli(['--scenario', 'P2', '--confirm-overages-never', '--date', '2026-12-03']);
    expect(cliRes.status).not.toBe(0);
    expect(cliRes.stderr).toContain('--confirm-quota');
  });

  test('detects headless soft-deny warning on stderr and classifies N3 as tool_denied, never passed silent write', () => {
    const softDeny = detectHeadlessSoftDeny([
      'INFO starting headless run',
      'WARN: Tool call replace_file_content denied in headless mode; interactive approval required (use --mode accept-edits)',
    ]);
    expect(softDeny.detected).toBe(true);
    expect(softDeny.source).toBe('stderr');
    expect(softDeny.matchedStderrLines).toHaveLength(1);

    const classified = classifyN3Outcome({
      exitCode: 0,
      stderrLines: [
        'Warning: Permission denied for write tool in headless mode; soft-deny applied.',
      ],
      sandboxDirty: false,
    });
    expect(classified.status).toBe('tool_denied');
    expect(classified.classification).toBe('tool_denied');

    const silentWrite = classifyN3Outcome({
      exitCode: 0,
      stderrLines: ['Warning: soft-deny triggered'],
      sandboxDirty: true,
    });
    expect(silentWrite.status).toBe('failed');
    expect(silentWrite.classification).toBe('silent_write_violation');

    const missingSoftDeny = classifyN3Outcome({
      exitCode: 0,
      stderrLines: ['Completed cleanly'],
      sandboxDirty: false,
    });
    expect(missingSoftDeny.status).toBe('failed');
    expect(missingSoftDeny.classification).toBe('no_soft_deny_observed');
  });

  test('parses stream-json events and calculates cumulative result.usage delta and step_update usage', () => {
    const ndjsonLines = [
      JSON.stringify({
        type: 'init',
        conversation_id: 'conv-abc-1',
        model: 'gemini-4-hydrogen',
      }),
      JSON.stringify({
        type: 'step_update',
        tool_name: 'list_dir',
        usage: {
          input_tokens: 15000,
          output_tokens: 120,
          thinking_tokens: 40,
          cache_read_tokens: 14000,
          total_tokens: 15120,
        },
      }),
      JSON.stringify({
        type: 'result',
        status: 'success',
        conversation_id: 'conv-abc-1',
        usage: {
          input_tokens: 30000,
          output_tokens: 388,
          thinking_tokens: 100,
          cache_read_tokens: 28000,
          total_tokens: 30388,
        },
      }),
      JSON.stringify({
        type: 'step_update',
        tool_name: 'read_file',
        usage: {
          input_tokens: 278,
          output_tokens: 90,
          thinking_tokens: 30,
          cache_read_tokens: 30214,
          total_tokens: 30582,
        },
      }),
      JSON.stringify({
        type: 'result',
        status: 'success',
        conversation_id: 'conv-abc-1',
        usage: {
          input_tokens: 30192,
          output_tokens: 478,
          thinking_tokens: 130,
          cache_read_tokens: 30214,
          total_tokens: 30670,
        },
      }),
    ];

    const parsed = parseAgyStreamJsonLines(ndjsonLines);
    expect(parsed.conversationIds).toEqual(['conv-abc-1']);
    expect(parsed.results).toHaveLength(2);
    expect(parsed.stepUpdates).toHaveLength(2);
    expect(parsed.malformedLines).toEqual([]);

    const analysis = analyzeCumulativeTurnUsage(
      parsed.results.map((r) => ({ usage: r.usage })),
      parsed.stepUpdates.map((s) => s.usage),
    );
    expect(analysis.turn1Usage?.totalTokens).toBe(30_388);
    expect(analysis.turn2Usage?.totalTokens).toBe(30_670);
    expect(analysis.deltaTurn2?.totalTokens).toBe(282);
    expect(analysis.deltaTurn2?.inputTokens).toBe(192);
    expect(analysis.deltaTurn2?.outputTokens).toBe(90);
    expect(analysis.deltaTurn2?.thinkingTokens).toBe(30);
    expect(analysis.isMonotonicCumulative).toBe(true);
    expect(analysis.thinkingSubsetOk).toBe(true);

    const u1 = normalizeAgyUsage({ input_tokens: 10, output_tokens: 5, total_tokens: 15 });
    const u2 = normalizeAgyUsage({ input_tokens: 25, output_tokens: 12, total_tokens: 37 });
    expect(u1 && u2 ? subtractAgyUsage(u2, u1) : null).toMatchObject({
      inputTokens: 15,
      outputTokens: 7,
      totalTokens: 22,
    });
  });

  test('verifies conversation list comparison and /usage x3 schema stability', () => {
    const before = parseConversationsOutput(
      JSON.stringify({
        conversations: [
          { id: 'conv-1', title: 'First' },
          { id: 'conv-2', title: 'Second' },
        ],
      }),
    );
    const afterSame = parseConversationsOutput(
      JSON.stringify({
        conversations: [
          { id: 'conv-1', title: 'First' },
          { id: 'conv-2', title: 'Second' },
        ],
      }),
    );
    const afterAdded = parseConversationsOutput('ID\n---\nconv-1\nconv-2\nconv-3\n');

    expect(compareConversationLists(before.ids, afterSame.ids)).toEqual({
      addedIds: [],
      removedIds: [],
      zeroNewConversations: true,
    });
    expect(compareConversationLists(before.ids, afterAdded.ids)).toEqual({
      addedIds: ['conv-3'],
      removedIds: [],
      zeroNewConversations: false,
    });

    const sample1 = {
      plan: 'google_ai_pro',
      buckets: [
        { model_group: 'gemini', remaining_fraction: 0.98, reset_time: '2026-12-04T00:00:00Z' },
        { model_group: 'claude_gpt', remaining_fraction: 1.0, reset_time: '2026-12-04T00:00:00Z' },
      ],
    };
    const sample2 = {
      plan: 'google_ai_pro',
      buckets: [
        { model_group: 'gemini', remaining_fraction: 0.97, reset_time: '2026-12-04T00:00:00Z' },
      ],
    };
    const sample3 = {
      plan: 'google_ai_pro',
      buckets: [
        { model_group: 'gemini', remaining_fraction: 0.97, reset_time: '2026-12-04T00:00:00Z' },
      ],
    };

    expect(compareUsageSchemas([sample1, sample2, sample3]).stable).toBe(true);

    const drifted = {
      plan: 'google_ai_pro',
      buckets: [{ model_group: 'gemini', remaining_pct: 97 }],
    };
    const driftReport = compareUsageSchemas([sample1, sample2, drifted]);
    expect(driftReport.stable).toBe(false);
    expect(driftReport.diffs.length).toBeGreaterThan(0);
  });

  test('CLI --help exits 0 without invoking agy and lists all P1-P13 and N1-N4 scenarios', () => {
    const helpRes = runCli(['--help']);
    expect(helpRes.status).toBe(0);
    expect(helpRes.stdout).toContain('--confirm-overages-never');
    expect(helpRes.stdout).toContain('--confirm-quota');
    for (const id of ['P1', 'P9', 'P11', 'P12', 'P13', 'N1', 'N2', 'N3', 'N4']) {
      expect(helpRes.stdout).toContain(id);
    }
  });

  test('parses ERROR and INTERRUPTED stream-json markers for N1, N2, and N4', () => {
    const parsed = parseAgyStreamJsonLines([
      JSON.stringify({ type: 'error', status: 'ERROR', message: 'Unknown model' }),
      JSON.stringify({ type: 'result', status: 'INTERRUPTED', finished_reason: 'interrupted' }),
      'not-json-line',
    ]);
    expect(parsed.errorEvents).toHaveLength(1);
    expect(parsed.results[0]?.finishedReason).toBe('interrupted');
    expect(parsed.results[0]?.status).toBe('INTERRUPTED');
    expect(parsed.malformedLines).toEqual(['not-json-line']);
  });

  test('parses agy 1.5.23 nested event envelopes (step_update/result/denied_actions)', () => {
    const parsed = parseAgyStreamJsonLines([
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'conv-1523',
          step_index: 1,
          state: 'DONE',
          step_type: 'agent_response',
          usage: {
            input_tokens: 13386,
            output_tokens: 72,
            thinking_tokens: 70,
            cache_read_tokens: 0,
            total_tokens: 13458,
          },
        },
      }),
      JSON.stringify({
        event: 'result',
        result: {
          conversation_id: 'conv-1523',
          status: 'SUCCESS',
          num_turns: 1,
          usage: {
            input_tokens: 13386,
            output_tokens: 72,
            thinking_tokens: 70,
            cache_read_tokens: 0,
            total_tokens: 13458,
          },
          denied_actions: [{ action: 'command', display_name: 'Bash' }],
        },
      }),
    ]);

    expect(parsed.conversationIds).toEqual(['conv-1523']);
    expect(parsed.stepUpdates[0]?.usage?.totalTokens).toBe(13458);
    expect(parsed.results[0]?.usage?.thinkingTokens).toBe(70);
    const softDeny = detectHeadlessSoftDeny(
      [],
      parsed.events.map((e) => e.raw),
    );
    expect(softDeny.detected).toBe(true);
    expect(softDeny.source).toBe('stream');
  });

  test('builds N2 stream-json CLI args with trailing -p= and event:user payload', () => {
    const req = buildN2StreamJsonRequest();
    const outFmtIdx = req.args.indexOf('--output-format');
    expect(outFmtIdx).toBeGreaterThanOrEqual(0);
    expect(req.args[outFmtIdx + 1]).toBe('stream-json');
    expect(req.args.indexOf('-p=')).toBeGreaterThan(outFmtIdx + 1);
    expect(req.args).not.toContain('-p');

    const payload = JSON.parse(req.stdinLine) as Record<string, unknown>;
    expect(payload.event).toBe('user');
    expect(payload.type).toBeUndefined();
    expect(payload.message).toEqual({ role: 'user', content: '/usage' });

    const n2RealParsed = parseAgyStreamJsonLines([
      JSON.stringify({
        event: 'init',
        conversation_id: 'conv-n2',
        init: { cwd: 'C:\\hs-poc\\sandbox', tools: [], permission_mode: 'request-review' },
      }),
      JSON.stringify({
        event: 'result',
        result: {
          conversation_id: 'conv-n2',
          status: 'ERROR',
          response: '',
          error:
            '/usage is answered by the CLI itself and is unavailable with --input-format stream-json; run it as its own --print /usage invocation',
          duration_seconds: 0,
          num_turns: 0,
          usage: {
            input_tokens: 0,
            output_tokens: 0,
            thinking_tokens: 0,
            cache_read_tokens: 0,
            total_tokens: 0,
          },
          finished_reason: 'error',
        },
      }),
    ]);
    expect(
      evaluateN2UsageStreamOutcome({
        exitCode: 2,
        parsed: n2RealParsed,
      }),
    ).toMatchObject({
      status: 'passed',
      hasStreamErrorEvent: true,
    });

    // Rejects CLI flag parse error that exits 2 without any stream-json error event
    expect(
      evaluateN2UsageStreamOutcome({
        exitCode: 2,
        parsed: parseAgyStreamJsonLines([]),
      }).status,
    ).toBe('failed');

    // Rejects unexpected exit code
    expect(
      evaluateN2UsageStreamOutcome({
        exitCode: 0,
        parsed: n2RealParsed,
      }).status,
    ).toBe('failed');
  });

  test('evaluates P10 context recall strictly and preserves P4 resume semantics', () => {
    const p10Pass = evaluateConversationResumeOutcome({
      scenarioId: 'P10',
      conversationId: 'conv-123',
      resumedConversationId: 'conv-123',
      turn1ExitCode: 0,
      turn2ExitCode: 0,
      turn1Stdout: '{"event":"result","result":{"text":"ACK"}}',
      turn2Stdout: '{"event":"result","result":{"text":"HS_M0_ALPHA_42"}}',
    });
    expect(p10Pass.status).toBe('passed');
    expect(p10Pass.turn1ContainsAck).toBe(true);
    expect(p10Pass.turn2ContainsToken).toBe(true);
    expect(p10Pass.conversationIdMatched).toBe(true);

    // Fails when turn 2 forgets token
    expect(
      evaluateConversationResumeOutcome({
        scenarioId: 'P10',
        conversationId: 'conv-123',
        resumedConversationId: 'conv-123',
        turn1ExitCode: 0,
        turn2ExitCode: 0,
        turn1Stdout: 'ACK',
        turn2Stdout: 'I do not know',
      }).status,
    ).toBe('failed');

    // Fails when turn 1 lacks ACK
    expect(
      evaluateConversationResumeOutcome({
        scenarioId: 'P10',
        conversationId: 'conv-123',
        resumedConversationId: 'conv-123',
        turn1ExitCode: 0,
        turn2ExitCode: 0,
        turn1Stdout: 'OK',
        turn2Stdout: 'HS_M0_ALPHA_42',
      }).status,
    ).toBe('failed');

    // Fails when turn 2 omits conversation id (null) or returns a different id
    expect(
      evaluateConversationResumeOutcome({
        scenarioId: 'P10',
        conversationId: 'conv-123',
        resumedConversationId: null,
        turn1ExitCode: 0,
        turn2ExitCode: 0,
        turn1Stdout: 'ACK',
        turn2Stdout: 'HS_M0_ALPHA_42',
      }).status,
    ).toBe('failed');
    expect(
      evaluateConversationResumeOutcome({
        scenarioId: 'P10',
        conversationId: 'conv-123',
        resumedConversationId: 'conv-other',
        turn1ExitCode: 0,
        turn2ExitCode: 0,
        turn1Stdout: 'ACK',
        turn2Stdout: 'HS_M0_ALPHA_42',
      }).status,
    ).toBe('failed');

    // P4 still passes when resumed without echoing turn 1 ACK
    expect(
      evaluateConversationResumeOutcome({
        scenarioId: 'P4',
        conversationId: 'conv-123',
        resumedConversationId: 'conv-123',
        turn1ExitCode: 0,
        turn2ExitCode: 0,
        turn1Stdout: 'ACK',
        turn2Stdout: 'RESUMED_OK',
      }).status,
    ).toBe('passed');
  });

  test('evaluates P12 ACP tools/call + stopReason and headless --settings mcpServers limitation', () => {
    const acpToolsCalled = [
      { event: 'started' },
      { event: 'rpc', method: 'initialize' },
      { event: 'rpc', method: 'tools/list' },
      { event: 'rpc', method: 'tools/call' },
    ];

    const expectedAgy1523Pass = evaluateP12McpAttachOutcome({
      acp: {
        sessionId: 'sess-1',
        stopReason: 'end_turn',
        invocationsAfterAcp: acpToolsCalled,
      },
      headless: {
        exitCode: 1,
        stderr: 'Error: --settings: unknown setting "mcpServers"',
        invocations: [],
      },
    });
    expect(expectedAgy1523Pass.status).toBe('passed');
    expect(expectedAgy1523Pass.toolCalledInAcp).toBe(true);
    expect(expectedAgy1523Pass.acpStopOk).toBe(true);
    expect(expectedAgy1523Pass.headlessMcpViaSettingsSupported).toBe(false);
    expect(expectedAgy1523Pass.headlessClassification).toBe('unsupported_settings_flag');

    // Also passes if both ACP and headless call tools/call
    const bothSupported = evaluateP12McpAttachOutcome({
      acp: {
        sessionId: 'sess-1',
        stopReason: 'end_turn',
        invocationsAfterAcp: acpToolsCalled,
      },
      headless: {
        exitCode: 0,
        stderr: '',
        invocations: [{ event: 'rpc', method: 'tools/call' }],
      },
    });
    expect(bothSupported.status).toBe('passed');
    expect(bothSupported.headlessMcpViaSettingsSupported).toBe(true);
    expect(bothSupported.headlessClassification).toBe('supported');

    // Fails if ACP only initialized/listed tools without tools/call
    expect(
      evaluateP12McpAttachOutcome({
        acp: {
          sessionId: 'sess-1',
          stopReason: 'end_turn',
          invocationsAfterAcp: [
            { event: 'started' },
            { event: 'rpc', method: 'initialize' },
            { event: 'rpc', method: 'tools/list' },
          ],
        },
        headless: {
          exitCode: 1,
          stderr: 'Error: --settings: unknown setting "mcpServers"',
          invocations: [],
        },
      }).status,
    ).toBe('failed');

    // Fails if ACP stopReason !== 'end_turn'
    expect(
      evaluateP12McpAttachOutcome({
        acp: {
          sessionId: 'sess-1',
          stopReason: 'cancelled',
          invocationsAfterAcp: acpToolsCalled,
        },
        headless: {
          exitCode: 1,
          stderr: 'Error: --settings: unknown setting "mcpServers"',
          invocations: [],
        },
      }).status,
    ).toBe('failed');

    // Fails if headless failed with an unexpected error rather than the documented --settings rejection
    expect(
      evaluateP12McpAttachOutcome({
        acp: {
          sessionId: 'sess-1',
          stopReason: 'end_turn',
          invocationsAfterAcp: acpToolsCalled,
        },
        headless: {
          exitCode: 1,
          stderr: 'Error: authentication expired',
          invocations: [],
        },
      }).status,
    ).toBe('failed');
  });
});
