/**
 * Default D.5 routing policy YAML embedded as a pure string constant so `@hs/protocol`
 * remains free of `node:fs` and bundles cleanly in WebView2/browser environments.
 */
export const DEFAULT_POLICY_YAML = `# .harness-studio/routing.yaml — padrão = spec §3.2 (policy_version fica no SQLite e no active-routing.md)
version: 1
allowed_providers: [codex, antigravity, claude]
plans: { codex: "codex:plus", antigravity: "antigravity:pro", claude: "claude:pro" }
preference: [codex, claude, antigravity]
orchestrator: { provider: claude, model: claude-opus-5-5, effort: medium, mode: copilot }   # copilot | semi_autonomous
classes:
  # N1.codex: usar gpt-6-luna (se confirmado no model/list da M0.3) ou gpt-6.1-terra low
  N1:  { codex: {model: gpt-6.1-terra, effort: low},  antigravity: {model: gemini-4-hydrogen, effort: low},    claude: {model: claude-haiku-5-5, effort: medium} }
  N2:  { codex: {model: gpt-6.1-terra, effort: high}, antigravity: {model: gemini-4-hydrogen, effort: medium}, claude: {model: claude-sonnet-5-5, effort: medium} }
  N2+:
    codex: { localized: {model: gpt-6.1-terra, effort: xhigh}, cross_module: {model: gpt-6.2-sol, effort: medium} }
    antigravity: {model: gemini-4-hydrogen, effort: high}
    claude: {model: claude-sonnet-5-5, effort: high}
  N3:  { codex: {model: gpt-6.2-sol, effort: high}, antigravity: {model: gemini-4-neon, effort: medium}, claude: {model: claude-opus-5-5, effort: medium} }
  N3+: { codex: {model: gpt-6.2-sol, effort: xhigh, requires_justification: true}, antigravity: {model: gemini-4-neon, effort: high}, claude: {model: claude-opus-5-5, effort: high} }
  EXC: { codex: {model: gpt-6.2-astra, effort: high}, antigravity: {model: gemini-4-carbon, effort: high}, claude: {model: claude-opus-5-5, effort: xhigh, requires_confirmation: true} }
# N1+ é opcional (sem valor, herda N1). N0 = Script Registry (sem LLM).
`;
