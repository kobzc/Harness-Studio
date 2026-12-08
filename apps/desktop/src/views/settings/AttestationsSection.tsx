import type { AttestationRow } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AttestationCard, type AttestationTogglePayload } from '../../components/AttestationCard';
import { coreCall } from '../../lib/core';
import { useUiStore } from '../../store/ui';

/** Billing-safety attestations (moved here from the removed Overview so they stay reachable). */
export function AttestationsSection() {
  const queryClient = useQueryClient();
  const isCoreReady = useUiStore((s) => s.coreStatus.state === 'ready');
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const attestationsQuery = useQuery<AttestationRow[]>({
    queryKey: ['attestations'],
    queryFn: () => coreCall('attestations.list', {}),
    enabled: isCoreReady,
  });

  const setAttestation = useMutation({
    mutationFn: (payload: AttestationTogglePayload) => coreCall('attestations.set', payload),
    onMutate: (payload) => setPendingKey(`${payload.provider}:${payload.name}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attestations'] });
    },
    onSettled: () => setPendingKey(null),
  });

  return (
    <AttestationCard
      attestations={attestationsQuery.data ?? []}
      isLoading={attestationsQuery.isLoading}
      disabled={!isCoreReady}
      pendingKey={pendingKey}
      onToggle={(payload) => setAttestation.mutate(payload)}
    />
  );
}
