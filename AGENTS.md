# Agent skill discovery — Harness Studio

The canonical project skill directory is `.agents/skills/`.

For UI/frontend work, load only relevant skill instructions:
- `.agents/skills/frontend-design/SKILL.md` — visual design and frontend creation.
- `.agents/skills/ui-ux-pro-max/SKILL.md` — design systems, UI/UX reasoning and accessibility.
- `.agents/skills/impeccable/SKILL.md` — critique, audit, polish and interface refinement.

Antigravity also has `.agent/skills/`; Claude Code uses `.claude/skills/`; Codex may use `.agents/skills/` or `.codex/skills/`. These paths are linked locally to the same skills. Do not install duplicate copies or relocate the Impeccable launcher: it expects its `.agent/skills/impeccable/` path.

Use visual design skills when creating or redesigning interfaces, not for unrelated backend, testing or infrastructure tasks. Protect current behavior, performance and the architecture of Harness Studio. Inspect the real application and verify changes in its rendered UI. Request review of the visual direction before a broad redesign.

On machines where directory junctions are absent (such as fresh Git clones), recreate them locally; Windows junctions are not portable through Git.

## Versionamento de handoffs

Prompts e briefs operacionais entre agentes ficam nas mensagens das sessões. Versione código, testes, planos, requisitos, ADRs, handoffs factuais e relatórios técnicos. Use o histórico Git vigente e preserve os commits posteriores à base de trabalho.
