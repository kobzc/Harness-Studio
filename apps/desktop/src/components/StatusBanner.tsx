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
        className="flex items-center gap-2.5 border-b border-accent/30 bg-accent-soft px-4 py-2 text-xs text-fg"
      >
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="font-semibold">{t('status.startingTitle')}</span>
          <span className="text-muted">{t('status.startingBody')}</span>
          {coreStatus.detail && (
            <span className="font-code text-[11px] text-muted">({coreStatus.detail})</span>
          )}
        </div>
      </div>
    );
  }

  if (coreStatus.state === 'node_missing') {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 border-b border-warn/40 bg-warn-soft px-4 py-2.5 text-xs text-fg"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
        <div className="space-y-0.5">
          <div className="font-semibold">{t('status.nodeMissingTitle')}</div>
          <div className="text-muted">{t('status.nodeMissingBody')}</div>
          {coreStatus.detail && (
            <div className="font-code text-[11px] text-muted">{coreStatus.detail}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 border-b border-crit/40 bg-crit-soft px-4 py-2.5 text-xs text-fg"
    >
      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-crit" />
      <div className="space-y-0.5">
        <div className="font-semibold">{t('status.crashedTitle')}</div>
        <div className="text-muted">{t('status.crashedBody')}</div>
        {coreStatus.detail && (
          <div className="font-code text-[11px] text-muted">{coreStatus.detail}</div>
        )}
      </div>
    </div>
  );
}
