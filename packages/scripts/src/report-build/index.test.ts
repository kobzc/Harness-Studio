import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FileChange, SpecItemStatus, VerifyResult } from '@hs/protocol';
import { describe, expect, it } from 'vitest';
import { buildReport, estimateTokens, SUMMARY_TOKEN_TARGET } from './index.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = resolve(THIS_DIR, '../../test/golden');

function readGolden(name: string): string {
  return readFileSync(resolve(GOLDEN_DIR, name), 'utf8').replace(/\r\n/g, '\n');
}

describe('report-build deterministic builder', () => {
  it('matches golden Markdown fixture report-basic.md byte-for-byte', () => {
    const baselineChanges: FileChange[] = [
      { path: 'README.md', kind: 'modified', added: 2, removed: 0, lastAgent: null },
    ];
    const changes: FileChange[] = [
      { path: 'notes-draft.md', kind: 'untracked', added: 5, removed: 0, lastAgent: null },
      {
        path: 'packages/scripts/src/report-build/index.ts',
        kind: 'added',
        added: 42,
        removed: 0,
        lastAgent: 'codex',
      },
      { path: 'README.md', kind: 'modified', added: 2, removed: 0, lastAgent: null },
    ];
    const verification: VerifyResult = {
      headSha: '2222222222222222222222222222222222222222',
      treeStateHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      treeStateHashAfter: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      status: 'passed',
      steps: [
        { id: 'lint', status: 'passed', exitCode: 0, ms: 120, tail: '', rawRef: 'raw/lint.ndjson' },
        { id: 'test', status: 'passed', exitCode: 0, ms: 450, tail: '', rawRef: 'raw/test.ndjson' },
      ],
      untracked: ['notes-draft.md', 'scratch/tmp.txt'],
      skipped: [],
      junitTotals: { tests: 12, failures: 0, errors: 0, skipped: 0 },
      startedAt: '2026-12-06T11:59:00.000Z',
      endedAt: '2026-12-06T11:59:01.000Z',
    };
    const specItems: SpecItemStatus[] = [
      {
        id: 'AC-2',
        text: 'Adicionar visão de tarefas',
        checked: false,
        file: 'SPEC.md',
        line: 11,
        idStable: true,
        status: 'pending',
      },
      {
        id: 'AC-1',
        text: 'Gerar relatório determinístico',
        checked: true,
        file: 'SPEC.md',
        line: 10,
        idStable: true,
        status: 'done_verified',
        evidence: {
          runId: 'run-1',
          headSha: '2222222222222222222222222222222222222222',
          at: '2026-12-06T11:59:01.000Z',
        },
      },
    ];

    const built = buildReport({
      projectName: 'Harness Studio',
      task: {
        id: 'task-01',
        title: 'Implementar report.build',
        class: 'N1',
        specRef: 'AC-1',
        baseSha: '1111111111111111111111111111111111111111',
        baselineChanges,
      },
      headSha: '2222222222222222222222222222222222222222',
      treeStateHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      changes,
      untracked: ['scratch/tmp.txt', 'notes-draft.md'],
      verification,
      specItems,
      fileContents: {
        'packages/scripts/src/report-build/index.ts':
          'export function buildReport() {\n  return true;\n}\n',
      },
      summary:
        'Implementado gerador determinístico de relatório pós-tarefa com extração heurística de símbolos e testes golden.',
      generatedAt: '2026-12-06T12:00:00.000Z',
    });

    expect(built.markdown).toBe(readGolden('report-basic.md'));
    expect(built.json.summaryTokenTarget).toBe(SUMMARY_TOKEN_TARGET);
    expect(built.json.summaryOverTarget).toBe(false);
    expect(built.json.verificationStale).toBe(false);
    expect(built.json.taskChanges.map((c) => c.path)).toEqual([
      'packages/scripts/src/report-build/index.ts',
    ]);
    expect(built.json.baselineChanges.map((c) => c.path)).toEqual(['README.md']);
    expect(built.json.untracked).toEqual(['notes-draft.md', 'scratch/tmp.txt']);
  });

  it('matches golden report-stale-overtarget.md, flags 200-token summary without truncating, and marks old treeStateHash stale', () => {
    const tokens200 = Array.from(
      { length: 200 },
      (_, i) => `tok${String(i + 1).padStart(3, '0')}`,
    ).join(' ');
    expect(estimateTokens(tokens200)).toBe(200);

    const built = buildReport({
      projectName: 'Harness Studio',
      baseRef: 'main',
      headSha: '3333333333333333333333333333333333333333',
      treeStateHash: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      changes: [{ path: 'src/app.ts', kind: 'modified', added: 5, removed: 2, lastAgent: null }],
      untracked: ['tmp/untracked.log'],
      verification: {
        headSha: '3333333333333333333333333333333333333333',
        treeStateHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        treeStateHashAfter: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        status: 'passed',
        steps: [
          {
            id: 'unit',
            status: 'passed',
            exitCode: 0,
            ms: 300,
            tail: '',
            rawRef: 'raw/unit.ndjson',
          },
        ],
        untracked: [],
        skipped: [{ step: 'unit', name: 'flaky integration test' }],
        startedAt: '2026-12-06T12:00:00.000Z',
        endedAt: '2026-12-06T12:01:00.000Z',
      },
      specItems: [
        {
          id: 'AC-9',
          text: 'Checklist marcado manualmente',
          checked: true,
          file: 'SPEC.md',
          line: 20,
          idStable: true,
          status: 'done_unverified',
        },
      ],
      summary: tokens200,
      generatedAt: '2026-12-06T12:30:00.000Z',
    });

    expect(built.markdown).toBe(readGolden('report-stale-overtarget.md'));
    expect(built.json.summaryOverTarget).toBe(true);
    expect(built.json.summaryTokenCount).toBe(200);
    expect(built.json.summary).toBe(tokens200);
    expect(built.markdown).toContain('acima do alvo de 120 tokens');
    expect(built.markdown).toContain(tokens200);
    expect(built.markdown).toContain('tok001');
    expect(built.markdown).toContain('tok200');
    expect(built.json.verificationStale).toBe(true);
    expect(built.json.verificationEffectiveStatus).toBe('stale');
    expect(built.markdown).toContain('AVISO: verificação stale');
  });

  it('keeps baseline changes strictly separated while surfacing files further modified during the task', () => {
    const built = buildReport({
      projectName: 'Demo',
      headSha: '4444444444444444444444444444444444444444',
      treeStateHash: 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      baselineChanges: [
        {
          path: 'pre-existing-untouched.ts',
          kind: 'modified',
          added: 3,
          removed: 1,
          lastAgent: null,
        },
        {
          path: 'pre-existing-edited-again.ts',
          kind: 'modified',
          added: 2,
          removed: 0,
          lastAgent: null,
        },
      ],
      changes: [
        {
          path: 'pre-existing-untouched.ts',
          kind: 'modified',
          added: 3,
          removed: 1,
          lastAgent: null,
        },
        {
          path: 'pre-existing-edited-again.ts',
          kind: 'modified',
          added: 10,
          removed: 1,
          lastAgent: null,
        },
        { path: 'task-only.ts', kind: 'added', added: 25, removed: 0, lastAgent: null },
        { path: 'untracked-only.txt', kind: 'untracked', added: 4, removed: 0, lastAgent: null },
      ],
      generatedAt: '2026-12-06T13:00:00.000Z',
    });

    expect(built.json.taskChanges.map((c) => c.path)).toEqual([
      'pre-existing-edited-again.ts',
      'task-only.ts',
    ]);
    expect(built.json.baselineChanges.map((c) => c.path)).toEqual([
      'pre-existing-edited-again.ts',
      'pre-existing-untouched.ts',
    ]);
    expect(built.json.untracked).toEqual(['untracked-only.txt']);

    // Ensure pre-existing-untouched.ts is NOT in the task changes section
    const taskSection =
      built.markdown
        .split('## Alterações da tarefa')[1]
        ?.split('## Alterações do baseline pré-existente')[0] ?? '';
    const baselineSection =
      built.markdown
        .split('## Alterações do baseline pré-existente')[1]
        ?.split('## Arquivos não rastreados')[0] ?? '';
    const untrackedSection =
      built.markdown.split('## Arquivos não rastreados')[1]?.split('## Verificação')[0] ?? '';

    expect(taskSection).toContain('task-only.ts');
    expect(taskSection).toContain('pre-existing-edited-again.ts');
    expect(taskSection).not.toContain('pre-existing-untouched.ts');
    expect(taskSection).not.toContain('untracked-only.txt');
    expect(baselineSection).toContain('pre-existing-untouched.ts');
    expect(untrackedSection).toContain('untracked-only.txt');
  });

  it('never leaks untouched pre-existing baseline file symbols into task changes section', () => {
    const built = buildReport({
      projectName: 'Demo',
      headSha: '5555555555555555555555555555555555555555',
      treeStateHash: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      baselineChanges: [
        { path: 'baseline.ts', kind: 'modified', added: 1, removed: 0, lastAgent: null },
      ],
      changes: [
        { path: 'baseline.ts', kind: 'modified', added: 1, removed: 0, lastAgent: null },
        { path: 'task-feature.ts', kind: 'added', added: 3, removed: 0, lastAgent: null },
      ],
      fileContents: {
        'baseline.ts': 'export const untouchedBaselineSymbol = 1;\n',
        'task-feature.ts': 'export function taskFeatureSymbol() { return true; }\n',
      },
      generatedAt: '2026-12-06T13:15:00.000Z',
    });

    expect(built.json.symbols.map((s) => s.filePath)).toEqual(['task-feature.ts']);
    const taskSection =
      built.markdown
        .split('## Alterações da tarefa')[1]
        ?.split('## Alterações do baseline pré-existente')[0] ?? '';
    expect(taskSection).toContain('taskFeatureSymbol');
    expect(taskSection).not.toContain('baseline.ts');
    expect(taskSection).not.toContain('untouchedBaselineSymbol');
  });
});
