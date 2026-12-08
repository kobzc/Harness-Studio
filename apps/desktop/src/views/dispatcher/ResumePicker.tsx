import { ChevronDown, History } from 'lucide-react';
import { useT } from '../../i18n';

/**
 * "Nova sessão (padrão) ▸ Retomar…" (ADR-0021 §7). Resuming is explicit and arrives with real
 * sessions, so the control is shown but disabled; nothing is listed or simulated.
 */
export function ResumePicker({ describedBy }: { describedBy: string }) {
  const { t } = useT();
  return (
    <button
      type="button"
      disabled
      aria-describedby={describedBy}
      className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-line-strong px-2.5 py-1 text-xs text-muted opacity-70 disabled:cursor-not-allowed"
    >
      <History className="size-3.5" aria-hidden="true" />
      {t('dispatcher.resume.label')}
      <ChevronDown className="size-3 text-subtle" aria-hidden="true" />
    </button>
  );
}
