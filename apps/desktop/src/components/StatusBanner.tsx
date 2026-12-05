import { AlertTriangle, Loader2, XCircle } from 'lucide-react';
import { translate } from '../lib/i18n';
import { useUiStore } from '../store/ui';

export function StatusBanner() {
  const coreStatus = useUiStore((s) => s.coreStatus);
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  if (coreStatus.state === 'ready') {
    return null;
  }

  if (coreStatus.state === 'starting') {
    return (
      <div
        role="status"
        className="flex items-center gap-2.5 border-b border-indigo-500/30 bg-indigo-950/60 px-4 py-2 text-xs text-indigo-100"
      >
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-300" />
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="font-semibold">{t('status.startingTitle')}</span>
          <span className="text-indigo-200/80">{t('status.startingBody')}</span>
          {coreStatus.detail && (
            <span className="font-mono text-[11px] text-indigo-300/90">({coreStatus.detail})</span>
          )}
        </div>
      </div>
    );
  }

  if (coreStatus.state === 'node_missing') {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 border-b border-amber-500/40 bg-amber-950/70 px-4 py-2.5 text-xs text-amber-100"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
        <div className="space-y-0.5">
          <div className="font-semibold">{t('status.nodeMissingTitle')}</div>
          <div className="text-amber-200/90">{t('status.nodeMissingBody')}</div>
          {coreStatus.detail && (
            <div className="font-mono text-[11px] text-amber-300">{coreStatus.detail}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 border-b border-rose-500/40 bg-rose-950/70 px-4 py-2.5 text-xs text-rose-100"
    >
      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
      <div className="space-y-0.5">
        <div className="font-semibold">{t('status.crashedTitle')}</div>
        <div className="text-rose-200/90">{t('status.crashedBody')}</div>
        {coreStatus.detail && (
          <div className="font-mono text-[11px] text-rose-300">{coreStatus.detail}</div>
        )}
      </div>
    </div>
  );
}
