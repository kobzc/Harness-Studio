import type { PromptLabEntry } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runButton } from './RunDetails';

export function PromptLab() {
  const projectId = useUiStore((state) => state.activeProjectId);
  if (!projectId) return null;
  return <PromptWorkspace key={projectId} projectId={projectId} />;
}

function PromptWorkspace({ projectId }: { projectId: string }) {
  const { t } = useT();
  const client = useQueryClient();
  const id = useId();
  const ready = useUiStore((state) => state.coreStatus.state === 'ready');
  const [selected, select] = useState<PromptLabEntry | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [precision, setPrecision] = useState(false);
  const cacheKey = ['prompt-lab', projectId];
  const entries = useQuery({
    queryKey: cacheKey,
    enabled: ready,
    queryFn: () => coreCall('promptLab.list', { projectId }),
  });
  const save = useMutation({
    mutationFn: () => coreCall('promptLab.save', { projectId, id: selected?.id, title, body }),
    onSuccess: (entry) => {
      select(entry);
      setTitle(entry.title);
      setBody(entry.body);
      void client.invalidateQueries({ queryKey: cacheKey });
    },
  });
  const preview = useMutation({
    mutationFn: () => coreCall('prompt.preflight', { text: body, precision }),
  });
  const copy = useMutation({ mutationFn: (text: string) => navigator.clipboard.writeText(text) });
  const error = entries.error ?? save.error ?? preview.error ?? copy.error;
  const reset = (entry: PromptLabEntry | null) => {
    select(entry);
    setTitle(entry?.title ?? '');
    setBody(entry?.body ?? '');
    preview.reset();
    copy.reset();
  };
  return (
    <section className="mx-auto max-w-4xl space-y-4 p-6 text-xs">
      <h2 className="font-head text-base font-semibold">{t('workspace.tab.prompt-lab')}</h2>
      <div className="grid gap-4 @2xl:grid-cols-[minmax(10rem,1fr)_3fr]">
        <div className="space-y-2">
          <button className={runButton} type="button" onClick={() => reset(null)}>
            {t('next.promptNew')}
          </button>
          <ul className="max-h-56 space-y-1 overflow-auto">
            {entries.data?.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className={runButton}
                  aria-pressed={selected?.id === entry.id}
                  onClick={() => reset(entry)}
                >
                  {entry.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-2">
          <label className="block" htmlFor={`${id}-title`}>
            {t('next.promptTitle')}
          </label>
          <input
            id={`${id}-title`}
            className="w-full rounded border border-line bg-ground p-2"
            value={title}
            maxLength={100}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
          <label className="block" htmlFor={id}>
            {t('next.promptText')}
          </label>
          <textarea
            id={id}
            rows={8}
            className="w-full rounded border border-line bg-ground p-2"
            maxLength={10000}
            value={body}
            onChange={(event) => {
              setBody(event.currentTarget.value);
              preview.reset();
            }}
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={precision}
              onChange={(event) => {
                setPrecision(event.currentTarget.checked);
                preview.reset();
              }}
            />
            {t('next.precision')}
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              className={runButton}
              type="button"
              disabled={!ready || !body.trim() || preview.isPending}
              onClick={() => preview.mutate()}
            >
              {t('next.preflight')}
            </button>
            <button
              className={runButton}
              type="button"
              disabled={!ready || !title.trim() || !body.trim() || save.isPending}
              onClick={() => save.mutate()}
            >
              {t('intel.save')}
            </button>
          </div>
          {preview.data && (
            <div className="space-y-2 rounded border border-line p-2">
              <p role="status">
                {t('intel.contextSize', { count: preview.data.characters })} / {preview.data.limit}
              </p>
              {!preview.data.fits && <p className="text-warn">{t('next.promptOverflow')}</p>}
              {preview.data.redacted && <p className="text-muted">{t('next.promptRedacted')}</p>}
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-code">
                {preview.data.text}
              </pre>
              <button
                type="button"
                className={runButton}
                disabled={!preview.data.fits || copy.isPending}
                onClick={() => {
                  if (preview.data) copy.mutate(preview.data.text);
                }}
              >
                {t('next.copyPrompt')}
              </button>
              {copy.isSuccess && <p role="status">{t('next.copied')}</p>}
            </div>
          )}
          {error && (
            <p role="alert" className="text-crit">
              {coreErrorInfo(error).message}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
