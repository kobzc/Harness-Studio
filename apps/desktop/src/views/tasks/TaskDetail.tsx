import type { Task, VerifyResult, VerifyStepStatus } from '@hs/protocol';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  SkipForward,
  XCircle,
} from 'lucide-react';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { ReportView } from './ReportView';

export interface VerifyProgressStep {
  stepId: string;
  status: 'running' | VerifyStepStatus;
}

export interface TaskDetailProps {
  projectId: string;
  task: Task;
  verifySteps: VerifyProgressStep[];
  isVerifying: boolean;
  verifyResult: VerifyResult | null;
  verifyError: string | null;
  onRunVerify: (taskId?: string) => void;
}

function StepStatusIcon({ status }: { status: 'running' | VerifyStepStatus }) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />;
    case 'passed':
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />;
    case 'failed':
      return <XCircle className="h-3.5 w-3.5 text-rose-400" />;
    case 'timeout':
      return <Clock className="h-3.5 w-3.5 text-amber-400" />;
    case 'skipped':
      return <SkipForward className="h-3.5 w-3.5 text-slate-400" />;
  }
}

export function VerifyProgressPanel({
  verifySteps,
  verifyResult,
  verifyError,
}: {
  verifySteps: VerifyProgressStep[];
  verifyResult: VerifyResult | null;
  verifyError: string | null;
}) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  if (verifySteps.length === 0 && !verifyResult && !verifyError) {
    return null;
  }

  return (
    <div
      data-testid="verify-progress-panel"
      className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-slate-200">{t('tasks.verifyProgressTitle')}</h4>
        {verifyResult ? (
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${
              verifyResult.status === 'passed'
                ? 'border-emerald-700 bg-emerald-950/60 text-emerald-300'
                : verifyResult.status === 'stale'
                  ? 'border-amber-700 bg-amber-950/60 text-amber-300'
                  : 'border-rose-700 bg-rose-950/60 text-rose-300'
            }`}
          >
            {verifyResult.status}
          </span>
        ) : null}
      </div>

      {verifyError ? <p className="text-xs text-rose-400">{verifyError}</p> : null}

      {verifyResult?.status === 'stale' ? (
        <div className="flex items-center gap-2 rounded border border-amber-700/70 bg-amber-950/50 px-2.5 py-1.5 text-xs text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>{t('tasks.verifyStaleWarning')}</span>
        </div>
      ) : null}

      {verifySteps.length > 0 ? (
        <ul className="space-y-1">
          {verifySteps.map((step) => (
            <li
              key={step.stepId}
              data-testid={`verify-step-${step.stepId}`}
              className="flex items-center justify-between rounded border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5 text-xs"
            >
              <span className="flex items-center gap-2 font-mono text-slate-200">
                <StepStatusIcon status={step.status} />
                {step.stepId}
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                {t(`tasks.verifyStep.${step.status}`)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {verifyResult ? (
        <div className="flex flex-wrap gap-3 pt-1 font-mono text-[11px] text-slate-400">
          <span>SHA: {verifyResult.headSha.slice(0, 7)}</span>
          <span>hash: {verifyResult.treeStateHash.slice(0, 10)}</span>
          {verifyResult.junitTotals ? (
            <span>
              JUnit: {verifyResult.junitTotals.tests}t / {verifyResult.junitTotals.failures}f /{' '}
              {verifyResult.junitTotals.skipped}s
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function TaskDetail({
  projectId,
  task,
  verifySteps,
  isVerifying,
  verifyResult,
  verifyError,
  onRunVerify,
}: TaskDetailProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  return (
    <div data-testid="task-detail" className="space-y-4">
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-100">{task.title}</h2>
              {task.class ? (
                <span className="rounded border border-indigo-700/70 bg-indigo-950/60 px-1.5 py-0.5 font-mono text-[11px] text-indigo-300">
                  {task.class}
                </span>
              ) : null}
              <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                {task.status}
              </span>
            </div>
            <div className="flex flex-wrap gap-3 font-mono text-xs text-slate-400">
              <span>id: {task.id}</span>
              <span>base: {task.baseSha.slice(0, 8)}</span>
              {task.specRef ? <span>spec: {task.specRef}</span> : null}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onRunVerify(task.id)}
            disabled={isVerifying}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
          >
            {isVerifying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {isVerifying ? t('tasks.verifying') : t('tasks.verifyRun')}
          </button>
        </div>

        <VerifyProgressPanel
          verifySteps={verifySteps}
          verifyResult={verifyResult}
          verifyError={verifyError}
        />

        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-slate-300">
            {t('tasks.baselineTitle')} ({task.baselineChanges.length})
          </h3>
          {task.baselineChanges.length === 0 ? (
            <p className="text-xs text-slate-500">{t('tasks.baselineEmpty')}</p>
          ) : (
            <ul className="space-y-1">
              {task.baselineChanges.map((change) => (
                <li
                  key={`${change.kind}:${change.path}`}
                  className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/50 px-2.5 py-1 font-mono text-xs text-slate-300"
                >
                  <span>{change.path}</span>
                  <span className="text-[11px] text-slate-400">
                    {change.kind} {change.added !== null ? `+${change.added}` : ''}{' '}
                    {change.removed !== null ? `-${change.removed}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <ReportView
        key={`${projectId}:${task.id}`}
        projectId={projectId}
        taskId={task.id}
        baseRef={task.baseSha !== 'UNBORN' ? task.baseSha : null}
      />
    </div>
  );
}
