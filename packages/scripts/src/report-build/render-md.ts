import type {
  FileChange,
  SpecItemStatus,
  TaskClass,
  VerifyResult,
  VerifyStatus,
} from '@hs/protocol';
import { HEURISTIC_REGEX_DISCLAIMER, type SymbolExtractionResult } from './symbols.js';

export interface ReportTaskMetadata {
  id: string;
  title: string;
  class: TaskClass | null;
  specRef: string | null;
  baseSha: string;
}

export interface ReportSpecTotals {
  total: number;
  doneVerified: number;
  doneUnverified: number;
  verifiedStale: number;
  pending: number;
}

export interface ReportJson {
  projectName: string;
  task: ReportTaskMetadata | null;
  baseRef: string | null;
  headSha: string | null;
  treeStateHash: string;
  generatedAt: string;
  summary: string;
  summaryTokenCount: number;
  summaryTokenTarget: number;
  summaryOverTarget: boolean;
  taskChanges: FileChange[];
  baselineChanges: FileChange[];
  untracked: string[];
  symbols: SymbolExtractionResult[];
  verification: VerifyResult | null;
  verificationStale: boolean;
  verificationEffectiveStatus: VerifyStatus | 'missing';
  specItems: SpecItemStatus[];
  specTotals: ReportSpecTotals;
}

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|');
}

function formatChangePath(change: FileChange): string {
  if (change.origPath) {
    return `\`${escapeTableCell(change.origPath)}\` → \`${escapeTableCell(change.path)}\``;
  }
  return `\`${escapeTableCell(change.path)}\``;
}

function formatLineDelta(prefix: '+' | '-', value: number | null): string {
  if (value === null) {
    return 'binário';
  }
  return `${prefix}${value}`;
}

type TableAlignment = 'left' | 'right';

function renderAlignedTable(
  headers: readonly string[],
  alignments: readonly TableAlignment[],
  rows: ReadonlyArray<readonly string[]>,
): string[] {
  const widths = headers.map((header, colIdx) => {
    let maxLen = Math.max(header.length, 3);
    for (const row of rows) {
      const cell = row[colIdx] ?? '';
      if (cell.length > maxLen) {
        maxLen = cell.length;
      }
    }
    return maxLen;
  });

  const formatRow = (cells: readonly string[]): string => {
    const formatted = widths.map((width, colIdx) => {
      const cell = cells[colIdx] ?? '';
      return alignments[colIdx] === 'right' ? cell.padStart(width, ' ') : cell.padEnd(width, ' ');
    });
    return `| ${formatted.join(' | ')} |`;
  };

  const separator = `| ${widths
    .map((width, colIdx) =>
      alignments[colIdx] === 'right' ? `${'-'.repeat(Math.max(2, width - 1))}:` : '-'.repeat(width),
    )
    .join(' | ')} |`;

  return [formatRow(headers), separator, ...rows.map(formatRow)];
}

function renderChangesTable(changes: readonly FileChange[]): string[] {
  const rows = changes.map((change) => [
    formatChangePath(change),
    change.kind,
    formatLineDelta('+', change.added),
    formatLineDelta('-', change.removed),
    change.lastAgent ?? '-',
  ]);
  return renderAlignedTable(
    ['Arquivo', 'Tipo', '+Linhas', '-Linhas', 'Agente'],
    ['left', 'left', 'right', 'right', 'left'],
    rows,
  );
}

function formatSpecItemLine(item: SpecItemStatus): string {
  const check = item.checked ? 'x' : ' ';
  const evidenceText = item.evidence
    ? ` (run \`${item.evidence.runId}\`, SHA \`${item.evidence.headSha.slice(0, 7)}\`)`
    : '';

  let statusLabel: string;
  if (item.status === 'done_verified') {
    statusLabel = `**done_verified**${evidenceText}`;
  } else if (item.status === 'done_unverified') {
    statusLabel = '**done_unverified — marcado sem evidência**';
  } else if (item.status === 'verified_stale') {
    statusLabel = `**verified_stale**${evidenceText}`;
  } else {
    statusLabel = '**pending**';
  }

  return `- [${check}] \`${item.id}\` (\`${item.file}:${item.line}\`) — ${statusLabel} — ${item.text}`;
}

/**
 * Pure deterministic Markdown renderer for post-task verification reports.
 * Always emits canonical LF (`\n`) line endings and never truncates the summary text.
 */
