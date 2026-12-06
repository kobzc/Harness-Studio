import type { ChatAnswer, ChatAnswerBlock } from '@hs/protocol';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Database,
  Info,
  XCircle,
} from 'lucide-react';
import { type Locale, translate } from '../../lib/i18n';
import { useUiStore, VIEW_IDS, type ViewId } from '../../store/ui';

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

function isViewId(value: string): value is ViewId {
  return (VIEW_IDS as readonly string[]).includes(value);
}

function formatAsOfTimestamp(asOf: string, locale: Locale): string {
  const parsed = Date.parse(asOf);
  if (Number.isNaN(parsed)) {
    return asOf;
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(new Date(parsed));
  } catch {
    return asOf;
  }
}

function getToneClasses(tone: BlockTone): string {
  switch (tone) {
    case 'warning':
      return 'border-amber-500/40 bg-amber-950/30 text-amber-200';
    case 'error':
      return 'border-rose-500/40 bg-rose-950/30 text-rose-200';
    case 'success':
      return 'border-emerald-500/40 bg-emerald-950/25 text-emerald-200';
    default:
      return 'border-slate-800 bg-slate-950/40 text-slate-200';
  }
}

function getBadgeClasses(tone: BlockTone): string {
  switch (tone) {
    case 'warning':
      return 'border-amber-500/40 bg-amber-950/50 text-amber-300';
    case 'error':
      return 'border-rose-500/40 bg-rose-950/50 text-rose-300';
    case 'success':
      return 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300';
    default:
      return 'border-slate-700 bg-slate-800/80 text-slate-300';
  }
}

function ToneIcon({ tone }: { tone: BlockTone }) {
  switch (tone) {
    case 'warning':
      return (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
      );
    case 'error':
      return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />;
    case 'success':
      return (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
      );
    default:
      return <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />;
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

function renderTableBlock(data: unknown) {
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
    <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/50">
      <table className="min-w-full border-collapse text-left text-xs">
        <thead className="border-b border-slate-800 bg-slate-900/80 text-slate-400">
          <tr>
            {headerEntries.map((header) => (
              <th key={header.key} className="px-3 py-2 font-medium">
                {header.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70 text-slate-200">
          {rowEntries.map((row) => (
            <tr key={row.rowKey} className="hover:bg-slate-900/40">
              {row.cells.map((cell) => (
                <td key={cell.key} className="px-3 py-2 align-top">
                  {cell.value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function normalizeListItem(item: string | ListItemPayload): ListItemPayload {
  if (typeof item === 'string') {
    return { label: item };
  }
  return item;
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
  const isSuggestionList =
    intent === 'unknown' || items.some((item) => typeof item.prompt === 'string');

  const keyCounts = new Map<string, number>();

  return (
    <div className="space-y-2">
      {payload.title ? <p className="text-xs font-medium text-slate-400">{payload.title}</p> : null}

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
                className="rounded-full border border-indigo-500/40 bg-indigo-950/40 px-3 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:border-indigo-400 hover:bg-indigo-900/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : (
        <ul className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/40">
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
                  <p className="font-medium text-slate-100">{item.label}</p>
                  {item.detail ? (
                    <p className="break-words font-mono text-[11px] text-slate-400">
                      {item.detail}
                    </p>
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

function renderLinkBlock(data: unknown, setActiveView: (view: ViewId) => void) {
  if (!isPlainRecord(data) || typeof data.label !== 'string' || typeof data.view !== 'string') {
    return null;
  }
  const payload = data as unknown as LinkBlockPayload;
  if (!isViewId(payload.view)) {
    return null;
  }
  const targetView: ViewId = payload.view;

  return (
    <div>
      <button
        type="button"
        onClick={() => setActiveView(targetView)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-indigo-300 transition-colors hover:border-indigo-500/60 hover:bg-indigo-950/40 hover:text-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <span>{payload.label}</span>
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export interface AnswerCardProps {
  answer: ChatAnswer;
  locale: Locale;
  disabled?: boolean;
  onAskSuggestion?: (prompt: string) => void;
}

export function AnswerCard({ answer, locale, disabled = false, onAskSuggestion }: AnswerCardProps) {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const t = (key: string) => translate(locale, key);

  const renderBlock = (block: ChatAnswerBlock, idx: number) => {
    const key = `${block.kind}-${idx}`;
    switch (block.kind) {
      case 'text':
        return <div key={key}>{renderTextBlock(block.data)}</div>;
      case 'table':
        return <div key={key}>{renderTableBlock(block.data)}</div>;
      case 'list':
        return (
          <div key={key}>
            {renderListBlock(block.data, answer.intent, disabled, onAskSuggestion)}
          </div>
        );
      case 'link':
        return <div key={key}>{renderLinkBlock(block.data, setActiveView)}</div>;
    }
  };

  return (
    <article
      data-testid="chat-answer-card"
      data-intent={answer.intent}
      className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/75 p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-emerald-500/40 bg-emerald-950/40 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
            {t('chat.cardBadge')}
          </span>
          <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
            {t(`chat.intent.${answer.intent}`)}
          </span>
          <h3 className="text-sm font-semibold text-slate-100">{answer.title}</h3>
        </div>

        <time
          data-testid="chat-answer-asof"
          dateTime={answer.asOf}
          title={answer.asOf}
          className="inline-flex items-center gap-1 text-[11px] text-slate-400"
        >
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>
            {t('chat.asOfLabel')}: {formatAsOfTimestamp(answer.asOf, locale)}
          </span>
        </time>
      </header>

      <div className="space-y-3">{answer.blocks.map(renderBlock)}</div>

      <footer
        data-testid="chat-answer-sources"
        className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-400"
      >
        <Database className="h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />
        <span className="font-medium text-slate-400">{t('chat.sourcesLabel')}:</span>
        {answer.sources.map((source) => (
          <span
            key={source}
            className="rounded border border-slate-700/80 bg-slate-950/60 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
          >
            {source}
          </span>
        ))}
      </footer>
    </article>
  );
}
