import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';

/** `allow_additional_billing` is the billing guard (Global Constraint 2): shown, never editable. */
export function BillingGuard() {
  const { t } = useT();
  const coreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const query = useQuery({
    queryKey: ['settings', 'allow_additional_billing'],
    enabled: coreReady,
    queryFn: () => coreCall('settings.get', { key: 'allow_additional_billing' }),
  });
  const allowed = query.data === true;
  const known = query.isSuccess;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs">
        <span className="flex items-center gap-2 font-medium text-fg">
          <ShieldCheck className="size-3.5 text-muted" aria-hidden="true" />
          {t('settings.billing.label')}
        </span>
        <output
          data-testid="billing-guard-value"
          className={`font-code font-semibold ${known && allowed ? 'text-warn' : 'text-ok'}`}
        >
          {known ? (allowed ? t('settings.billing.on') : t('settings.billing.off')) : '—'}
        </output>
      </div>
      <p className="text-[11px] text-muted">{t('settings.billing.hint')}</p>
    </div>
  );
}
