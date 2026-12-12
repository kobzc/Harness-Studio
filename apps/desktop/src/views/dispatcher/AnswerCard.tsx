import type { ChatAnswer, ChatAnswerBlock } from '@hs/protocol';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Database,
  FileText,
  Info,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { type Formatters, useT } from '../../i18n';
import { useLayoutStore } from '../../store/layout';
import { isNavigableViewId, navigateToView } from '../../workspace/navigation';
import { fileTab } from '../explorer/tabs';

type BlockTone = 'info' | 'warning' | 'success' | 'error';

interface TextBlockPayload {
  text: string;
  tone?: BlockTone;
}

interface TableBlockPayload {
  headers: string[];
  rows: string[][];
}

interface ListItemPayload {
  path?: string;
  label: string;
  detail?: string;
  prompt?: string;
  badge?: string;
  tone?: BlockTone;
}

interface ListBlockPayload {
  title?: string;
  items: Array<string | ListItemPayload>;
}

interface LinkBlockPayload {
  label: string;
  view: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTone(value: unknown): BlockTone {
  if (value === 'warning' || value === 'success' || value === 'error' || value === 'info') {
    return value;
  }
  return 'info';
}

function formatAsOfTimestamp(asOf: string, fmt: Formatters): string {
  const parsed = Date.parse(asOf);
  if (Number.isNaN(parsed)) {
    return asOf;
  }
  try {
    return fmt.date(parsed, { dateStyle: 'short', timeStyle: 'medium' });
  } catch {
    return asOf;
  }
}

/** A full ISO-8601 instant (`2026-12-08T21:46:33.000Z`, `…+02:00`), as the core sends it. */
const ISO_INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/g;
const CELL_DATE_OPTIONS: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'short' };

function formatInstant(iso: string, fmt: Formatters): string | null {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return null;
  }
  try {
    return fmt.date(parsed, CELL_DATE_OPTIONS);
  } catch {
    return null;
  }
}

/**
 * Table cells carry untranslated data; timestamps in them are shown with the locale formatter
 * (QA-C). A cell that is exactly an instant becomes a <time> keeping the raw value; instants
 * inside a sentence (`último válido 12% em …`) are replaced in place.
 */
function renderCellValue(value: string, fmt: Formatters): ReactNode {
  const trimmed = value.trim();
  ISO_INSTANT.lastIndex = 0;
  const whole = ISO_INSTANT.exec(trimmed);
  if (whole && whole.index === 0 && whole[0].length === trimmed.length) {
    const formatted = formatInstant(trimmed, fmt);
    if (formatted !== null) {
      return (
        <time dateTime={trimmed} title={trimmed}>
          {formatted}
        </time>
      );
    }
    return value;
  }
  return value.replace(ISO_INSTANT, (match) => formatInstant(match, fmt) ?? match);
}

function getToneClasses(tone: BlockTone): string {
  switch (tone) {
    case 'warning':
      return 'border-warn/40 bg-warn-soft text-fg';
    case 'error':
      return 'border-crit/40 bg-crit-soft text-fg';
    case 'success':
      return 'border-ok/40 bg-ok-soft text-fg';
    default:
      return 'border-line bg-ground/40 text-fg';
  }
}

function getBadgeClasses(tone: BlockTone): string {
  switch (tone) {
    case 'warning':
      return 'border-warn/40 bg-warn-soft text-fg';
    case 'error':
      return 'border-crit/40 bg-crit-soft text-fg';
    case 'success':
      return 'border-ok/40 bg-ok-soft text-fg';
    default:
      return 'border-line-strong bg-surface-2/80 text-fg';
  }
}

function ToneIcon({ tone }: { tone: BlockTone }) {
  switch (tone) {
    case 'warning':
      return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />;
    case 'error':
      return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-crit" aria-hidden="true" />;
    case 'success':
      return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden="true" />;
    default:
      return <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />;
  }
}