export function renderReportMarkdown(report: ReportJson): string {
  const lines: string[] = [];

  // 1. Header & Metadata
  lines.push(report.task ? `# Relatório da Tarefa: ${report.task.title}` : '# Relatório da Tarefa');
  lines.push('');
  lines.push(`- **Projeto:** ${report.projectName}`);
  if (report.task) {
    lines.push(`- **Tarefa:** \`${report.task.id}\``);
    if (report.task.class !== null) {
      lines.push(`- **Classe:** \`${report.task.class}\``);
    }
    if (report.task.specRef !== null) {
      lines.push(`- **Spec Ref:** \`${report.task.specRef}\``);
    }
  }
  lines.push(`- **HEAD SHA:** \`${report.headSha ?? 'UNBORN'}\``);
  if (report.baseRef !== null) {
    lines.push(`- **Base:** \`${report.baseRef}\``);
  }
  lines.push(`- **Tree State Hash:** \`${report.treeStateHash}\``);
  lines.push(`- **Gerado em:** \`${report.generatedAt}\``);

  // 2. Summary (NEVER truncated)
  lines.push('');
  lines.push('## Resumo');
  lines.push('');
  if (report.summary.trim().length > 0) {
    lines.push(
      `_Tokens estimados: ${report.summaryTokenCount} / alvo ${report.summaryTokenTarget}._`,
    );
    if (report.summaryOverTarget) {
      lines.push('');
      lines.push(
        `> ⚠️ AVISO: resumo com ${report.summaryTokenCount} tokens — acima do alvo de ${report.summaryTokenTarget} tokens (preservado integralmente, sem truncamento).`,
      );
    }
    lines.push('');
    lines.push(report.summary.replace(/\r\n/g, '\n'));
  } else {
    lines.push('Nenhum resumo fornecido.');
  }

  // 3. Task Changes (+ heuristic regex symbols)
  lines.push('');
  lines.push('## Alterações da tarefa');
  lines.push('');
  if (report.taskChanges.length === 0) {
    lines.push('Nenhuma alteração registrada na tarefa.');
  } else {
    lines.push(...renderChangesTable(report.taskChanges));
  }

  if (report.symbols.length > 0) {
    lines.push('');
    lines.push('### Símbolos extraídos (heurístico regex)');
    lines.push('');
    lines.push(`> Nota: ${HEURISTIC_REGEX_DISCLAIMER}`);
    lines.push('');
    for (const fileResult of report.symbols) {
      const formattedSymbols = fileResult.symbols
        .map((sym) => `\`${sym.kind} ${sym.name}\` (L${sym.line})`)
        .join(', ');
      lines.push(
        `- \`${fileResult.filePath}\` (\`${fileResult.language}\`, \`${fileResult.method}\`): ${formattedSymbols}`,
      );
    }
  }

  // 4. Pre-existing Baseline Changes
  lines.push('');
  lines.push('## Alterações do baseline pré-existente');
  lines.push('');
  if (report.baselineChanges.length === 0) {
    lines.push('Nenhuma alteração pré-existente no baseline.');
  } else {
    lines.push(...renderChangesTable(report.baselineChanges));
  }

  // 5. Untracked Files (ALWAYS dedicated section)
  lines.push('');
  lines.push('## Arquivos não rastreados');
  lines.push('');
  if (report.untracked.length === 0) {
    lines.push('Nenhum arquivo não rastreado.');
  } else {
    for (const relPath of report.untracked) {
      lines.push(`- \`${relPath}\``);
    }
  }

  // 6. Verification Evidence
  lines.push('');
  lines.push('## Verificação');
  lines.push('');
  if (!report.verification) {
    lines.push('Nenhuma verificação registrada.');
  } else {
    if (report.verificationStale) {
      lines.push(
        `> ⚠️ AVISO: verificação stale — árvore alterada desde a última execução (verificado: \`${report.verification.treeStateHash}\`, atual: \`${report.treeStateHash}\`).`,
      );
      lines.push('');
    }
    lines.push(`- **Status:** \`${report.verificationEffectiveStatus}\``);
    lines.push(`- **HEAD SHA verificado:** \`${report.verification.headSha}\``);
    lines.push(`- **Tree State Hash:** \`${report.verification.treeStateHash}\``);
    lines.push(`- **Tree State Hash (após):** \`${report.verification.treeStateHashAfter}\``);
    lines.push(
      `- **Janela:** \`${report.verification.startedAt}\` → \`${report.verification.endedAt}\``,
    );

    if (report.verification.steps.length > 0) {
      lines.push('');
      lines.push(
        ...renderAlignedTable(
          ['Step', 'Status', 'Exit', 'Duração (ms)'],
          ['left', 'left', 'right', 'right'],
          report.verification.steps.map((step) => [
            `\`${escapeTableCell(step.id)}\``,
            step.status,
            step.exitCode === null ? '-' : String(step.exitCode),
            String(step.ms),
          ]),
        ),
      );
    }

    lines.push('');
    if (report.verification.junitTotals) {
      const jt = report.verification.junitTotals;
      lines.push(
        `- **JUnit:** ${jt.tests} testes, ${jt.failures} falhas, ${jt.errors} erros, ${jt.skipped} pulados`,
      );
    }

    if (report.verification.skipped.length === 0) {
      lines.push('- **Testes pulados:** Nenhum.');
    } else {
      lines.push('- **Testes pulados:**');
      for (const item of report.verification.skipped) {
        lines.push(`  - \`${item.step}\`: ${item.name}`);
      }
    }
  }

  // 7. Spec Checklist
  lines.push('');
  lines.push('## Checklist da Spec');
  lines.push('');
  if (report.specItems.length === 0) {
    lines.push('Nenhum item de Spec encontrado.');
  } else {
    const totals = report.specTotals;
    lines.push(
      `- **Totais:** ${totals.doneVerified} verificados (\`done_verified\`), ${totals.doneUnverified} marcados sem evidência (\`done_unverified\`), ${totals.verifiedStale} obsoletos (\`verified_stale\`), ${totals.pending} pendentes (\`pending\`)`,
    );
    lines.push('');
    for (const item of report.specItems) {
      lines.push(formatSpecItemLine(item));
    }
  }

  return `${lines.join('\n')}\n`;
}
