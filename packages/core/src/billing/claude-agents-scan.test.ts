import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { scanClaudeAgentModels } from './claude-agents-scan.js';

const tempDirs: string[] = [];

function createTempProject(suffix = ''): string {
  const base = mkdtempSync(join(tmpdir(), 'hs-claude-agents-'));
  tempDirs.push(base);
  if (suffix.length === 0) {
    return base;
  }
  const nested = join(base, suffix);
  mkdirSync(nested, { recursive: true });
  return nested;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('billing/claude-agents-scan', () => {
  test('returns clean empty result when .claude/agents directory does not exist', () => {
    const root = createTempProject();
    const result = scanClaudeAgentModels(root);

    expect(result.exists).toBe(false);
    expect(result.agents).toEqual([]);
    expect(result.models).toEqual([]);
    expect(result.fableAgents).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  test('finds model: fable and quoted/unquoted canonical models across .claude/agents/*.md', () => {
    const root = createTempProject();
    const agentsDir = join(root, '.claude', 'agents');
    mkdirSync(agentsDir, { recursive: true });

    writeFileSync(
      join(agentsDir, 'architect.md'),
      [
        '---',
        'name: architect',
        'model: fable',
        'description: Heavy planner',
        '---',
        '# Body',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(agentsDir, 'reviewer.md'),
      ['---', 'name: "code-reviewer"', 'model: "claude-sonnet-5-5" # inline comment', '---'].join(
        '\r\n',
      ),
      'utf8',
    );
    writeFileSync(
      join(agentsDir, 'deep-audit.md'),
      `\uFEFF---\r\nname: deep-audit\r\nmodel: 'claude-fable-5-2'\r\n---\r\nPrompt body\r\n`,
      'utf8',
    );
    writeFileSync(
      join(agentsDir, 'helper.md'),
      ['---', 'name: helper', 'model: inherit', '---', 'Inherits session model'].join('\n'),
      'utf8',
    );
    // Non-markdown file and subdirectory must be ignored cleanly
    writeFileSync(join(agentsDir, 'notes.txt'), 'model: fable\n', 'utf8');
    mkdirSync(join(agentsDir, 'ignored-subdir'), { recursive: true });

    const result = scanClaudeAgentModels(root);

    expect(result.exists).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.agents).toHaveLength(4);
    expect(result.models).toEqual(['fable', 'claude-fable-5-2', 'claude-sonnet-5-5']);
    expect(result.fableAgents.map((entry) => entry.fileName)).toEqual([
      'architect.md',
      'deep-audit.md',
    ]);

    const architect = result.agents.find((entry) => entry.fileName === 'architect.md');
    expect(architect).toMatchObject({
      name: 'architect',
      model: 'fable',
      normalizedModel: 'claude-fable-5-2',
      isFable: true,
      warning: null,
    });

    const reviewer = result.agents.find((entry) => entry.fileName === 'reviewer.md');
    expect(reviewer).toMatchObject({
      name: 'code-reviewer',
      model: 'claude-sonnet-5-5',
      normalizedModel: 'claude-sonnet-5-5',
      isFable: false,
      warning: null,
    });

    const helper = result.agents.find((entry) => entry.fileName === 'helper.md');
    expect(helper).toMatchObject({
      name: 'helper',
      model: 'inherit',
      normalizedModel: null,
      isFable: false,
      warning: null,
    });
  });

  test('handles Windows paths containing spaces and Portuguese accents', () => {
    const root = createTempProject('Relatórios de Planejamento — Ação Única');
    const agentsDir = join(root, '.claude', 'agents');
    mkdirSync(agentsDir, { recursive: true });

    writeFileSync(
      join(agentsDir, 'revisão-crítica.md'),
      ['---', 'name: Revisão Crítica', 'model: fable # não permitido no Pro', '---', 'Texto'].join(
        '\r\n',
      ),
      'utf8',
    );

    const result = scanClaudeAgentModels(root);

    expect(result.exists).toBe(true);
    expect(result.agents).toHaveLength(1);
    expect(result.fableAgents).toHaveLength(1);
    expect(result.fableAgents[0]?.name).toBe('Revisão Crítica');
    expect(result.fableAgents[0]?.model).toBe('fable');
    expect(result.fableAgents[0]?.normalizedModel).toBe('claude-fable-5-2');
  });

  test('handles files without frontmatter and malformed frontmatter gracefully without throwing', () => {
    const root = createTempProject();
    const agentsDir = join(root, '.claude', 'agents');
    mkdirSync(agentsDir, { recursive: true });

    writeFileSync(join(agentsDir, 'plain.md'), '# Just markdown\nmodel: fable\n', 'utf8');
    writeFileSync(
      join(agentsDir, 'unclosed.md'),
      ['---', 'name: broken', 'model: sonnet', '# missing closing delimiter'].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(agentsDir, 'empty-model.md'),
      ['---', 'name: empty-model', 'model: ""', '---'].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(agentsDir, 'unclosed-quote.md'),
      ['---', 'name: unclosed-quote', 'model: "fable', '---'].join('\n'),
      'utf8',
    );

    const result = scanClaudeAgentModels(root);

    expect(result.exists).toBe(true);
    expect(result.agents).toHaveLength(4);
    expect(result.models).toEqual([]);
    expect(result.fableAgents).toEqual([]);

    const plain = result.agents.find((entry) => entry.fileName === 'plain.md');
    expect(plain?.model).toBeNull();
    expect(plain?.warning).toBeNull();

    const unclosed = result.agents.find((entry) => entry.fileName === 'unclosed.md');
    expect(unclosed?.model).toBeNull();
    expect(unclosed?.warning).toBeTruthy();

    const unclosedQuote = result.agents.find((entry) => entry.fileName === 'unclosed-quote.md');
    expect(unclosedQuote?.model).toBeNull();
    expect(unclosedQuote?.warning).toMatch(/unclosed/i);

    expect(result.warnings).toHaveLength(2);
  });
});
