import { TASK_CLASSES, type Task, type TaskClass } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, Check, FileText } from 'lucide-react';
import { useState } from 'react';
import { StudioDialog } from '../../components/StudioDialog';
import { useT } from '../../i18n';
import { coreCall } from '../../lib/core';
import { FsError, fsListFiles, fsReadFile, fsWriteFile } from '../../lib/fs';
import { useActiveProject } from '../../lib/projects';
import { useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { navigateToView } from '../../workspace/navigation';
import { fileTab } from '../explorer/tabs';
import { runButton } from '../runs/RunDetails';
import {
  blank,
  compilePlan,
  parseSpec,
  renderSpec,
  type Spec,
  sections,
  specPath,
  validSteps,
} from './spec';

export function SpecBuilder({
  projectId,
  tasks,
  select,
}: {
  projectId: string;
  tasks: Task[];
  select: (id: string) => void;
}) {
  const [open, setOpen] = useState<boolean>();
  const { t } = useT();
  const project = useActiveProject();
  return (
    <section className="rounded-xl border border-line bg-panel p-4">
      <button
        type="button"
        className="flex w-full items-center gap-3 text-left font-head text-base font-semibold"
        aria-expanded={!!open}
        onClick={() => setOpen(!open)}
      >
        <BookOpenCheck className="text-accent" size={21} />
        {t('sdd.start')}
        <span className="ml-auto text-xs text-muted">{specPath}</span>
      </button>
      {project?.id === projectId && (
        <div hidden={!open}>
          {open !== undefined && (
            <Editor root={project.rootPath} projectId={projectId} tasks={tasks} select={select} />
          )}
        </div>
      )}
    </section>
  );
}

function Editor({
  root,
  projectId,
  tasks,
  select,
}: {
  root: string;
  projectId: string;
  tasks: Task[];
  select: (id: string) => void;
}) {
  const { t } = useT();
  const client = useQueryClient();
  const [step, setStep] = useState(0);
  const [draft, update] = useState<Spec>();
  const [review, setReview] = useState(false);
  const [hash, setHash] = useState<string | null>();
  const approvedKey = `hs.sdd.approved.${projectId}`;
  const [approval, approve] = useState(() => localStorage.getItem(approvedKey));
  const file = useQuery({
    queryKey: ['spec-file', projectId],
    staleTime: Infinity,
    refetchOnMount: 'always',
    retry: false,
    queryFn: async () => {
      try {
        const current = await fsReadFile(root, specPath);
        const spec =
          current.content && !current.truncated && !current.lossy && parseSpec(current.content);
        if (!spec || !current.hash) throw new Error(t('sdd.format'));
        return { spec, hash: current.hash };
      } catch (error) {
        if (error instanceof FsError && error.code === 'E_NOT_FOUND')
          return { spec: blank, hash: null };
        throw error;
      }
    },
  });
  const docs = useQuery({
    queryKey: ['spec-context', projectId],
    queryFn: () => fsListFiles(root),
  });
  const spec = draft ?? file.data?.spec ?? blank;
  const revision = hash === undefined ? file.data?.hash : hash;
  const ready = !!revision && approval === revision && !draft;
  const text = renderSpec(spec, (key) => t(`sdd.${key}`));
  const ref = `${specPath}@${revision}`;
  const linked = tasks.find((task) => task.specRef === ref);
  const save = useMutation({
    mutationFn: async (accept: boolean) => {
      if (!file.data || !parseSpec(text) || revision === undefined)
        throw new Error(t('sdd.format'));
      const saved = await fsWriteFile(root, specPath, text, revision);
      client.setQueryData(['spec-file', projectId], { spec, hash: saved.hash });
      setHash(undefined);
      update(undefined);
      if (accept) localStorage.setItem(approvedKey, saved.hash);
      else localStorage.removeItem(approvedKey);
      approve(accept ? saved.hash : null);
      setReview(false);
      void client.invalidateQueries({ queryKey: ['spec-context', projectId] });
    },
  });
  const action = useMutation({
    mutationFn: async (kind: 'task' | 'draft') => {
      if (
        !ready ||
        useUiStore.getState().activeProjectId !== projectId ||
        (await fsReadFile(root, specPath)).hash !== revision
      )
        throw new Error(t('sdd.stale'));
      if (kind === 'draft') {
        await coreCall('drafts.import', {
          projectId,
          text: `${t('sdd.ask', { file: specPath })}\n${spec.name} · ${ref}`,
        });
        if (useUiStore.getState().activeProjectId !== projectId) return;
        await client.invalidateQueries({ queryKey: ['drafts', projectId] });
        useLayoutStore.getState().setDispatcherMode('orchestrator');
        navigateToView('dispatcher');
        return;
      }
      const task =
        (await coreCall('tasks.list', { projectId })).find((row) => row.specRef === ref) ??
        (await coreCall('tasks.create', {
          projectId,
          title: spec.name,
          specRef: ref,
          class: spec.level,
        }));
      const plan = await coreCall('taskPlan.get', { projectId, taskId: task.id });
      if (plan.revision === 0)
        await coreCall('taskPlan.save', {
          projectId,
          taskId: task.id,
          revision: 0,
          steps: compilePlan(spec),
        });
      await client.invalidateQueries({ queryKey: ['tasks', projectId] });
      select(task.id);
    },
  });
  const key = sections[step] ?? 'name';
  const count = sections.filter((k) => spec[k].trim()).length;
  const error = file.error ?? save.error ?? action.error;
  const openFile = (path: string) => useLayoutStore.getState().openTab(fileTab(path));
  return (
    <div className="mt-4 space-y-3 text-sm">
      {error && (
        <p role="alert" className="text-crit">
          {error.message}
        </p>
      )}
      {file.isLoading && <progress className="w-full" />}
      {file.error && (
        <button type="button" className={runButton} onClick={() => openFile(specPath)}>
          {t('zero.open')}
        </button>
      )}
      {file.data && (
        <fieldset
          className="min-w-0 space-y-4"
          disabled={save.isPending || action.isPending || file.isFetching}
        >
          <div className="flex items-center gap-2">
            {sections.map((item, index) => (
              <button
                type="button"
                key={item}
                onClick={() => setStep(index)}
                aria-current={index === step ? 'step' : undefined}
                title={t(`sdd.${item}`)}
                aria-label={t(`sdd.${item}`)}
                className="flex h-8 flex-1 items-center justify-center rounded-md border border-line bg-ground font-code text-xs aria-[current=step]:border-accent aria-[current=step]:text-accent"
              >
                {spec[item].trim() ? <Check size={15} className="text-ok" /> : index + 1}
              </button>
            ))}
          </div>
          <label className="grid gap-2 font-semibold">
            {t(`sdd.${key}`)}
            <textarea
              className="w-full rounded-lg border border-line-strong bg-ground p-3 font-normal"
              rows={key === 'name' ? 2 : 5}
              value={spec[key]}
              maxLength={key === 'name' ? 120 : 5000}
              onChange={(event) => {
                setHash(revision);
                update({ ...spec, [key]: event.currentTarget.value });
              }}
            />
          </label>
          {key === 'steps' && !validSteps(spec) && (
            <p className="text-xs text-muted">{t('sdd.invalid')}</p>
          )}
          <details>
            <summary className="cursor-pointer text-xs text-muted">{t('sdd.context')}</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {docs.data
                ?.filter((e) => !e.isDir && /\.md$/i.test(e.path))
                .slice(0, 12)
                .map((e) => (
                  <button
                    type="button"
                    className={runButton}
                    key={e.path}
                    onClick={() => openFile(e.path)}
                  >
                    <FileText className="mr-1 inline" size={13} />
                    {e.path}
                  </button>
                ))}
            </div>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={runButton}
              disabled={!step}
              onClick={() => setStep(step - 1)}
            >
              {t('sdd.prev')}
            </button>
            {step < sections.length - 1 && (
              <button type="button" className={runButton} onClick={() => setStep(step + 1)}>
                {t('sdd.next')}
              </button>
            )}
            <select
              aria-label={t('dispatcher.preview.class')}
              className="rounded border border-line bg-ground p-1.5"
              value={spec.level}
              onChange={(e) => {
                setHash(revision);
                update({ ...spec, level: e.currentTarget.value as TaskClass });
              }}
            >
              {TASK_CLASSES.map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
            <button type="button" className={runButton} onClick={() => navigateToView('routing')}>
              {t('nav.routing')}
            </button>
            <button
              type="button"
              className={runButton}
              disabled={!draft}
              onClick={() => save.mutate(false)}
            >
              {t('sdd.draft')}
            </button>
            {!ready && (
              <button
                type="button"
                className="rounded-md bg-accent px-3 py-2 text-xs font-semibold text-accent-fg disabled:opacity-50"
                disabled={count !== sections.length || !validSteps(spec)}
                onClick={() => setReview(true)}
              >
                {t('sdd.review')} ({count}/{sections.length})
              </button>
            )}
          </div>
          {ready && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-ok">
                {t('sdd.ready')} · {revision.slice(0, 8)}
              </span>
              <button type="button" className={runButton} onClick={() => openFile(specPath)}>
                {t('zero.open')}
              </button>
              <button type="button" className={runButton} onClick={() => action.mutate('task')}>
                {t(linked ? 'sdd.reviewTask' : 'sdd.create')}
              </button>
              {spec.level !== 'N0' && (
                <button type="button" className={runButton} onClick={() => action.mutate('draft')}>
                  {t('sdd.send')}
                </button>
              )}
            </div>
          )}
        </fieldset>
      )}
      {review && (
        <StudioDialog title={t('sdd.review')} onClose={() => setReview(false)}>
          <pre className="mb-4 max-h-[44vh] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-ground p-3 text-xs">
            {text}
          </pre>
          <p className="mb-3 text-xs text-muted">{t('sdd.hint')}</p>
          {save.error && (
            <p role="alert" className="text-crit">
              {save.error.message}
            </p>
          )}
          <button
            type="button"
            disabled={save.isPending}
            className={runButton}
            onClick={() => save.mutate(true)}
          >
            {t('sdd.approve')}
          </button>
        </StudioDialog>
      )}
    </div>
  );
}
