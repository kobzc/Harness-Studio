import type { DispatchTarget, OperationalAttempt, ProviderId } from '@hs/protocol';
import { Lock, Send, Zap } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useId, useState } from 'react';
import { type MessageKey, useT } from '../../i18n';
import type { DispatcherMode } from '../../store/layout';
import { DispatcherFixtures } from '../runs/FixtureControls';
import { OperationalLaunch } from '../runs/OperationalRuns';
import { ModeSwitch } from './ModeSwitch';
import { ResumePicker } from './ResumePicker';
import { TargetPicker } from './TargetPicker';

/** Version that brings real agent sessions (Direct and Orchestrator send from here on). */
const SESSIONS_VERSION = '0.2';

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
}

const PLACEHOLDER: Record<DispatcherMode, MessageKey> = {
  zero: 'chat.inputPlaceholder',
  direct: 'dispatcher.composer.placeholder.direct',
  orchestrator: 'dispatcher.composer.placeholder.orchestrator',
};

/**
 * Composer with the mode switch. Zero-Cota is the only mode that sends (button and Ctrl+Enter).
 * Direct and Orchestrator need real sessions: their send is disabled and says why. Switching
 * mode or target never sends and the draft survives the switch.
 */
export function Composer({
  projectId,
  mode,
  onModeChange,
  draft,
  onDraftChange,
  onSend,
  busy,
}: ComposerProps) {
  const { t } = useT();
  const reasonId = useId();
  // The Direct target survives switching to another mode and back.
  const [provider, setProvider] = useState<ProviderId>('codex');
  const [target, setTarget] = useState<DispatchTarget | null>(null);
  const [resume, setResume] = useState<OperationalAttempt | null>(null);

  const sends = mode === 'zero';
  const canSend = sends && !busy && draft.trim().length > 0;
  const unavailable = t('workspace.unavailable', { version: SESSIONS_VERSION });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSend) {
      onSend();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && sends) {
      event.preventDefault();
      if (canSend) {
        onSend();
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

      <form onSubmit={handleSubmit}>
        <textarea
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          placeholder={t(PLACEHOLDER[mode])}
          aria-label={t('dispatcher.composer.label')}
          aria-describedby={sends ? undefined : reasonId}
          className="block max-h-64 min-h-14 w-full resize-y bg-transparent px-3 py-2 text-sm text-fg placeholder:text-subtle focus:outline-none"
        />

        <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
          {mode === 'direct' && (
            <>
              <TargetPicker
                projectId={projectId}
                provider={provider}
                onProviderChange={(choice) => {
                  setResume(null);
                  setProvider(choice);
                }}
                target={target}
                onTargetChange={setTarget}
              />
              <ResumePicker
                projectId={projectId}
                provider={provider}
                selected={resume}
                onSelect={setResume}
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
            {sends ? (
              <Zap className="size-3.5" aria-hidden="true" />
            ) : (
              <Lock className="size-3.5" aria-hidden="true" />
            )}
            <span>{sends ? (busy ? t('chat.submitting') : t('chat.submit')) : unavailable}</span>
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
      {mode === 'direct' && <DispatcherFixtures projectId={projectId} target={target} />}

      {!sends && (
        <p
          id={reasonId}
          role="status"
          className="flex items-center gap-1.5 border-t border-line px-3 py-1.5 text-[11px] text-muted"
        >
          <Send className="size-3 shrink-0" aria-hidden="true" />
          {t(`dispatcher.reason.${mode}` as MessageKey)}
        </p>
      )}
    </div>
  );
}
