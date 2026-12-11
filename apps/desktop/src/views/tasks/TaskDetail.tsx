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
import { useT } from '../../i18n';
import { ContextResources, IsolatedDraft } from '../runs/ContextResources';
import { FixtureControls } from '../runs/FixtureControls';
import { OperationalHistory } from '../runs/OperationalRuns';
import { ReportView } from './ReportView';
import { TaskPlanView } from './TaskPlanView';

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
      return <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />;
    case 'passed':
      return <CheckCircle2 className="h-3.5 w-3.5 text-ok" />;
    case 'failed':
      return <XCircle className="h-3.5 w-3.5 text-crit" />;
    case 'timeout':
      return <Clock className="h-3.5 w-3.5 text-warn" />;
    case 'skipped':
      return <SkipForward className="h-3.5 w-3.5 text-muted" />;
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
  const { t } = useT();

  if (verifySteps.length === 0 && !verifyResult && !verifyError) {
    return null;
  }

  return (
    <div
      data-testid="verify-progress-panel"
      className="space-y-2 rounded-lg border border-line bg-ground/60 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-fg">{t('tasks.verifyProgressTitle')}</h4>
        {verifyResult ? (
          <span
            className={`rounded border px-1.5 py-0.5 font-code text-[11px] ${
              verifyResult.status === 'passed'
                ? 'border-ok/50 bg-ok-soft text-fg'
                : verifyResult.status === 'stale'
                  ? 'border-warn/50 bg-warn-soft text-fg'
                  : 'border-crit/50 bg-crit-soft text-fg'
            }`}
          >
            {verifyResult.status}
          </span>
        ) : null}
      </div>

      {verifyError ? <p className="text-xs text-crit">{verifyError}</p> : null}

      {verifyResult?.status === 'stale' ? (
        <div className="flex items-center gap-2 rounded border border-warn/50 bg-warn-soft px-2.5 py-1.5 text-xs text-fg">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" />
          <span>{t('tasks.verifyStaleWarning')}</span>
        </div>
      ) : null}

      {verifySteps.length > 0 ? (
        <ul className="space-y-1">
          {verifySteps.map((step) => (
            <li
              key={step.stepId}
              data-testid={`verify-step-${step.stepId}`}
              className="flex items-center justify-between rounded border border-line/80 bg-panel/70 px-2.5 py-1.5 text-xs"
            >
              <span className="flex items-center gap-2 font-code text-fg">
                <StepStatusIcon status={step.status} />
                {step.stepId}
              </span>
              <span className="font-code text-[11px] text-muted">
                {t(`tasks.verifyStep.${step.status}`)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {verifyResult ? (
        <div className="flex flex-wrap gap-3 pt-1 font-code text-[11px] text-muted">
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
  const { t } = useT();

  return (
    <div data-testid="task-detail" className="space-y-4">
      <section className="space-y-3 rounded-lg border border-line bg-panel/60 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-fg">{task.title}</h2>
              {task.class ? (
                <span className="rounded border border-accent/50 bg-accent-soft px-1.5 py-0.5 font-code text-[11px] text-fg">
                  {task.class}
                </span>
              ) : null}
              <span className="rounded border border-line-strong bg-ground px-1.5 py-0.5 font-code text-[11px] text-fg">
                {task.status}
              </span>
            </div>
            <div className="flex flex-wrap gap-3 font-code text-xs text-muted">
              <span>id: {task.id}</span>
              <span>base: {task.baseSha.slice(0, 8)}</span>
              {task.specRef ? <span>spec: {task.specRef}</span> : null}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onRunVerify(task.id)}
            disabled={isVerifying}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg hover:brightness-110 disabled:opacity-60"
          >
            {isVerifying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {isVerifying ? t('tasks.verifying') : t('tasks.verifyRun')}
          </button>
        </div>

        <FixtureControls projectId={projectId} taskId={task.id} />
        <OperationalHistory projectId={projectId} taskId={task.id} />
        <TaskPlanView key={task.id} projectId={projectId} taskId={task.id} editable />
        <ContextResources key={task.id} projectId={projectId} taskId={task.id} />
        <IsolatedDraft key={task.id} projectId={projectId} taskId={task.id} />

        <VerifyProgressPanel
          verifySteps={verifySteps}
          verifyResult={verifyResult}
          verifyError={verifyError}
        />

        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-fg">
            {t('tasks.baselineTitle')} ({task.baselineChanges.length})
          </h3>
          {task.baselineChanges.length === 0 ? (
            <p className="text-xs text-subtle">{t('tasks.baselineEmpty')}</p>
          ) : (
            <ul className="space-y-1">
              {task.baselineChanges.map((change) => (
                <li
                  key={`${change.kind}:${change.path}`}
                  className="flex items-center justify-between rounded border border-line bg-ground/50 px-2.5 py-1 font-code text-xs text-fg"
                >
                  <span>{change.path}</span>
                  <span className="text-[11px] text-muted">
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
