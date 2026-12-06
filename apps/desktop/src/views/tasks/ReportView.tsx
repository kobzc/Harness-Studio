import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, Check, Copy, FileText, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { coreCall } from '../../lib/core';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { MarkdownView } from '../explorer/MarkdownView';

export interface ReportViewProps {
  projectId: string;
  taskId?: string | null;
  baseRef?: string | null;
}

const SUMMARY_TARGET_TOKENS = 120;

function countSummaryTokens(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return trimmed.split(/\s+/).filter((t) => t.length > 0).length;
}

export function ReportView({ projectId, taskId = null, baseRef = null }: ReportViewProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  const [summary, setSummary] = useState('');
  const [base, setBase] = useState(baseRef ?? '');
  const [viewMode, setViewMode] = useState<'rendered' | 'raw'>('rendered');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setBase(baseRef ?? '');
  }, [baseRef]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const buildMutation = useMutation({
    mutationFn: async () => {
      const trimmedBase = base.trim();
      const hasSummary = summary.trim().length > 0;
      return coreCall('report.build', {
        projectId,
        ...(taskId ? { taskId } : {}),
        ...(trimmedBase.length > 0 ? { base: trimmedBase } : {}),
        ...(hasSummary ? { summary } : {}),
      });
    },
  });

  const liveTokenCount = countSummaryTokens(summary);
  const reportData = buildMutation.data ?? null;
  const reportJson = reportData?.json ?? null;
  const isStale = reportJson?.verificationStale === true;
  const isOverTarget = reportJson?.summaryOverTarget === true;

  const handleCopy = async () => {
    if (!reportData?.markdown) {
      return;
    }
    try {
      await navigator.clipboard?.writeText(reportData.markdown);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1800);
    } catch {
      // Clipboard may be unavailable in headless environments
    }
  };

  return (
    <section
      data-testid="report-view"
      className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/60 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-indigo-400" />
          <h3 className="text-sm font-semibold text-slate-100">{t('tasks.reportTitle')}</h3>
        </div>
        <div className="flex items-center gap-2">
          {reportData ? (
            <>
              <div className="inline-flex rounded-md border border-slate-800 bg-slate-950 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode('rendered')}
                  className={`rounded px-2 py-0.5 ${
                    viewMode === 'rendered'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('tasks.reportRendered')}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('raw')}
                  className={`rounded px-2 py-0.5 ${
                    viewMode === 'raw'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('tasks.reportRaw')}
                </button>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    {t('tasks.reportCopied')}
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    {t('tasks.reportCopy')}
                  </>
                )}
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => buildMutation.mutate()}
            disabled={buildMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${buildMutation.isPending ? 'animate-spin' : ''}`} />
            {buildMutation.isPending ? t('tasks.reportBuilding') : t('tasks.reportBuild')}
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="space-y-1 md:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="report-summary-input" className="text-xs font-medium text-slate-300">
              {t('tasks.reportSummaryLabel')}
            </label>
            <span
              className={`font-mono text-[11px] ${
                liveTokenCount > SUMMARY_TARGET_TOKENS ? 'text-amber-300' : 'text-slate-400'
              }`}
            >
              {liveTokenCount}/{SUMMARY_TARGET_TOKENS} tokens
            </span>
          </div>
          <textarea
            id="report-summary-input"
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder={t('tasks.reportSummaryPlaceholder')}
            className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="report-base-input" className="text-xs font-medium text-slate-300">
            {t('tasks.reportBaseLabel')}
          </label>
          <input
            id="report-base-input"
            type="text"
            value={base}
            onChange={(e) => setBase(e.target.value)}
            placeholder={t('tasks.reportBasePlaceholder')}
            className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {buildMutation.isError ? (
        <div className="rounded-md border border-rose-800 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
          {buildMutation.error instanceof Error
            ? buildMutation.error.message
            : String(buildMutation.error)}
        </div>
      ) : null}

      {isStale ? (
        <div
          data-testid="report-stale-banner"
          className="flex items-center gap-2 rounded-md border border-amber-700/70 bg-amber-950/50 px-3 py-2 text-xs text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{t('tasks.reportStaleWarning')}</span>
        </div>
      ) : null}

      {isOverTarget ? (
        <div
          data-testid="report-overtarget-banner"
          className="flex items-center gap-2 rounded-md border border-amber-700/70 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{t('tasks.reportOverTargetWarning')}</span>
        </div>
      ) : null}

      {reportData ? (
        viewMode === 'rendered' ? (
          <div className="rounded-md border border-slate-800 bg-slate-950/70 p-4">
            <MarkdownView content={reportData.markdown} />
          </div>
        ) : (
          <pre
            data-testid="report-raw-markdown"
            className="max-h-[480px] overflow-auto rounded-md border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200"
          >
            {reportData.markdown}
          </pre>
        )
      ) : (
        <p className="text-xs text-slate-400">{t('tasks.reportEmpty')}</p>
      )}
    </section>
  );
}