function renderTextBlock(data: unknown) {
  let payload: TextBlockPayload;
  if (typeof data === 'string') {
    payload = { text: data, tone: 'info' };
  } else if (isPlainRecord(data) && typeof data.text === 'string') {
    payload = { text: data.text, tone: parseTone(data.tone) };
  } else {
    payload = { text: String(data), tone: 'info' };
  }

  const effectiveTone: BlockTone =
    payload.tone === 'info' && /\b(stale|aviso|difere)\b/i.test(payload.text)
      ? 'warning'
      : (payload.tone ?? 'info');

  return (
    <div
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${getToneClasses(effectiveTone)}`}
    >
      <ToneIcon tone={effectiveTone} />
      <p className="whitespace-pre-wrap">{payload.text}</p>
    </div>
  );
}

function nextUniqueKey(base: string, seen: Map<string, number>): string {
  const count = (seen.get(base) ?? 0) + 1;
  seen.set(base, count);
  return count === 1 ? base : `${base}#${count}`;
}

function renderTableBlock(data: unknown, fmt: Formatters, details: string) {
  if (!isPlainRecord(data) || !Array.isArray(data.headers) || !Array.isArray(data.rows)) {
    return null;
  }
  const payload = data as unknown as TableBlockPayload;
  const headerCounts = new Map<string, number>();
  const headerEntries = payload.headers.map((rawHeader) => {
    const label = String(rawHeader);
    return {
      key: nextUniqueKey(label, headerCounts),
      label,
    };
  });

  const rowCounts = new Map<string, number>();
  const rowEntries = payload.rows.map((rawRow) => {
    const values = Array.isArray(rawRow) ? rawRow.map(String) : [String(rawRow)];
    const rowKey = nextUniqueKey(values.join('|'), rowCounts);
    const cells = headerEntries.map((headerEntry, colOffset) => ({
      key: `${rowKey}::${headerEntry.key}`,
      value: values[colOffset] ?? '',
    }));
    return { rowKey, cells };
  });

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-2">
        {rowEntries.slice(0, 6).map(({ rowKey, cells }) => (
          <div key={rowKey} className="rounded-xl border border-line bg-surface p-3">
            <strong className="break-words font-head text-sm">{cells[0]?.value}</strong>
            {cells.slice(1, 4).map(({ key, value }, i) => (
              <div key={key} className="mt-1 flex justify-between gap-2 text-xs">
                <span className="text-muted">{headerEntries[i + 1]?.label}</span>
                <span className="break-all">{renderCellValue(value, fmt)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <details className="overflow-x-auto rounded-lg border border-line bg-ground/50">
        <summary className="cursor-pointer p-2 text-xs text-muted">
          {details} ({rowEntries.length})
        </summary>
        <table className="min-w-full border-collapse text-left text-xs">
          <thead className="border-b border-line bg-panel/80 text-muted">
            <tr>
              {headerEntries.map((header) => (
                <th key={header.key} className="px-3 py-2 font-medium">
                  {header.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70 text-fg">
            {rowEntries.map((row) => (
              <tr key={row.rowKey} className="hover:bg-hover">
                {row.cells.map((cell) => (
                  <td key={cell.key} className="px-3 py-2 align-top">
                    {renderCellValue(cell.value, fmt)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function normalizeListItem(item: string | ListItemPayload): ListItemPayload {
  if (typeof item === 'string') {
    return { label: item };
  }
  return item;
}

function LocalEntries({
  items,
  disabled,
  ask,
}: {
  items: ListItemPayload[];
  disabled: boolean;
  ask?: (prompt: string) => void;
}) {
  const { t } = useT();
  const seen = new Map<string, number>();
  return (
    <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-2">
      {items.map((item) => {
        const path = item.path;
        return (
          <li
            key={nextUniqueKey(item.label, seen)}
            className="min-w-0 space-y-2 rounded-xl border border-line bg-surface px-3 py-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              {path ? (
                <FileText size={17} className="shrink-0 text-accent" />
              ) : (
                <Activity size={16} className="shrink-0 text-ok" />
              )}
              <span className="break-all">{item.label}</span>
              {item.badge && (
                <span className="ml-auto rounded bg-ok-soft px-2 py-1 text-xs text-ok">
                  {item.badge}
                </span>
              )}
            </div>
            {item.detail && (
              <p className="whitespace-pre-wrap break-words text-xs text-muted">{item.detail}</p>
            )}
            <div className="flex flex-wrap gap-3 text-xs text-accent">
              {path && (
                <button
                  type="button"
                  className="hover:underline"
                  disabled={disabled}
                  onClick={() => useLayoutStore.getState().openTab(fileTab(path))}
                >
                  {t('zero.open')}
                </button>
              )}
              {item.prompt && (
                <button
                  type="button"
                  className="hover:underline"
                  disabled={disabled}
                  onClick={() => ask?.(item.prompt ?? '')}
                >
                  {path ? t('zero.read') : item.label}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function renderListBlock(
  data: unknown,
  intent: ChatAnswer['intent'],
  disabled: boolean,
  onAskSuggestion?: (prompt: string) => void,
) {
  if (!isPlainRecord(data) || !Array.isArray(data.items)) {
    return null;
  }
  const payload = data as unknown as ListBlockPayload;
  const items = payload.items.map(normalizeListItem);
  if (intent === 'project_files' && items.length)
    return <LocalEntries items={items} disabled={disabled} ask={onAskSuggestion} />;
  const isSuggestionList =
    intent === 'unknown' || items.some((item) => typeof item.prompt === 'string');

  const keyCounts = new Map<string, number>();

  return (
    <div className="space-y-2">
      {payload.title ? <p className="text-xs font-medium text-muted">{payload.title}</p> : null}

      {isSuggestionList ? (
        <div className="flex flex-wrap gap-2">
          {items.map((item) => {
            const promptText = item.prompt ?? item.label;
            const buttonKey = nextUniqueKey(promptText, keyCounts);
            return (
              <button
                key={buttonKey}
                type="button"
                disabled={disabled}
                onClick={() => onAskSuggestion?.(promptText)}
                className="rounded-full border border-accent/40 bg-accent-soft px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : (
        <ul className="divide-y divide-line/80 rounded-lg border border-line bg-ground/40">
          {items.map((item) => {
            const tone = parseTone(item.tone);
            const itemKey = nextUniqueKey(
              `${item.label}-${item.detail ?? ''}-${item.badge ?? ''}`,
              keyCounts,
            );
            return (
              <li
                key={itemKey}
                className="flex items-start justify-between gap-3 px-3 py-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium text-fg">{item.label}</p>
                  {item.detail ? (
                    <p className="break-words font-code text-[11px] text-muted">{item.detail}</p>
                  ) : null}
                </div>
                {item.badge ? (
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${getBadgeClasses(tone)}`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function renderLinkBlock(data: unknown) {
  if (!isPlainRecord(data) || typeof data.label !== 'string' || typeof data.view !== 'string') {
    return null;
  }
  const payload = data as unknown as LinkBlockPayload;
  if (!isNavigableViewId(payload.view)) {
    return null;
  }
  const targetView = payload.view;

  return (
    <div>
      <button
        type="button"
        onClick={() => navigateToView(targetView)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong/80 bg-panel px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:border-accent/60 hover:bg-accent-soft hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span>{payload.label}</span>
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export interface AnswerCardProps {
  answer: ChatAnswer;
  disabled?: boolean;
  onAskSuggestion?: (prompt: string) => void;
}

export function AnswerCard({ answer, disabled = false, onAskSuggestion }: AnswerCardProps) {
  const { t, fmt } = useT();

  const renderBlock = (block: ChatAnswerBlock, idx: number) => {
    const key = `${block.kind}-${idx}`;
    switch (block.kind) {
      case 'text':
        return <div key={key}>{renderTextBlock(block.data)}</div>;
      case 'table':
        return <div key={key}>{renderTableBlock(block.data, fmt, t('studio.details'))}</div>;
      case 'list':
        return (
          <div key={key}>
            {renderListBlock(block.data, answer.intent, disabled, onAskSuggestion)}
          </div>
        );
      case 'link':
        return <div key={key}>{renderLinkBlock(block.data)}</div>;
    }
  };

  return (
    <article
      data-testid="chat-answer-card"
      data-intent={answer.intent}
      className="relative space-y-3 rounded-xl border border-line bg-panel/75 p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="sr-only">{t('chat.cardBadge')}</span>
          <span className="grid size-6 place-content-center rounded-md bg-accent-soft text-accent">
            <Database size={15} aria-hidden="true" />
          </span>
          <h3 className="font-head text-base font-semibold text-fg">{answer.title}</h3>
        </div>

        <time
          data-testid="chat-answer-asof"
          dateTime={answer.asOf}
          title={answer.asOf}
          className="inline-flex items-center gap-1 text-[11px] text-muted"
        >
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>
            {t('chat.asOfLabel')}: {formatAsOfTimestamp(answer.asOf, fmt)}
          </span>
        </time>
      </header>

      <div className="space-y-3">{answer.blocks.map(renderBlock)}</div>

      <details
        data-testid="chat-answer-sources"
        className="flex flex-wrap items-center gap-1.5 border-t border-line/80 pt-2.5 text-[11px] text-muted"
      >
        <summary className="cursor-pointer">
          <Database className="mr-1 inline h-3 w-3 text-subtle" aria-hidden="true" />
          <span className="font-medium text-muted">{t('chat.sourcesLabel')}</span>
        </summary>
        {answer.sources.map((source) => (
          <span
            key={source}
            className="rounded border border-line-strong/80 bg-ground/60 px-1.5 py-0.5 font-code text-[10px] text-fg"
          >
            {source}
          </span>
        ))}
      </details>
    </article>
  );
}
