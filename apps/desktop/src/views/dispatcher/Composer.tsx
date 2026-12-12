import type { DispatchTarget, OperationalAttempt, OperationalProposal } from '@hs/protocol';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Zap } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useState } from 'react';
import { type MessageKey, useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import type { DispatcherMode } from '../../store/layout';
import { openRunInDock, runKey } from '../runs/queries';
import { runButton } from '../runs/RunDetails';
import { ModeSwitch } from './ModeSwitch';

export interface OrchestratorSelection {
  target: DispatchTarget;
  coordinator?: 'copilot';
  role?: 'planning' | 'analysis' | 'research' | 'tests' | 'review';
}

export interface ComposerProps {
  compact?: boolean;
  projectId: string;
  mode: Exclude<DispatcherMode, 'direct'>;
  onModeChange: (mode: DispatcherMode) => void;
  draft: string;
  onDraftChange: (draft: string) => void;
  /** Zero-Cota only: sends the draft through `chat.ask`. */
  onSend: () => void;
  /** A Zero-Cota question is running. */
  busy: boolean;
  orchestrator?: OrchestratorSelection | null;
  followup?: OperationalAttempt | null;
  onRun?: (run: OperationalAttempt) => void;
}

const PLACEHOLDER: Record<ComposerProps['mode'], MessageKey> = {
  zero: 'chat.inputPlaceholder',
  orchestrator: 'dispatcher.composer.placeholder.orchestrator',
};

export function Composer({
  compact,
  projectId,
  mode,
  onModeChange,
  draft,
  onDraftChange,
  onSend,
  busy,
  orchestrator,
  followup,
  onRun,
}: ComposerProps) {
  const { t } = useT();
  const client = useQueryClient();
  const selected = orchestrator?.target;
  const coordinator = orchestrator?.coordinator;
  const role = orchestrator?.role;
  const previous = followup;
  const matching =
    previous?.status === 'done' &&
    previous.provider === selected?.provider &&
    previous.model === selected?.model &&
    (previous.coordinator ?? undefined) === coordinator &&
    (previous.role ?? 'implementation') === (role ?? 'implementation')
      ? previous
      : null;
  const [preparedDraft, setPreparedDraft] = useState('');
  const prepare = useMutation({
    mutationFn: (existingTask?: string): Promise<OperationalProposal> => {
      if (!selected?.effort) throw new Error(t('ops.selectTarget'));
      return coreCall('dispatch.operation.prepare', {
        projectId,
        taskId: matching?.taskId ?? existingTask,
        target: { ...selected, serviceTier: 'standard' },
        prompt: draft,
        access: 'read_only',
        previousRunId: matching?.id,
        role,
        coordinator,
      });
    },
  });
  const confirm = useMutation({
    mutationFn: (proposalId: string) =>
      coreCall('dispatch.operation.confirm', { projectId, proposalId }),
    onSuccess: (run) => {
      onDraftChange('');
      onRun?.(run);
      openRunInDock(run);
      void client.invalidateQueries({ queryKey: runKey(projectId) });
      void client.invalidateQueries({ queryKey: ['tasks', projectId] });
      void client.invalidateQueries({ queryKey: ['sessions', 'list', projectId] });
    },
  });
  const pending =
    busy ||
    prepare.isPending ||
    confirm.isPending ||
    (mode !== 'zero' && (followup?.status === 'running' || followup?.status === 'starting'));
  const sends = mode === 'zero' || Boolean(selected?.effort);
  const canSend = sends && !pending && draft.trim().length > 0;
  const send = () => {
    if (mode === 'zero') {
      onSend();
      return;
    }
    confirm.reset();
    setPreparedDraft(draft);
    prepare.mutate(
      prepare.data?.target.provider === selected?.provider && preparedDraft === draft
        ? prepare.data?.taskId
        : undefined,
    );
  };
  const proposal = prepare.data;
  const prepared =
    !confirm.isSuccess &&
    proposal &&
    mode !== 'zero' &&
    preparedDraft === draft &&
    proposal.target.provider === selected?.provider &&
    proposal.target.model === selected?.model &&
    proposal.target.effort === selected?.effort &&
    proposal.coordinator === coordinator &&
    (proposal.role ?? 'implementation') === (role ?? 'implementation');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSend) {
      send();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && sends) {
      event.preventDefault();
      if (canSend) {
        send();
      }
    }
  };

  return (
    <div className="rounded-xl border border-line bg-panel/80" data-dispatcher-mode={mode}>
      {/* Outside the <form>: Enter on a focused mode radio must never submit implicitly. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
        <ModeSwitch value={mode} onChange={onModeChange} />
        <span className="ml-auto hidden truncate text-[11px] text-subtle @2xl:inline">
          {t(`dispatcher.mode.${mode}.hint` as MessageKey)}
        </span>
      </div>

      <form className={compact ? 'flex items-center' : undefined} onSubmit={handleSubmit}>
        <textarea
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={handleKeyDown}
          rows={compact ? 1 : 2}
          placeholder={t(PLACEHOLDER[mode])}
          aria-label={t('dispatcher.composer.label')}
          className={`block max-h-64 min-w-0 w-full resize-y bg-transparent px-3 py-2 text-sm text-fg placeholder:text-subtle focus:outline-none ${compact ? 'min-h-9' : 'min-h-14'}`}
        />

        <div className={compact ? 'shrink-0 p-1' : 'flex flex-wrap items-center gap-2 px-2 pb-2'}>
          <span className="flex-1" />
          {sends && !compact && (
            <span className="hidden text-[11px] text-subtle @xl:inline">
              {t('dispatcher.composer.shortcut')}
            </span>
          )}
          <button
            type="submit"
            disabled={!canSend}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-fg transition-colors hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Zap className="size-3.5" aria-hidden="true" />
            <span>
              {pending ? t('chat.submitting') : mode === 'zero' ? t('chat.submit') : t('ops.send')}
            </span>
          </button>
        </div>
      </form>
      {prepared && (
        <div
          className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-xs"
          aria-live="polite"
        >
          <span>
            {proposal.blockReason
              ? t(`dispatcher.preview.${proposal.blockReason}`)
              : t(`ops.admission.${proposal.authorization}`)}
          </span>
          {proposal.authorization === 'requires_confirmation' && (
            <button
              className={runButton}
              type="button"
              disabled={pending}
              onClick={() => confirm.mutate(proposal.id)}
            >
              {t('ops.confirm')}
            </button>
          )}
        </div>
      )}
      {(prepare.error || confirm.error) && (
        <p role="alert" className="px-3 py-2 text-xs text-crit">
          {coreErrorInfo(prepare.error ?? confirm.error).message}
        </p>
      )}
    </div>
  );
}
