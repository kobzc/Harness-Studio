import { PROVIDER_IDS, type ProviderAdapterManifest } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { ChevronsLeftRight, ChevronsRightLeft } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../i18n';
import { coreCall } from '../lib/core';
import { useUiStore } from '../store/ui';
import { formatQuota } from './formatQuota';
import { QuotaOrb } from './QuotaOrb';
import { useQuota } from './useQuota';
import { useQuotaOrbMode } from './useQuotaOrbMode';

/** Global harness quotas stay beside the brand for every dock layout. */
export function QuotaOrbs({ providers }: { providers?: readonly ProviderAdapterManifest[] } = {}) {
  const { t } = useT();
  const [mode, setMode] = useQuotaOrbMode();
  const percent = mode === 'percent';
  const ready = useUiStore((state) => state.coreStatus.state === 'ready');
  const registry = useQuery({
    queryKey: ['providers', 'registry'],
    staleTime: Infinity,
    enabled: ready && !providers,
    queryFn: () => coreCall('providers.registry', {}),
  });
  const manifests = providers ?? (Array.isArray(registry.data) ? registry.data : []);
  const extra = manifests.filter(
    (item) =>
      item.maturity !== 'research' &&
      item.quota &&
      !PROVIDER_IDS.some((known) => known === item.id),
  );
  const toggleLabel = percent
    ? t('indicators.quota.modeToCompact')
    : t('indicators.quota.modeToPercent');

  return (
    <fieldset aria-label={t('workspace.orbs.label')} className="hs-orbs m-0 min-w-0">
      {PROVIDER_IDS.map((provider) => (
        <QuotaOrb key={provider} provider={provider} showPercent={percent} />
      ))}
      {extra.length > 0 && <ExtraQuota providers={extra} />}
      <button
        type="button"
        data-testid="quota-orbs-toggle"
        className="hs-orbs-toggle"
        onClick={() => void setMode(percent ? 'compact' : 'percent')}
        aria-label={toggleLabel}
        title={toggleLabel}
      >
        {percent ? (
          <ChevronsRightLeft className="size-[11px]" aria-hidden="true" />
        ) : (
          <ChevronsLeftRight className="size-[11px]" aria-hidden="true" />
        )}
      </button>
    </fieldset>
  );
}

function ExtraQuota({ providers }: { providers: readonly ProviderAdapterManifest[] }) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const quota = useQuota();
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? 'hs-extra-quota' : undefined}
        onKeyDown={(event) => {
          if (open && event.key === 'Escape') {
            event.stopPropagation();
            setOpen(false);
          }
        }}
        aria-label={t('storage.extraQuota', { count: providers.length })}
        className="rounded-full border border-line-strong px-1.5 text-[10px] focus-visible:outline-2 focus-visible:outline-accent"
        onClick={() => setOpen((previous) => !previous)}
      >{`+${providers.length}`}</button>
      {open && (
        <ul
          id="hs-extra-quota"
          className="absolute start-0 top-full z-50 mt-1 min-w-48 rounded-md border border-line bg-panel p-2 text-xs shadow-lg"
        >
          {providers.map((provider) => {
            const windows = quota.data?.filter((win) => win.providerId === provider.id) ?? [];
            return (
              <li key={provider.id} className="py-1">
                <span className="font-medium">{provider.label}</span>
                <ul className="text-muted">
                  {windows.map((win) => {
                    const sample = formatQuota(win, { locale });
                    return (
                      <li key={`${win.bucket}:${win.window}`}>
                        {win.window} · {sample.label}
                      </li>
                    );
                  })}
                  {!windows.length && <li>{t('quota.unavailable')}</li>}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
