import type { DispatchTarget, OperationalAttempt, PromptLabEntry, ProviderId } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { fsReadFile, fsSearchFiles } from '../../lib/fs';
import { useActiveProject } from '../../lib/projects';
import { useUiStore } from '../../store/ui';
import { ResumePicker } from '../dispatcher/ResumePicker';
import { TargetPicker } from '../dispatcher/TargetPicker';
import { OperationalHistory, OperationalLaunch } from './OperationalRuns';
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
  const project = useActiveProject();
  const ready = useUiStore((state) => state.coreStatus.state === 'ready');
  const [selected, select] = useState<PromptLabEntry | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [precision, setPrecision] = useState(false);
  const [fileQuery, setFileQuery] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [provider, setProvider] = useState<ProviderId>('codex');
  const [target, setTarget] = useState<DispatchTarget | null>(null);
  const [resumeRun, setResumeRun] = useState<OperationalAttempt | null>(null);
  const [runTask, setRunTask] = useState<string | null>(null);
  const rootPath = project?.id === projectId ? project.rootPath : null;
  const search = useQuery({
    queryKey: ['prompt-lab-files', rootPath, fileQuery],
    queryFn: () => fsSearchFiles(rootPath ?? '', fileQuery.trim(), 12),
    enabled: Boolean(rootPath && fileQuery.trim().length >= 2),
  });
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
    mutationFn: async () => {
      if (files.length && !rootPath) throw new Error(t('gemini.contextRead'));
      const sources = await Promise.all(
        files.map(async (path) => {
          const file = await fsReadFile(rootPath ?? '', path, 4800);
          if (file.content === null || file.binary || file.lossy || file.truncated) {
            throw new Error(`${t('gemini.contextRead')} ${path}`);
          }
          return `--- ${path} ---\n${file.content}`;
        }),
      );
      return coreCall('prompt.preflight', { text: [body, ...sources].join('\n\n'), precision });
    },
  });
  const copy = useMutation({ mutationFn: (text: string) => navigator.clipboard.writeText(text) });
  const error = entries.error ?? save.error ?? preview.error ?? copy.error;
  const reset = (entry: PromptLabEntry | null) => {
    select(entry);
    setTitle(entry?.title ?? '');
    setBody(entry?.body ?? '');
    preview.reset();
    copy.reset();
    setFiles([]);
    setFileQuery('');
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
          <details className="rounded border border-line p-2">
            <summary className="cursor-pointer">{t('gemini.contextFiles')}</summary>
            <input
              type="search"
              className="mt-2 w-full rounded border border-line bg-ground p-2"
              aria-label={t('gemini.searchFiles')}
              value={fileQuery}
              onChange={(e) => setFileQuery(e.currentTarget.value)}
            />
            <ul className="mt-2 space-y-1">
              {files.map((path) => (
                <li key={path} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-all">{path}</span>
                  <button
                    className={runButton}
                    type="button"
                    onClick={() => {
                      setFiles(files.filter((item) => item !== path));
                      preview.reset();
                    }}
                  >
                    {t('gemini.removeFile')}
                  </button>
                </li>
              ))}
              {search.data
                ?.filter(
                  ({ path }) =>
                    !files.includes(path) &&
                    !/(?:^|[\\/])(?:\.env(?:\.|$)|\.git[\\/]|id_rsa|id_ed25519)|\.(?:pem|pfx|p12|key)$/i.test(
                      path,
                    ),
                )
                .map(({ path }) => (
                  <li key={path}>
                    <button
                      className={runButton}
                      type="button"
                      disabled={files.length >= 6}
                      onClick={() => {
                        setFiles([...files, path]);
                        preview.reset();
                      }}
                    >
                      {path}
                    </button>
                  </li>
                ))}
            </ul>
            {search.error && (
              <p role="alert" className="text-crit">
                {coreErrorInfo(search.error).message}
              </p>
            )}
          </details>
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
              {preview.data.fits && (
                <details className="space-y-2 rounded border border-line p-2">
                  <summary className="cursor-pointer">{t('plan.promptTurn')}</summary>
                  <TargetPicker
                    projectId={projectId}
                    provider={provider}
                    target={target}
                    onProviderChange={(choice) => {
                      setProvider(choice);
                      setTarget(null);
                      setResumeRun(null);
                    }}
                    onTargetChange={setTarget}
                  />
                  <ResumePicker
                    projectId={projectId}
                    provider={provider}
                    selected={resumeRun}
                    onSelect={setResumeRun}
                  />
                  <OperationalLaunch
                    key={resumeRun?.id ?? 'prompt-lab'}
                    projectId={projectId}
                    target={target}
                    prompt={preview.data.text}
                    resumeRun={resumeRun}
                    readOnly
                    onStarted={(run) => setRunTask(run.taskId)}
                  />
                  {runTask && <OperationalHistory projectId={projectId} taskId={runTask} />}
                </details>
              )}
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
