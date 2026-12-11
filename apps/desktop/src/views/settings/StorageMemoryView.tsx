import {
  RETENTION_ACTIONS,
  type RetentionAction,
  STORAGE_CLASSES,
  type StoragePolicy,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { ContextResources } from '../runs/ContextResources';
import { runButton } from '../runs/RunDetails';

const query = ['storage'] as const;
const numericFields = [
  'archiveAfterDays',
  'expireAfterDays',
  'protectReviewDays',
  'globalWarningBytes',
  'globalCriticalBytes',
  'projectWarningBytes',
  'projectCriticalBytes',
  'segmentBytes',
  'recordingBytes',
] as const;
const policyFields = ['automaticArchive', 'allowExpiry'] as const;
const actions = RETENTION_ACTIONS;

export function StorageMemoryView({ projectId }: { projectId: string | null }) {
  const { t, fmt, locale } = useT();
  const ready = useUiStore((state) => state.coreStatus.state === 'ready');
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<RetentionAction>('archive');
  const [selected, setSelected] = useState<string[]>([]);
  const [before, setBefore] = useState<string | undefined>();
  const [policy, setPolicy] = useState<StoragePolicy | null>(null);
  const enabled = ready && open;
  const audit = useQuery({
    queryKey: [...query, 'audit'],
    enabled,
    staleTime: 20_000,
    queryFn: () => coreCall('storage.audit', {}),
  });
  const memory = useQuery({
    queryKey: [...query, 'memory'],
    enabled,
    queryFn: () => coreCall('perf.snapshot', {}),
  });
  const cache = useQuery({
    queryKey: [...query, 'cache'],
    enabled,
    queryFn: () => coreCall('insights.cache', {}),
  });
  const sessions = useQuery({
    queryKey: ['sessions', 'list', projectId],
    enabled: enabled && !!projectId,
    queryFn: () => coreCall('sessions.list', { projectId: projectId ?? undefined }),
  });
  const entries = useQuery({
    queryKey: [...query, 'artifacts', projectId, before],
    enabled,
    queryFn: () => coreCall('storage.artifacts', { projectId: projectId ?? undefined, before }),
  });
  const currentPolicy = useQuery({
    queryKey: [...query, 'policy'],
    enabled,
    queryFn: () => coreCall('storage.policy', {}),
  });
  const maintenance = useQuery({
    queryKey: [...query, 'maintenance'],
    enabled,
    queryFn: () => coreCall('storage.sqlite.maintenancePreview', {}),
  });
  const journal = useQuery({
    queryKey: [...query, 'journal'],
    enabled,
    queryFn: () => coreCall('storage.journal', {}),
  });
  const pressure = useQuery({
    queryKey: [...query, 'pressure'],
    enabled,
    queryFn: () => coreCall('storage.pressure.status', {}),
  });
  const refresh = () => client.invalidateQueries({ queryKey: query });
  const preview = useMutation({
    mutationFn: () => coreCall('storage.archive.preview', { action, ids: selected }),
    onSuccess: (result) =>
      setSelected(
        result.items
          .filter((item) => !item.reasons.length)
          .slice(0, 50)
          .map(({ id }) => id),
      ),
  });
  const apply = useMutation({
    mutationFn: () => {
      if (!preview.data) throw new Error('Missing retention preview');
      return coreCall('storage.retention.execute', {
        action,
        ids: selected,
        digest: preview.data.digest,
      });
    },
    onSuccess: async () => {
      preview.reset();
      setSelected([]);
      await refresh();
    },
  });
  const pin = useMutation({
    mutationFn: (input: { id: string; pinned: boolean }) => coreCall('storage.pin.set', input),
    onSuccess: async () => {
      preview.reset();
      await refresh();
    },
  });
  const decision = useMutation({
    mutationFn: (input: { id: string; protected: boolean }) =>
      coreCall('storage.decision.set', input),
    onSuccess: async () => {
      preview.reset();
      await refresh();
    },
  });
  const save = useMutation({
    mutationFn: (draft: StoragePolicy) => coreCall('storage.policy.set', draft),
    onSuccess: async () => {
      setPolicy(null);
      preview.reset();
      await refresh();
    },
  });
  const compact = useMutation({
    mutationFn: (mode: 'incremental' | 'full') => coreCall('storage.sqlite.maintenance', { mode }),
    onSuccess: refresh,
  });
  const toggle = (id: string) =>
    setSelected((previous) =>
      previous.includes(id) ? previous.filter((v) => v !== id) : [...previous, id],
    );
  const display = (bytes?: number | null) =>
    bytes == null ? t('quota.unavailable') : `${fmt.number(bytes)} B`;
  const draft = policy ?? currentPolicy.data;
  const error =
    audit.error ??
    preview.error ??
    apply.error ??
    pin.error ??
    decision.error ??
    save.error ??
    compact.error;
  const asOf = (at: string) => new Date(at).toLocaleString(locale);
  return (
    <details
      id="storage-memory"
      className="rounded-lg border border-line p-3 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">{t('storage.title')}</summary>
      {open && (
        <div className="mt-3 space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <section className="rounded border border-line p-2" aria-label={t('storage.disk')}>
              <h3 className="font-medium">{t('storage.disk')}</h3>
              <p>{display(audit.data?.physicalTotalBytes)}</p>
              {audit.data && <p className="text-muted">{asOf(audit.data.asOf)}</p>}
            </section>
            <section className="rounded border border-line p-2" aria-label={t('storage.ram')}>
              <h3 className="font-medium">{t('storage.ram')}</h3>
              <dl className="grid grid-cols-[1fr_auto] gap-x-3">
                <dt>{t('intel.rss')}</dt>
                <dd>{display(memory.data?.rssBytes)}</dd>
                <dt>{t('storage.desktopRss')}</dt>
                <dd>{display(memory.data?.desktopRssBytes)}</dd>
                <dt>{t('storage.childrenRss')}</dt>
                <dd>{display(memory.data?.managedChildrenRssBytes)}</dd>
                <dt>{t('storage.privateBytes')}</dt>
                <dd>{display(memory.data?.managedChildrenPrivateBytes)}</dd>
              </dl>
              {memory.data && <p className="text-muted">{asOf(memory.data.at)}</p>}
              <p className="text-muted">
                {t('storage.ramNote', { count: memory.data?.measuredChildren ?? 0 })}
              </p>
            </section>
            <section className="rounded border border-line p-2" aria-label={t('storage.context')}>
              <h3 className="font-medium">{t('storage.context')}</h3>
              <ul>
                {sessions.data
                  ?.filter((s) => s.warmth.contextUsedFraction != null)
                  .slice(0, 4)
                  .map((s) => (
                    <li key={s.id}>
                      {formatProviderName(s.provider)} ·{' '}
                      {fmt.percent(s.warmth.contextUsedFraction ?? 0)}
                    </li>
                  ))}
              </ul>
              {!sessions.data?.some((s) => s.warmth.contextUsedFraction != null) && (
                <p>{t('quota.unavailable')}</p>
              )}
            </section>
            <section className="rounded border border-line p-2" aria-label={t('storage.cache')}>
              <h3 className="font-medium">{t('storage.cache')}</h3>
              <p>
                {cache.data?.hitRatio.state === 'available'
                  ? fmt.percent(cache.data.hitRatio.value)
                  : t('quota.unavailable')}
              </p>
            </section>
          </div>
          {audit.data && (
            <div className="space-y-2">
              <p>
                {t('storage.shared', {
                  bytes: display(audit.data.sharedGlobalBytes),
                  unknown: display(audit.data.unindexedBytes),
                })}
              </p>
              {audit.data.skipped > 0 && (
                <p role="status">{t('storage.skipped', { count: audit.data.skipped })}</p>
              )}
              {audit.data.globalAlert !== 'normal' && (
                <p role="status" className="text-crit">
                  {t(`intel.storage.${audit.data.globalAlert}`, { resource: t('storage.disk') })}
                </p>
              )}
              <details>
                <summary>{t('storage.inventory')}</summary>
                <dl className="grid grid-cols-[1fr_auto] gap-x-4">
                  {STORAGE_CLASSES.map((kind) => (
                    <div className="contents" key={kind}>
                      <dt>{t(`storage.class.${kind}`)}</dt>
                      <dd>{display(audit.data?.categories[kind])}</dd>
                    </div>
                  ))}
                  {audit.data.projects.map((item) => (
                    <div className="contents" key={item.projectId}>
                      <dt>{item.name}</dt>
                      <dd>
                        {display(item.bytes)}{' '}
                        {item.alert !== 'normal' && t(`storage.alert.${item.alert}`)}
                      </dd>
                    </div>
                  ))}
                </dl>
                <ul>
                  {audit.data.sessions.map((item) => (
                    <li key={item.sessionId} className="break-all">
                      {item.sessionId} · {display(item.bytes)}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
          {pressure.data && (
            <p role="status" className="text-crit">
              {t('storage.pressure')} · {pressure.data.code}
            </p>
          )}
          <fieldset className="space-y-2 rounded border border-line p-2">
            <legend>{t('storage.retention')}</legend>
            <p className="text-muted">{t('storage.backup')}</p>
            <label className="flex flex-wrap items-center gap-2">
              {t('storage.action')}
              <select
                className="rounded border border-line bg-ground p-1"
                value={action}
                onChange={(event) => {
                  setAction(event.currentTarget.value as RetentionAction);
                  setSelected([]);
                  preview.reset();
                }}
              >
                {actions.map((item) => (
                  <option key={item} value={item}>
                    {t(`storage.action.${item}`)}
                  </option>
                ))}
              </select>
            </label>
            <ul className="max-h-64 overflow-auto divide-y divide-line">
              {(preview.data?.items ?? entries.data ?? []).map((item) => {
                const blockers =
                  preview.data?.items.find((candidate) => candidate.id === item.id)?.reasons ?? [];
                return (
                  <li key={item.id} className="space-y-1 py-2">
                    <label className="flex gap-2 break-all">
                      <input
                        type="checkbox"
                        checked={selected.includes(item.id)}
                        disabled={
                          apply.isPending ||
                          blockers.length > 0 ||
                          (!selected.includes(item.id) && selected.length >= 50)
                        }
                        onChange={() => {
                          toggle(item.id);
                        }}
                      />
                      <span>
                        {item.name} · {display(item.bytes)} · {t(`storage.state.${item.state}`)}
                      </span>
                    </label>
                    {blockers.length > 0 && (
                      <p className="text-muted">
                        {blockers
                          .map((reason) => t(`storage.reason.${reason}` as Parameters<typeof t>[0]))
                          .join(' · ')}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        className={runButton}
                        disabled={pin.isPending || apply.isPending}
                        onClick={() => pin.mutate({ id: item.id, pinned: !item.pinned })}
                      >
                        {t(item.pinned ? 'storage.unpin' : 'storage.pin')}
                      </button>
                      <button
                        type="button"
                        className={runButton}
                        disabled={decision.isPending || apply.isPending}
                        onClick={() => decision.mutate({ id: item.id, protected: true })}
                      >
                        {t('storage.protectDecision')}
                      </button>
                      <button
                        type="button"
                        className={runButton}
                        disabled={decision.isPending || apply.isPending}
                        onClick={() => decision.mutate({ id: item.id, protected: false })}
                      >
                        {t('storage.releaseDecision')}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {!preview.data && entries.data?.length === 100 && (
              <button
                type="button"
                className={runButton}
                onClick={() => {
                  setSelected([]);
                  setBefore(entries.data?.at(-1)?.id);
                }}
              >
                {t('storage.next')}
              </button>
            )}
            {before && (
              <button
                type="button"
                className={runButton}
                onClick={() => {
                  setSelected([]);
                  setBefore(undefined);
                  preview.reset();
                }}
              >
                {t('storage.first')}
              </button>
            )}
            {preview.data && (
              <p role="status">
                {t('storage.estimate', {
                  before: display(preview.data.beforeBytes),
                  after: display(preview.data.estimatedAfterBytes),
                })}
              </p>
            )}
            <button
              type="button"
              className={runButton}
              disabled={preview.isPending || apply.isPending}
              onClick={() => preview.mutate()}
            >
              {t('storage.preview')}
            </button>
            <button
              type="button"
              className={runButton}
              disabled={!preview.data || !selected.length || preview.isPending || apply.isPending}
              onClick={() => apply.mutate()}
            >
              {t(`storage.action.${action}`)}
            </button>
          </fieldset>
          {draft && (
            <details className="rounded border border-line p-2">
              <summary>{t('storage.policy')}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {numericFields.map((key) => (
                  <label className="flex flex-wrap justify-between gap-2" key={key}>
                    {t(`storage.policy.${key}`)}
                    <input
                      className="w-28 rounded border border-line bg-ground p-1"
                      type="number"
                      min={1}
                      value={draft[key]}
                      onChange={(event) =>
                        setPolicy({ ...draft, [key]: Number(event.currentTarget.value) })
                      }
                    />
                  </label>
                ))}
                {policyFields.map((key) => (
                  <label className="flex gap-2" key={key}>
                    <input
                      type="checkbox"
                      checked={draft[key]}
                      onChange={(event) =>
                        setPolicy({ ...draft, [key]: event.currentTarget.checked })
                      }
                    />
                    {t(`storage.policy.${key}`)}
                  </label>
                ))}
              </div>
              <button
                type="button"
                className={runButton}
                disabled={!policy || save.isPending}
                onClick={() => save.mutate(draft)}
              >
                {t('intel.save')}
              </button>
            </details>
          )}
          {maintenance.data && (
            <fieldset className="space-y-2 rounded border border-line p-2">
              <legend>{t('storage.maintenance')}</legend>
              <p>
                {t('storage.free', {
                  free: display(maintenance.data.freeBytes),
                  required: display(maintenance.data.requiredBytes),
                  recoverable: display(maintenance.data.recoverableBytes),
                })}
              </p>
              <ul>
                {maintenance.data.blockers.map((reason) => (
                  <li key={reason}>{t(`storage.reason.${reason}` as Parameters<typeof t>[0])}</li>
                ))}
              </ul>
              <button
                type="button"
                className={runButton}
                disabled={compact.isPending}
                onClick={() => compact.mutate('incremental')}
              >
                {t('storage.incremental')}
              </button>
              <button
                type="button"
                className={runButton}
                disabled={compact.isPending || maintenance.data.blockers.length > 0}
                onClick={() => compact.mutate('full')}
              >
                {t('storage.vacuum')}
              </button>
            </fieldset>
          )}
          {journal.data && journal.data.length > 0 && (
            <details>
              <summary>{t('storage.journal')}</summary>
              <ul className="max-h-48 overflow-auto">
                {journal.data.map((item) => (
                  <li key={item.id}>
                    {asOf(item.at)} ·{' '}
                    {item.action === 'sqlite_maintenance'
                      ? t('storage.maintenance')
                      : t(`storage.action.${item.action}`)}{' '}
                    · {t(`storage.state.${item.state}`)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {error && (
            <p role="alert" className="text-crit">
              {coreErrorInfo(error).message}
            </p>
          )}
          {projectId && <ContextResources projectId={projectId} />}
        </div>
      )}
    </details>
  );
}
