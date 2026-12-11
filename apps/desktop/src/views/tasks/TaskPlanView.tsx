import type { TaskPlanStep } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import { runButton } from '../runs/RunDetails';

export const planKey = (projectId: string, taskId: string) => ['task-plan', projectId, taskId];
const input = 'w-full rounded border border-line bg-ground p-1.5';

export function TaskPlanView({
  projectId,
  taskId,
  editable = false,
}: {
  projectId: string;
  taskId: string;
  editable?: boolean;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ revision: number; steps: TaskPlanStep[] } | null>(null);
  const key = planKey(projectId, taskId);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    enabled: open,
    queryFn: () => coreCall('taskPlan.get', { projectId, taskId }),
  });
  const save = useMutation({
    mutationFn: (patch: NonNullable<typeof draft>) =>
      coreCall('taskPlan.save', { projectId, taskId, ...patch }),
    onSuccess: (plan) => {
      client.setQueryData(key, plan);
      setDraft(null);
    },
  });
  const plan = draft ?? query.data;
  const edit = (stepId: string, patch: Partial<TaskPlanStep>) => {
    if (plan)
      setDraft({
        revision: plan.revision,
        steps: plan.steps.map((step) => (step.id === stepId ? { ...step, ...patch } : step)),
      });
  };
  const error = query.error ?? save.error;
  return (
    <details
      className="space-y-2 rounded border border-line p-2 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">{t('plan.title')}</summary>
      {open && plan && (
        <>
          <ol className="space-y-2">
            {plan.steps.map((step, ordinal) => (
              <li key={step.id} className="space-y-1 rounded border border-line p-2">
                {editable ? (
                  <>
                    <input
                      aria-label={t('plan.stepTitle')}
                      value={step.title}
                      maxLength={120}
                      className={input}
                      onChange={(e) => edit(step.id, { title: e.currentTarget.value })}
                    />
                    <textarea
                      aria-label={t('plan.stepBody')}
                      value={step.body}
                      maxLength={1200}
                      className={input}
                      onChange={(e) => edit(step.id, { body: e.currentTarget.value })}
                    />
                    <select
                      aria-label={t('plan.state')}
                      className={input}
                      value={step.state}
                      onChange={(e) =>
                        edit(step.id, { state: e.currentTarget.value as TaskPlanStep['state'] })
                      }
                    >
                      {(['pending', 'active', 'done', 'blocked'] as const).map((state) => (
                        <option key={state} value={state}>
                          {t(`plan.state.${state}`)}
                        </option>
                      ))}
                    </select>
                    {ordinal > 0 && (
                      <fieldset className="flex flex-wrap gap-2">
                        <legend>{t('plan.dependencies')}</legend>
                        {plan.steps.slice(0, ordinal).map((candidate) => (
                          <label key={candidate.id} className="flex gap-1">
                            <input
                              type="checkbox"
                              checked={step.dependencies.includes(candidate.id)}
                              onChange={(e) =>
                                edit(step.id, {
                                  dependencies: e.currentTarget.checked
                                    ? [...step.dependencies, candidate.id]
                                    : step.dependencies.filter((id) => id !== candidate.id),
                                })
                              }
                            />
                            {candidate.title}
                          </label>
                        ))}
                      </fieldset>
                    )}
                  </>
                ) : (
                  <>
                    <p className="font-medium">
                      {step.title} · {t(`plan.state.${step.state}`)}
                    </p>
                    <p>{step.body}</p>
                    {step.dependencies.map((id) => (
                      <p key={id}>
                        {t('plan.dependencies')} ·{' '}
                        {plan.steps.find((item) => item.id === id)?.title}
                      </p>
                    ))}
                  </>
                )}
                {step.evidence.length > 0 && (
                  <ul aria-label={t('plan.evidence')}>
                    {step.evidence.map(({ kind, id }) => (
                      <li key={`${kind}:${id}`} className="break-all font-code">
                        {id}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <button
                className={runButton}
                type="button"
                disabled={plan.steps.length >= 24 || save.isPending}
                onClick={() =>
                  setDraft({
                    revision: plan.revision,
                    steps: [
                      ...plan.steps,
                      {
                        id: crypto.randomUUID(),
                        title: '',
                        body: '',
                        state: 'pending',
                        dependencies: [],
                        evidence: [],
                      },
                    ],
                  })
                }
              >
                {t('plan.add')}
              </button>
              {draft && (
                <button
                  className={runButton}
                  type="button"
                  disabled={save.isPending || draft.steps.some((step) => !step.title.trim())}
                  onClick={() => save.mutate(draft)}
                >
                  {t('intel.save')}
                </button>
              )}
              {draft && (
                <button
                  className={runButton}
                  type="button"
                  disabled={save.isPending}
                  onClick={() => {
                    setDraft(null);
                    save.reset();
                    void query.refetch();
                  }}
                >
                  {t('plan.reload')}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-crit">
          {coreErrorInfo(error).message}
        </p>
      )}
    </details>
  );
}
