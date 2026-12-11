import type { ContextEntry } from '@hs/protocol';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runKey } from './queries';
import { runButton } from './RunDetails';

const kinds = ['note', 'decision', 'dependency', 'evidence'] as const;

export function ContextResources({
  projectId,
  taskId,
  sessionId,
  inventory = false,
}: {
  projectId: string;
  taskId?: string;
  sessionId?: string;
  inventory?: boolean;
}) {
  const { t, fmt } = useT();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<ContextEntry['kind']>('note');
  const [supersedes, setSupersedes] = useState<ContextEntry | null>(null);
  const [days, setDays] = useState<string | null>(null);
  const formId = useId();
  const keys = ['resource-context', projectId];
  const summary = useQuery({
    queryKey: [...keys, 'inventory'],
    enabled: open && ready && inventory,
    queryFn: () => coreCall('context.inventory', { projectId }),
  });
  const entries = useInfiniteQuery({
    queryKey: [...keys, 'entries', taskId, sessionId],
    enabled: open && ready,
    queryFn: ({ pageParam }) =>
      coreCall('context.list', { projectId, taskId, sessionId, before: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.before ?? undefined,
  });
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: keys });
    void client.invalidateQueries({ queryKey: runKey(projectId) });
  };
  const add = useMutation({
    mutationFn: () =>
      coreCall('context.add', {
        projectId,
        taskId: supersedes ? (supersedes.taskId ?? undefined) : taskId,
        sessionId: supersedes ? (supersedes.sessionId ?? undefined) : sessionId,
        supersedes: supersedes?.id,
        kind,
        body,
      }),
    onSuccess: () => {
      setBody('');
      setSupersedes(null);
      invalidate();
    },
  });
  const archive = useMutation({
    mutationFn: (row: ContextEntry) =>
      coreCall(row.archived ? 'context.restore' : 'context.archive', {
        projectId,
        entryId: row.id,
      }),
    onSuccess: invalidate,
  });
  const retention = useMutation({
    mutationFn: () => coreCall('context.retention', { projectId, archiveAfterDays: Number(days) }),
    onSuccess: () => {
      setDays(null);
      invalidate();
    },
  });
  const totals = summary.data;
  const displayBytes = (value: number) =>
    `${fmt.number(value, { notation: 'compact', maximumFractionDigits: 1 })} B`;
  const error = add.error ?? archive.error ?? retention.error ?? summary.error ?? entries.error;
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded-lg border border-line px-3 py-2 text-xs"
    >
      <summary className="cursor-pointer font-medium">
        {t(inventory ? 'intel.resources' : 'intel.memory')}
      </summary>
      {open && (
        <div className="mt-2 space-y-3">
          {totals && (
            <>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-muted">
                <dt>{t('intel.disk')}</dt>
                <dd>{displayBytes(totals.databaseBytes + totals.walBytes)}</dd>
                <dt>{t('intel.rss')}</dt>
                <dd>{displayBytes(totals.coreRssBytes)}</dd>
                <dt>{t('intel.contextDisk')}</dt>
                <dd>{displayBytes(totals.projectContextBytes)}</dd>
                <dt>{t('intel.archiveDisk')}</dt>
                <dd>{displayBytes(totals.projectArchiveBytes)}</dd>
                <dt>{t('intel.providerCache')}</dt>
                <dd>{t('ops.unavailable')}</dd>
              </dl>
              {totals.alerts.database !== 'normal' && (
                <p className="text-crit" role="status">
                  {t(`intel.storage.${totals.alerts.database}`, { resource: t('intel.disk') })}
                </p>
              )}
              {totals.alerts.projectContext !== 'normal' && (
                <p className="text-crit" role="status">
                  {t(`intel.storage.${totals.alerts.projectContext}`, {
                    resource: t('intel.contextDisk'),
                  })}
                </p>
              )}
              {totals.retentionPreview.eligible > 0 && (
                <p className="text-muted">
                  {t('intel.retentionPreview', {
                    count: totals.retentionPreview.eligible,
                    before: displayBytes(totals.retentionPreview.originalBytes),
                    after: displayBytes(totals.retentionPreview.archivedBytes),
                  })}
                  {totals.retentionPreview.limited ? ` ${t('intel.retentionLimited')}` : ''}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor={`${formId}-days`}>{t('intel.retention')}</label>
                <input
                  id={`${formId}-days`}
                  value={days ?? totals.archiveAfterDays}
                  type="number"
                  min={1}
                  max={3650}
                  className="w-20 rounded border border-line bg-ground p-1"
                  onChange={(event) => setDays(event.currentTarget.value)}
                />
                <button
                  type="button"
                  className={runButton}
                  disabled={
                    retention.isPending ||
                    !Number.isInteger(Number(days)) ||
                    Number(days) < 1 ||
                    Number(days) > 3650
                  }
                  onClick={() => retention.mutate()}
                >
                  {t('intel.save')}
                </button>
              </div>
            </>
          )}
          <div className="space-y-2">
            <label className="block" htmlFor={formId}>
              {t(supersedes ? 'intel.revise' : 'intel.record')}
            </label>
            <textarea
              id={formId}
              className="w-full rounded border border-line bg-ground p-2"
              rows={2}
              maxLength={4000}
              value={body}
              onChange={(event) => setBody(event.currentTarget.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t('intel.kind')}
                className="rounded border border-line bg-ground p-1"
                value={kind}
                disabled={supersedes !== null}
                onChange={(event) => setKind(event.currentTarget.value as ContextEntry['kind'])}
              >
                {kinds.map((item) => (
                  <option key={item} value={item}>
                    {t(`intel.kind.${item}`)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={runButton}
                disabled={!ready || !body.trim() || add.isPending}
                onClick={() => add.mutate()}
              >
                {t('intel.save')}
              </button>
              {supersedes && (
                <button
                  type="button"
                  className={runButton}
                  onClick={() => {
                    setSupersedes(null);
                    setBody('');
                  }}
                >
                  {t('intel.cancel')}
                </button>
              )}
            </div>
          </div>
          {error && (
            <p role="alert" className="text-crit">
              {coreErrorInfo(error).message}
            </p>
          )}
          <ul className="divide-y divide-line">
            {entries.data?.pages
              .flatMap((page) => page.rows)
              .map((row) => (
                <li key={row.id} className="space-y-1 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{t(`intel.kind.${row.kind}`)}</strong>
                    <span className="text-muted">
                      {new Date(row.createdAt).toLocaleDateString()} ·{' '}
                      {displayBytes(row.storedBytes)}
                    </span>
                    {(row.taskId || row.sessionId) && (
                      <span className="break-all font-code text-muted">
                        {row.sessionId ?? row.taskId}
                      </span>
                    )}
                    {row.superseded ? (
                      <span>{t('intel.superseded')}</span>
                    ) : (
                      row.body && (
                        <button
                          type="button"
                          className={runButton}
                          disabled={add.isPending}
                          onClick={() => {
                            setSupersedes(row);
                            setKind(row.kind);
                            setBody(row.body ?? '');
                            document.getElementById(formId)?.focus();
                          }}
                        >
                          {t('intel.revise')}
                        </button>
                      )
                    )}
                    {(row.archived || row.canArchive) && (
                      <button
                        type="button"
                        className={runButton}
                        disabled={archive.isPending}
                        onClick={() => archive.mutate(row)}
                      >
                        {t(row.archived ? 'intel.restore' : 'intel.archive')}
                      </button>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap break-words">
                    {row.body ?? t('intel.archived')}
                  </p>
                </li>
              ))}
          </ul>
          {entries.hasNextPage && (
            <button
              type="button"
              className={runButton}
              disabled={entries.isFetchingNextPage}
              onClick={() => void entries.fetchNextPage()}
            >
              {t('runs.moreEvents')}
            </button>
          )}
        </div>
      )}
    </details>
  );
}

export function IsolatedDraft({
  projectId,
  taskId,
  runId,
}: {
  projectId: string;
  taskId: string;
  runId?: string;
}) {
  const { t } = useT();
  const ready = useUiStore((s) => s.coreStatus.state === 'ready');
  const draft = useMutation({
    mutationFn: () =>
      runId
        ? coreCall('workspace.adoptRun', { projectId, runId })
        : coreCall('workspace.draft', { projectId, taskId }),
  });
  const review = useMutation({
    mutationFn: (draftId: string) => coreCall('workspace.review', { projectId, draftId }),
  });
  const publish = useMutation({
    mutationFn: ({ draftId, digest }: { draftId: string; digest: string }) =>
      coreCall('workspace.publish', { projectId, draftId, digest }),
  });
  const error = draft.error ?? review.error ?? publish.error;
  const reviewed = review.data;
  return (
    <details className="rounded-lg border border-line px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium">{t('intel.isolatedWrite')}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-muted">{t('intel.writeHelp')}</p>
        {!draft.data && (
          <button
            type="button"
            className={runButton}
            disabled={!ready || draft.isPending}
            onClick={() => draft.mutate()}
          >
            {t('intel.createDraft')}
          </button>
        )}
        {draft.data && (
          <>
            <p className="break-all font-code" data-testid="isolated-draft-path">
              {draft.data.worktree}
            </p>
            <button
              type="button"
              className={runButton}
              disabled={review.isPending || publish.isPending}
              onClick={() => {
                if (draft.data) {
                  publish.reset();
                  review.mutate(draft.data.id);
                }
              }}
            >
              {t('intel.review')}
            </button>
          </>
        )}
        {reviewed && (
          <>
            <p className="break-all text-muted">
              {reviewed.baseSha.slice(0, 12)} → {reviewed.headSha.slice(0, 12)}
            </p>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-ground p-2 font-code">
              {reviewed.diff}
            </pre>
            {reviewed.published || publish.data?.published ? (
              <p role="status">{reviewed.branch}</p>
            ) : (
              <button
                type="button"
                className={runButton}
                disabled={publish.isPending}
                onClick={() => {
                  if (draft.data)
                    publish.mutate({ draftId: draft.data.id, digest: reviewed.digest });
                }}
              >
                {t('intel.publishReview')}
              </button>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-crit">
            {coreErrorInfo(error).message}
          </p>
        )}
      </div>
    </details>
  );
}
