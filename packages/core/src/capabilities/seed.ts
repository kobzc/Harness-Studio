import {
  CAPABILITY_KEYS,
  type Capability,
  type CapabilityKey,
  type CapabilityRow,
  type ProviderId,
  type RuntimeId,
} from '@hs/protocol';

export type CapabilitySeedRow = CapabilityRow;

export const M0_PROBED_AT = '2026-12-04T22:00:00Z';

type CapabilityTemplate = Omit<Capability, 'probedAt' | 'cliVersion'>;

function buildRuntimeCapabilities(
  providerId: ProviderId,
  runtimeId: RuntimeId,
  cliVersion: string,
  entries: Record<CapabilityKey, CapabilityTemplate>,
): CapabilitySeedRow[] {
  return CAPABILITY_KEYS.map((name) => {
    const entry = entries[name];
    return {
      providerId,
      runtimeId,
      name,
      state: entry.state,
      source: entry.source,
      probedAt: M0_PROBED_AT,
      cliVersion,
      ...(entry.evidenceRef !== undefined ? { evidenceRef: entry.evidenceRef } : {}),
      ...(entry.note !== undefined ? { note: entry.note } : {}),
    };
  });
}

const CODEX_APPSERVER_CAPABILITIES = buildRuntimeCapabilities(
  'codex',
  'codex-appserver',
  '0.173.0',
  {
    sessionResume: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P7',
      note: 'thread/resume rehydrates thread and interrupted turns without duplicate writes (5/5 reps in P7); requires ephemeral: false.',
    },
    modelSelection: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P2',
      note: 'model/list returns 8 visible models; thread/start and turn/start select model; unknown model returns modelNotFound without fallback (N1).',
    },
    reasoningEffort: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P12',
      note: 'model/list reports supportedReasoningEfforts (low..max/ultra); invalid effort fails with 400 invalid_request_error (N2).',
    },
    interactiveApprovals: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P5',
      note: 'Server requests item/commandExecution/requestApproval and item/fileChange/requestApproval; decline keeps sandbox clean (P5).',
    },
    nativeHooks: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P9',
      note: 'Executes ~/.codex/hooks.json and emits hook/started and hook/completed notifications (3+3 in P9); exposes hooks/list.',
    },
    diffEvents: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P4',
      note: 'Emits turn/diff/updated unified diff and item/completed(fileChange) matching git diff 1:1 in P4.',
    },
    turnTokenUsage: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P3',
      note: 'thread/tokenUsage/updated carries turnId, total and last; delta = lastEventOfTurn(t).total - lastEventOfTurn(t-1).total, input excludes cachedInputTokens (P3, P10).',
    },
    quotaRead: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P8',
      note: 'account/rateLimits/read returns primary (300m) and secondary (10080m) windows, resetsAt, ordinaryUsageAllowed and planType ("team") (P8).',
    },
    quotaPush: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P8',
      note: 'Server pushes account/rateLimits/updated notifications during turns (observed in P8 and P9).',
    },
    creditBalanceRead: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P8',
      note: 'account/rateLimits/read returns credits: { hasCredits, unlimited, balance } (observed { hasCredits: false, balance: "0" } in P8).',
    },
    interrupt: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P6',
      note: 'turn/interrupt completed with turnStatus: "interrupted" in 107 ms (< 5,000 ms) in P6.',
    },
    structuredOutput: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'packages/core/src/adapters/codex/generated/0.173.0/v2/TurnStartParams.ts',
      note: 'TurnStartParams exposes outputSchema?: JsonValue | null in 0.173.0 generated bindings (not exercised live in M0.3).',
    },
    thirdPartyModels: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P2',
      note: 'model/list returned 8 first-party OpenAI models only on ChatGPT Team subscription (P2, P12).',
    },
    sandbox: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P3',
      note: 'thread/start accepts sandbox: "read-only" | "workspace-write" | "danger-full-access" (verified in P3 and P4).',
    },
    readOnlyMode: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P3',
      note: 'thread/start with sandbox: "read-only" completed read-only turn cleanly in P3.',
    },
    restrictedFlag: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P3',
      note: 'No --restricted CLI flag; codex app-server enforces sandbox: "read-only" and approvalPolicy via JSON-RPC.',
    },
    mcpAttach: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/codex-results.md#P9',
      note: 'Observed mcpServer/startupStatus/updated (16 events) in P9; 0.173.0 exposes ThreadStartParams.config overrides and mcpServerStatus/list.',
    },
    officialChatSharesQuota: {
      state: 'supported',
      source: 'docs',
      evidenceRef: 'docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md#0',
      note: 'ChatGPT web shares quota with Codex since 12/2026; observed_account_quota_delta is marked weak when concurrent chat is suspected.',
    },
  },
);

