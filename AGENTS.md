# Agent skill discovery — Harness Studio

The canonical project skill directory is `.agents/skills/`.

For UI/frontend work, load only relevant skill instructions:
- `.agents/skills/frontend-design/SKILL.md` — visual design and frontend creation.
- `.agents/skills/ui-ux-pro-max/SKILL.md` — design systems, UI/UX reasoning and accessibility.
- `.agents/skills/impeccable/SKILL.md` — critique, audit, polish and interface refinement.

Antigravity also has `.agent/skills/`; Claude Code uses `.claude/skills/`; Codex may use `.agents/skills/` or `.codex/skills/`. These paths are linked locally to the same skills. Do not install duplicate copies or relocate the Impeccable launcher: it expects its `.agent/skills/impeccable/` path.

Use visual design skills when creating or redesigning interfaces, not for unrelated backend, testing or infrastructure tasks. Protect current behavior, performance and the architecture of Harness Studio. Inspect the real application and verify changes in its rendered UI. Request review of the visual direction before a broad redesign.

On machines where directory junctions are absent (such as fresh Git clones), recreate them locally; Windows junctions are not portable through Git.

## Durable documentation and execution briefs

The product owner requires agent execution prompts and ephemeral session briefs to be delivered only in agent/chat messages. Do not create, embed in documents, stage or commit those prompts. Track product code, tests, durable specifications, ADRs, technical plans, permanent project instructions and factual evidence/handoffs normally; a handoff records state, decisions and evidence rather than a copy-paste instruction to an agent.

Before staging, inspect the actual file contents and explicit paths. A `.gitignore` rule alone cannot protect already tracked or embedded prompts. Existing historical prompt removal is a separate requested history operation after the Sol report; do not substitute deletion/cleanup commits or rewrite history as part of ordinary feature work. Normal scoped commits and pushes remain authorized; merge, tags and releases still need their applicable authorization.
