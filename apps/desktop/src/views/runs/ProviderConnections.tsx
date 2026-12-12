import { PROVIDER_IDS } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { ProviderLogin } from './ProviderLogin';
import { runButton } from './RunDetails';

const onboarding = {
  codex: 'codex login',
  claude: 'claude auth login',
  antigravity: 'agy login',
};

export function ProviderConnections({ compact = false }: { compact?: boolean }) {
  const { t, fmt } = useT();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['provider-connections'],
    enabled: ready,
    queryFn: () => coreCall('providers.connections', {}),
  });
  const probe = useMutation({
    mutationFn: (provider: (typeof PROVIDER_IDS)[number]) =>
      coreCall('providers.discover', { provider }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['provider-connections'] });
      void client.invalidateQueries({ queryKey: ['direct', 'providers'] });
      void client.invalidateQueries({ queryKey: ['dispatch'] });
      void client.invalidateQueries({ queryKey: ['recommendation'] });
      void client.invalidateQueries({ queryKey: ['catalog-status'] });
    },
  });
  const connections = Array.isArray(query.data) ? query.data : [];
  if (compact && !connections.some((item) => item.observedAt)) return null;
  return (
    <section
      aria-label={t('ops.connections')}
      className="space-y-2 rounded-lg border border-line bg-panel/50 p-3 text-xs"
    >
      <h3 className="font-head font-semibold text-fg">{t('ops.connections')}</h3>
      {!compact && <p className="text-muted">{t('ops.connectionHelp')}</p>}
      <ul className="divide-y divide-line">
        {PROVIDER_IDS.map((provider) => {
          const row = connections.find((item) => item.provider === provider);
          return (
            <li key={provider} className="space-y-1.5 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  {formatProviderName(provider)}
                  {row?.version && ` · ${row.version}`}
                </p>
                {!compact && (
                  <button
                    type="button"
                    className={runButton}
                    disabled={!ready || probe.isPending}
                    onClick={() => probe.mutate(provider)}
                  >
                    {t('ops.discover', { provider: formatProviderName(provider) })}
                  </button>
                )}
              </div>
              <p className="text-muted">
                {t(`ops.connection.${row?.state ?? 'unchecked'}`)}
                {row?.auth === 'subscription'
                  ? ` · ${t('direct.subscription')}`
                  : ` · ${t('ops.coverageUnverified')}`}
              </p>
              {!!row?.plan && <p className="text-muted">{t('ops.plan', { plan: row.plan })}</p>}
              {!!row?.workspaceName && (
                <p className="break-words text-muted">
                  {t('ops.workspace', { name: row.workspaceName })}
                </p>
              )}
              {row?.accountObserved && !row.stableWorkspaceObserved && (
                <p className="text-muted">{t('ops.identityUnbound')}</p>
              )}
              {row?.state === 'sign_in_required' && (
                <p className="text-muted">
                  {t('ops.signInHelp')} <code>{onboarding[provider]}</code>
                </p>
              )}
              {!compact && row?.state === 'not_installed' && (
                <p className="text-muted">{t('intel.installCli')}</p>
              )}
              {!compact &&
                (row?.state === 'sign_in_required' ||
                  row?.state === 'connected' ||
                  row?.auth === 'api_key') && <ProviderLogin provider={provider} ready={ready} />}
              {!!row?.models.length && !compact && (
                <details>
                  <summary className="cursor-pointer text-fg">{t('ops.models')}</summary>
                  <ul className="space-y-1 py-1 text-muted">
                    {row.models.map((model) => (
                      <li key={model.id}>
                        {model.id} · {model.efforts.join(', ') || t('ops.unavailable')}
                        {model.tier && ` · ${model.tier}`}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {!!row?.quota.length && (
                <ul className="flex flex-wrap gap-2 font-code text-muted">
                  {row.quota.map((quota) => (
                    <li key={`${quota.bucket}-${quota.window}`}>
                      {quota.bucket} · {quota.window} ·
                      {quota.usedPct === null
                        ? t('ops.unavailable')
                        : fmt.percent(quota.usedPct / 100)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {(query.isError || probe.isError) && (
        <p role="alert" className="text-crit">
          {t('ops.readError')}
        </p>
      )}
    </section>
  );
}