const AGY_HEADLESS_CAPABILITIES = buildRuntimeCapabilities(
  'antigravity',
  'agy-headless',
  '1.5.23',
  {
    sessionResume: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P4',
      note: '--conversation <id> (-r/--resume) preserves conversation_id and context (P4, P10); result.usage remains cumulative.',
    },
    modelSelection: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P1',
      note: 'agy models lists 20 slugs; --model selects model; unknown model exits 1 without silent fallback (N1).',
    },
    reasoningEffort: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P1',
      note: '--effort <low|medium|high|xhigh|max> supported; /effort JSON confirms adjustable: true with low/medium/high/xhigh.',
    },
    interactiveApprovals: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#N3',
      note: 'No interactive approval callback in headless print mode; gated tools soft-deny with exit 0 (denied_actions or TOOL_ERROR) (N3).',
    },
    nativeHooks: {
      state: 'unknown',
      source: 'manual',
      evidenceRef: 'docs/m0/antigravity-results.md',
      note: 'Not probed in M0.4; ADR-007 restricts hooks to fail-open observation only.',
    },
    diffEvents: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P2',
      note: 'Headless stream-json emits step_update and result events without structured file diff events; rely on Git diff post-run.',
    },
    turnTokenUsage: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P3',
      note: 'result.usage is cumulative per conversation (delta = result[t] - result[t-1]) and step_update.usage streams live; input_tokens excludes cache_read_tokens, output_tokens includes thinking_tokens (P2, P3, P4, P9).',
    },
    quotaRead: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P1',
      note: 'agy -p "/usage" --output-format json ran with num_turns: 0, zeroNewConversations: true and identical JSON schema across 3/3 samples (P1, P13).',
    },
    quotaPush: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P2',
      note: 'No account quota push events in headless stream-json; requires separate agy -p "/usage" --output-format json polling under TTL.',
    },
    creditBalanceRead: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P1',
      note: 'agy -p "/credits" --output-format json returns command.data.remaining_credits (0 in P1) with num_turns: 0.',
    },
    interrupt: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#N4',
      note: 'SIGINT terminates active headless process gracefully in 25 ms (< 5,000 ms) in N4.',
    },
    structuredOutput: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P1',
      note: '--output-format json|stream-json verified in P1..P13; agy --help 1.5.23 exposes --json-schema to enforce structured final result.',
    },
    thirdPartyModels: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P1',
      note: 'agy models lists claude-opus-5-5 and claude-sonnet-5-5 slugs and /usage reports 3p-weekly/3p-5h buckets (not invoked live in M0.4).',
    },
    sandbox: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P2',
      note: '--sandbox enables terminal restrictions (P2..P4, N3); does not block workspace writes without --mode plan (N3).',
    },
    readOnlyMode: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#N3',
      note: 'Requires --mode plan --sandbox (verified clean in P2 & N3). Warning (N3): omitting --mode plan allows write_file in workspace even with --sandbox.',
    },
    restrictedFlag: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#N3',
      note: 'No --restricted flag in agy 1.5.23; read-only confinement requires --mode plan --sandbox.',
    },
    mcpAttach: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/antigravity-results.md#P12',
      note: '--settings {"mcpServers":...} failed in P12 with unknown setting "mcpServers"; headless relies on pre-registered agy mcp add servers or ACP.',
    },
    officialChatSharesQuota: {
      state: 'unknown',
      source: 'manual',
      evidenceRef: 'docs/plans/Harness-Studio-Plano-de-Implementacao-v2.md#A1',
      note: 'Forum reports indicate separate quota pool for gemini.google.com vs Antigravity, with no formal contractual guarantee.',
    },
  },
);

