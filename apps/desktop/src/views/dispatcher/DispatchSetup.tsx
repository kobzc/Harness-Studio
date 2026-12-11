import type {
  DispatchSetupProfile,
  DispatchTarget,
  ProviderId,
  DispatchSetup as Setup,
} from '@hs/protocol';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { PROJECTS_KEY } from '../../lib/projects';
import { ProviderLogin } from '../runs/ProviderLogin';
import { runButton } from '../runs/RunDetails';

const preferredSetupOrder: ProviderId[] = ['codex', 'claude', 'antigravity'];

export function DispatchSetup({
  projectId,
  setup,
  onTarget,
}: {
  projectId: string;
  setup: Setup;
  onTarget: (target: DispatchTarget) => void;
}) {
  const { t } = useT();
  const client = useQueryClient();
  const [chosen, setChosen] = useState<ProviderId[]>([]);
  const invalidated = () => client.invalidateQueries({ queryKey: ['dispatch', projectId] });
  const discover = useMutation({
    mutationFn: (provider: ProviderId) => coreCall('providers.discover', { provider }),
    onSuccess: async () => {
      await Promise.all([
        invalidated(),
        client.invalidateQueries({ queryKey: ['provider-connections'] }),
      ]);
    },
  });
  const apply = useMutation({
    mutationFn: (profiles: DispatchSetupProfile[]) =>
      coreCall('dispatch.setup.apply', {
        projectId,
        baseVersion: setup.policyVersion,
        providers: profiles.map(({ target }) => target.provider),
      }),
    onSuccess: async (_, profiles) => {
      setChosen([]);
      await Promise.all([
        invalidated(),
        client.invalidateQueries({ queryKey: ['routing', projectId] }),
        client.invalidateQueries({ queryKey: PROJECTS_KEY }),
      ]);
      if (profiles[0]) onTarget(profiles[0].target);
    },
    onError: () => {
      void invalidated();
    },
  });
  const initializeGit = useMutation({
    mutationFn: () => coreCall('dispatch.setup.initializeGit', { projectId }),
    onSuccess: async () => {
      await Promise.all([invalidated(), client.invalidateQueries({ queryKey: ['git'] })]);
    },
  });
  if (!Array.isArray(setup.profiles)) return null;
  const profiles = [...setup.profiles].sort(
    (a, b) =>
      preferredSetupOrder.indexOf(a.target.provider) -
      preferredSetupOrder.indexOf(b.target.provider),
  );
  const selection = profiles.filter(
    ({ target, canConfigure, configured }) =>
      canConfigure && !configured && chosen.includes(target.provider),
  );
  const pending = discover.isPending || apply.isPending || initializeGit.isPending;
  const error = discover.error ?? apply.error ?? initializeGit.error;
  const firstUse = setup.source !== 'saved' || !profiles.some(({ configured }) => configured);

  return (
    <details
      data-testid="dispatch-setup"
      className="border-b border-line px-3 py-2 text-xs"
      open={firstUse || setup.baseline !== 'ready' ? true : undefined}
    >
      <summary className="cursor-pointer font-medium text-fg">
        {t('dispatcher.setup.title')}
      </summary>
      <div className="mt-2 space-y-2">
        {setup.baseline !== 'ready' && (
          <div className="space-y-1.5 rounded-md border border-line bg-ground/40 p-2">
            <p className="text-muted">{t(`dispatcher.setup.git.${setup.baseline}`)}</p>
            {(setup.baseline === 'missing' || setup.baseline === 'unborn') && (
              <button
                className={runButton}
                type="button"
                disabled={pending}
                onClick={() => initializeGit.mutate()}
              >
                {t('dispatcher.setup.initializeGit')}
              </button>
            )}
          </div>
        )}
        {setup.source === 'file' ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-muted">{t('dispatcher.setup.file')}</p>
            <button
              type="button"
              className={runButton}
              disabled={pending}
              onClick={() => apply.mutate([])}
            >
              {t('dispatcher.setup.import')}
            </button>
          </div>
        ) : (
          <>
            <p className="text-muted">
              {t(firstUse ? 'dispatcher.setup.firstUse' : 'dispatcher.setup.addProfiles')}
            </p>
            <ul className="divide-y divide-line">
              {profiles.map(({ target, connection, plan, canConfigure, configured }) => {
                const provider = target.provider;
                const name = formatProviderName(provider);
                const status =
                  connection.state === 'connected' && connection.auth !== 'subscription'
                    ? 'dispatcher.setup.subscription'
                    : connection.state === 'connected' && !canConfigure
                      ? 'dispatcher.setup.profileUnsupported'
                      : (`ops.connection.${connection.state}` as const);
                return (
                  <li key={provider} className="space-y-1 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                      <label className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          className="accent-accent"
                          checked={configured || (canConfigure && chosen.includes(provider))}
                          disabled={configured || !canConfigure || pending}
                          onChange={(event) =>
                            setChosen((previous) =>
                              event.target.checked
                                ? [...previous, provider]
                                : previous.filter((id) => id !== provider),
                            )
                          }
                        />
                        <span className="font-medium text-fg">{name}</span>
                        <span className="break-all text-muted">
                          {target.model} · {target.effort}
                        </span>
                      </label>
                      <button
                        type="button"
                        className={runButton}
                        disabled={pending}
                        onClick={() => discover.mutate(provider)}
                      >
                        {t('ops.discover', { provider: name })}
                      </button>
                    </div>
                    <p className="text-muted">
                      {t(status)}
                      {plan && ` · ${t('ops.plan', { plan })}`}
                      {connection.version && ` · ${connection.version}`}
                    </p>
                    {connection.state === 'not_installed' && (
                      <p className="text-muted">{t('intel.installCli')}</p>
                    )}
                    {connection.state === 'unavailable' && (
                      <p className="text-muted">{t('dispatcher.setup.retry')}</p>
                    )}
                    {connection.state === 'sign_in_required' &&
                      (provider === 'antigravity' ? (
                        <p className="text-muted">{t('dispatcher.setup.agySignIn')}</p>
                      ) : (
                        <ProviderLogin provider={provider} ready={!pending} />
                      ))}
                    {connection.auth === 'api_key' && provider !== 'antigravity' && (
                      <ProviderLogin provider={provider} ready={!pending} />
                    )}
                    {configured && (
                      <button
                        type="button"
                        className={runButton}
                        disabled={pending}
                        onClick={() => onTarget(target)}
                      >
                        {t('dispatcher.setup.select', { provider: name })}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {(firstUse || profiles.some(({ configured }) => !configured)) && (
              <button
                type="button"
                className={runButton}
                disabled={pending || selection.length === 0}
                onClick={() => apply.mutate(selection)}
              >
                {t('dispatcher.setup.apply')}
              </button>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-crit">
            {coreErrorInfo(error).message}
          </p>
        )}
        {apply.isSuccess && (
          <p role="status" className="text-muted">
            {t('dispatcher.setup.saved')}
          </p>
        )}
      </div>
    </details>
  );
}
