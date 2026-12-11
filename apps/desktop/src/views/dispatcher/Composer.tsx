import type {
  DispatchTarget,
  OperationalAttempt,
  OperationalProposal,
  ProviderId,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Zap } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useState } from 'react';
import { type MessageKey, useT } from '../../i18n';
import { coreCall, coreErrorInfo } from '../../lib/core';
import type { DispatcherMode } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { OperationalLaunch } from '../runs/OperationalRuns';
import { openRunInDock, runKey } from '../runs/queries';
import { runButton } from '../runs/RunDetails';
import { DispatchSetup } from './DispatchSetup';
import { ModeSwitch } from './ModeSwitch';
import { ResumePicker } from './ResumePicker';
import { TargetPicker } from './TargetPicker';

export interface OrchestratorSelection {
  target: DispatchTarget;
  coordinator?: 'copilot';
  role?: 'planning' | 'analysis' | 'research' | 'tests' | 'review';
}

export interface ComposerProps {
  projectId: string;
  mode: DispatcherMode;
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
  onResume?: (run: OperationalAttempt | null) => void;
}

const PLACEHOLDER: Record<DispatcherMode, MessageKey> = {
  zero: 'chat.inputPlaceholder',
  direct: 'dispatcher.composer.placeholder.direct',
  orchestrator: 'dispatcher.composer.placeholder.orchestrator',
};

export function Composer({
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
  onResume,
}: ComposerProps) {
  const { t } = useT();
  const client = useQueryClient();
  // The Direct target survives switching to another mode and back.
  const [provider, setProvider] = useState<ProviderId>('codex');
  const [target, setTarget] = useState<DispatchTarget | null>(null);
  const [resume, setResume] = useState<OperationalAttempt | null>(null);
  const ready = useUiStore((state) => state.coreStatus.state === 'ready');
  const setup = useQuery({
    queryKey: ['dispatch', projectId, 'setup'],
    queryFn: () => coreCall('dispatch.setup', { projectId }),
    enabled: ready && mode !== 'zero',
    staleTime: 15_000,
  });
  const setupState = setup.data;
  const setupPending = setupState?.baseline && setupState.baseline !== 'ready';
  const chooseProvider = (choice: ProviderId) => {
    setResume(null);
    onResume?.(null);
    setProvider(choice);
  };

  const selected = mode === 'direct' ? target : orchestrator?.target;
  const coordinator = mode === 'orchestrator' ? orchestrator?.coordinator : undefined;
  const role = mode === 'orchestrator' ? orchestrator?.role : undefined;
  const previous = mode === 'direct' ? (resume ?? followup) : followup;
  const matching =
    previous?.status === 'done' &&
    previous.provider === selected?.provider &&
    previous.model === selected?.model &&
    (previous.coordinator ?? undefined) === coordinator &&
    (previous.role ?? 'implementation') === (role ?? 'implementation')
      ? previous
      : null;
  const checkpoint = mode === 'direct' && resume?.status !== 'done' ? resume : null;
  const [preparedDraft, setPreparedDraft] = useState('');
  const prepare = useMutation({
    mutationFn: (existingTask?: string): Promise<OperationalProposal> => {
      if (!selected?.effort) throw new Error(t('ops.selectTarget'));
      return coreCall('dispatch.operation.prepare', {
        projectId,
        taskId: (matching ?? checkpoint)?.taskId ?? existingTask,
        target: { ...selected, serviceTier: 'standard' },
        prompt: draft,
        access: 'read_only',
        previousRunId: matching?.id,
        checkpointId: checkpoint?.checkpointId ?? undefined,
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
      setResume(null);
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
  const sends = mode === 'zero' || (Boolean(selected?.effort) && !setupPending);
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

      {mode !== 'zero' && setupState && (
        <DispatchSetup
          projectId={projectId}
          setup={setupState}
          onTarget={(profile) => {
            chooseProvider(profile.provider);
            setTarget(profile);
            if (mode !== 'direct') onModeChange('direct');
          }}
        />
      )}
      {mode !== 'zero' && setup.isLoading && (
        <p role="status" className="px-3 py-2 text-xs text-muted">
          {t('dispatcher.preview.loading')}
        </p>
      )}
      {mode !== 'zero' && setup.isError && (
        <p role="alert" className="px-3 py-2 text-xs text-crit">
          {t('dispatcher.setup.loadError')}
        </p>
      )}

      <form onSubmit={handleSubmit}>
        <textarea
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          placeholder={t(PLACEHOLDER[mode])}
          aria-label={t('dispatcher.composer.label')}
          className="block max-h-64 min-h-14 w-full resize-y bg-transparent px-3 py-2 text-sm text-fg placeholder:text-subtle focus:outline-none"
        />

        <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
          {mode === 'direct' && (
            <>
              <TargetPicker
                projectId={projectId}
                provider={provider}
                onProviderChange={chooseProvider}
                target={target}
                onTargetChange={setTarget}
                blockReason={prepared ? proposal.blockReason : undefined}
              />
              <ResumePicker
                projectId={projectId}
                provider={provider}
                selected={resume}
                onSelect={(run) => {
                  setResume(run);
                  onResume?.(run);
                }}
              />
            </>
          )}
          <span className="flex-1" />
          {sends && (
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
      {mode === 'direct' && (
        <OperationalLaunch
          key={resume?.id ?? 'fresh'}
          projectId={projectId}
          target={target}
          prompt={draft}
          resumeRun={resume}
        />
      )}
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