const AGY_ACP_CAPABILITIES = buildRuntimeCapabilities('antigravity', 'agy-acp', '1.5.23', {
  sessionResume: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'ACP initialize advertises loadSession: true and sessionCapabilities.{load,resume,list,close,fork} (server 1.5.24).',
  },
  modelSelection: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'session/new returns models.availableModels (20 slugs) and configOptions[id=model] (8 options) (server 1.5.24).',
  },
  reasoningEffort: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'session/new exposes configOptions[id=thought_level] (low, medium, high, xhigh) and effort-suffixed modelIds (server 1.5.24).',
  },
  interactiveApprovals: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P6',
    note: 'session/request_permission JSON-RPC server request supports deny (sandbox clean) and allow (edit diff applied) in P6 (server 1.5.24).',
  },
  nativeHooks: {
    state: 'unknown',
    source: 'manual',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'Not probed in M0.4 and not advertised in ACP agentCapabilities; ADR-007 restricts hooks to fail-open observation only.',
  },
  diffEvents: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P6',
    note: 'session/request_permission and tool_call_update emit structured content[{ type: "diff", path, oldText, newText }] on edits (P6, server 1.5.24).',
  },
  turnTokenUsage: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P8',
    note: 'Emits session/update(usage_update { used, size }) and promptResult.usage { inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens, thoughtTokens, totalTokens } in P8 (server 1.5.24).',
  },
  quotaRead: {
    state: 'unsupported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P1',
    note: 'ACP server 1.5.24 exposes no account quota RPC; quota is read via headless agy -p "/usage" --output-format json (P1, P13).',
  },
  quotaPush: {
    state: 'unsupported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P8',
    note: 'ACP emits context usage_update (used/size tokens), not account quota push notifications (server 1.5.24).',
  },
  creditBalanceRead: {
    state: 'unsupported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P1',
    note: 'ACP server 1.5.24 exposes no credit balance RPC; credit check uses headless agy -p "/credits" --output-format json (P1).',
  },
  interrupt: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P7',
    note: 'session/cancel returned stopReason: "cancelled" in 28 ms (< 5,000 ms) in P7 (server 1.5.24).',
  },
  structuredOutput: {
    state: 'unknown',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'ACP session/prompt streams agent_message_chunk blocks; JSON schema enforcement is not advertised in initialize agentCapabilities (server 1.5.24).',
  },
  thirdPartyModels: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P11',
    note: 'session/new listed claude-opus-5-5 and claude-sonnet-5-5 (8/20 model entries) for own ACP client on g1-pro-tier in P11 (not invoked live in M0.4; server 1.5.24).',
  },
  sandbox: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'agy acp --stdio --sandbox verified across P5..P8, P11..P12 (server 1.5.24).',
  },
  readOnlyMode: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'session/new exposes mode: "plan" in modes/configOptions and deny in session/request_permission kept sandbox clean in P6 (server 1.5.24).',
  },
  restrictedFlag: {
    state: 'unsupported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P5',
    note: 'No --restricted flag in agy acp 1.5.23/1.5.24; uses ACP mode: "plan" and session/request_permission.',
  },
  mcpAttach: {
    state: 'supported',
    source: 'probe',
    evidenceRef: 'docs/m0/antigravity-results.md#P12',
    note: 'session/new { mcpServers } attached stdio MCP server, ran tools/list and invoked tools/call -> "M0_MCP_PING_OK" in P12 (server 1.5.24).',
  },
  officialChatSharesQuota: {
    state: 'unknown',
    source: 'manual',
    evidenceRef: 'docs/plans/Harness-Studio-Plano-de-Implementacao-v2.md#A1',
    note: 'Forum reports indicate separate quota pool for gemini.google.com vs Antigravity, with no formal contractual guarantee.',
  },
});

