import type { ProviderId } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { runButton } from './RunDetails';

export function ProviderLogin({ provider, ready }: { provider: ProviderId; ready: boolean }) {
  const { t } = useT();
  const client = useQueryClient();
  const queryKey = ['native-login', provider];
  const status = useQuery({
    queryKey,
    enabled: ready,
    queryFn: () => coreCall('providers.loginStatus', { provider }),
    refetchInterval: (query) => (query.state.data === 'running' ? 1000 : false),
  });
  const begin = useMutation({
    mutationFn: () => coreCall('providers.login', { provider }),
    onSuccess: (value) => client.setQueryData(queryKey, value),
  });
  const cancel = useMutation({
    mutationFn: () => coreCall('providers.loginCancel', { provider }),
    onSuccess: (value) => client.setQueryData(queryKey, value),
  });
  useEffect(() => {
    if (status.data !== 'complete') return;
    void coreCall('providers.discover', { provider })
      .then(() => {
        void client.invalidateQueries({ queryKey: ['provider-connections'] });
        void client.invalidateQueries({ queryKey: ['catalog-status'] });
        void client.invalidateQueries({ queryKey: ['dispatch'] });
        void client.invalidateQueries({ queryKey: ['direct', 'providers'] });
      })
      .catch(() => undefined);
  }, [provider, client, status.data]);
  const error = begin.error ?? cancel.error;
  const running = status.data === 'running';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        className={runButton}
        type="button"
        disabled={!ready || begin.isPending || cancel.isPending}
        onClick={() => (running ? cancel.mutate() : begin.mutate())}
      >
        {t(running ? 'next.loginCancel' : 'next.loginStart')}
      </button>
      {status.data && status.data !== 'idle' && (
        <span role="status">{t(`next.login.${status.data}`)}</span>
      )}
      {error && (
        <span role="alert" className="text-crit">
          {coreErrorInfo(error).message}
        </span>
      )}
    </div>
  );
}