const CLAUDE_STREAMJSON_CAPABILITIES = buildRuntimeCapabilities(
  'claude',
  'claude-streamjson',
  '2.1.334',
  {
    sessionResume: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P3',
      note: '--resume <session_id> preserves session_id across invocations (C-P3); result.modelUsage remains cumulative.',
    },
    modelSelection: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P0',
      note: '--model selects aliases/names (haiku/sonnet/opus); invalid model returns 404 not_found_error without fallback (C-N2). Note: plan mode routed haiku to sonnet-5-5 in C-P1..C-P3.',
    },
    reasoningEffort: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P0',
      note: '--effort <level> (low, medium, high, xhigh, max) confirmed in claude --help (C-P0).',
    },
    interactiveApprovals: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P8',
      note: '--permission-prompt-tool mcp__hs__permission_prompt intercepted Edit via MCP tools/call and honored { behavior: "deny" } with sandboxClean: true in C-P8.',
    },
    nativeHooks: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P0',
      note: '--include-hook-events confirmed in claude --help (C-P0) and project .claude/settings.json statusLine collector verified in C-P7 (--restricted ignores local/project settings).',
    },
    diffEvents: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P8',
      note: 'stream-json emits tool_use/tool_result and permission_denials rather than dedicated diff notifications; post-run diff comes from Git.',
    },
    turnTokenUsage: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P2',
      note: 'result.usage is per-turn delta, result.modelUsage is cumulative across session/resume, and result.model_usage_since_last_result gives per-turn per-model deltas (C-P2, C-P3).',
    },
    quotaRead: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P6',
      note: 'Zero-turn active read via claude -p "/usage" --output-format json (num_turns: 0, local_command: "usage" text) plus passive rate_limit_event (C-P5) and statusLine inbox (C-P7).',
    },
    quotaPush: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P5',
      note: 'Emits rate_limit_event (unifiedWindows.five_hour/seven_day, overageStatus) passively in stream-json turns (C-P5) plus statusLine inbox (C-P7).',
    },
    creditBalanceRead: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P5',
      note: 'rate_limit_event reports overageStatus ("rejected") and isUsingOverage (false), not numeric credit balance; relies on manual Usage Credits Off attestation.',
    },
    interrupt: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P4',
      note: 'stream-json interrupt control_request aborted active turn in 933 ms (< 5,000 ms) without kill fallback (C-P4).',
    },
    structuredOutput: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P0',
      note: '--json-schema <schema> for structured output validation confirmed in claude --help (C-P0) with --print and --output-format json|stream-json.',
    },
    thirdPartyModels: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P0',
      note: 'Native Claude subscription exposes Anthropic firstParty models only (Bedrock/Vertex env vars stripped by buildChildEnv).',
    },
    sandbox: {
      state: 'unsupported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P1',
      note: 'No --sandbox CLI flag in claude 2.1.334 on Windows (system/init reports sandbox_enabled: false); confinement uses --restricted + --permission-mode plan + --tools.',
    },
    readOnlyMode: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P1',
      note: '--restricted --permission-mode plan --tools "Read,Grep,Glob" (+ --strict-mcp-config) kept sandboxClean: true in C-P1.',
    },
    restrictedFlag: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P0',
      note: '--restricted confirmed in claude --help (C-P0) and verified in C-P1; fallback for older CLIs omits --restricted.',
    },
    mcpAttach: {
      state: 'supported',
      source: 'probe',
      evidenceRef: 'docs/m0/claude-results.md#C-P8',
      note: '--mcp-config <file|json> + --strict-mcp-config dynamically attached hs MCP server in C-P8 (status: "connected", source: "dynamic").',
    },
    officialChatSharesQuota: {
      state: 'supported',
      source: 'docs',
      evidenceRef: 'docs/spec/Harness-Studio-Relatorio-Mestre-Consolidado-v3.md#4.5',
      note: 'Claude web/Desktop shares quota pool with Claude Code.',
    },
  },
);

/**
 * Verified M0 capability matrix across all 4 runtimes and all 18 CapabilityKey dimensions (72 rows).
 */
export const CAPABILITY_SEED: readonly CapabilitySeedRow[] = [
  ...CODEX_APPSERVER_CAPABILITIES,
  ...AGY_HEADLESS_CAPABILITIES,
  ...AGY_ACP_CAPABILITIES,
  ...CLAUDE_STREAMJSON_CAPABILITIES,
];

/**
 * Returns the verified M0 capability seed rows, optionally filtered to a single runtime.
 */
export function getCapabilitySeed(runtimeId?: RuntimeId): readonly CapabilitySeedRow[] {
  if (runtimeId === undefined) {
    return CAPABILITY_SEED;
  }
  return CAPABILITY_SEED.filter((row) => row.runtimeId === runtimeId);
}
