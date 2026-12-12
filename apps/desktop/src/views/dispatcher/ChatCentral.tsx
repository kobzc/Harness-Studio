import type { ChatAnswer, OperationalAttempt } from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BookOpen,
  FileText,
  KeyRound,
  MessageSquare,
  RotateCcw,
  ServerOff,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, restartCore } from '../../lib/core';
import { useLayoutStore } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { DraftInbox } from '../runs/DraftInbox';
import { openRunInDock, runKey } from '../runs/queries';
import { runButton } from '../runs/RunDetails';
import { AnswerCard } from './AnswerCard';
import { Composer, type OrchestratorSelection } from './Composer';
import { DirectConversation } from './DirectConversation';
import { ModeSwitch } from './ModeSwitch';
import { OrchestratorPanel } from './OrchestratorPanel';
import { QuickChips } from './QuickChips';

interface ChatTurn {
  id: string;
  question: string;
  answer?: ChatAnswer;
  error?: string;
  pending: boolean;
}

let turnCounter = 0;
function nextTurnId(): string {
  turnCounter += 1;
  return `chat-turn-${turnCounter}`;
}

/**
 * Shown instead of the thread while the core is not ready (QA-D): the Chat Central answers
 * come from the core, so the real problem is the core, not a missing project.
 */
function CoreUnavailable({ state }: { state: 'starting' | 'crashed' | 'node_missing' }) {
  const { t } = useT();
  const [restart, setRestart] = useState<'idle' | 'pending' | 'failed'>('idle');
  if (state === 'starting') {
    return (
      <div
        data-testid="chat-core-starting"
        role="status"
        className="rounded-xl border border-line bg-panel/60 p-6 text-sm text-muted"
      >
        {t('chat.coreStarting')}
      </div>
    );
  }
  const onRestart = () => {
    setRestart('pending');
    restartCore().then(
      () => setRestart('idle'),
      () => setRestart('failed'),
    );
  };
  return (
    <div
      data-testid="chat-core-unavailable"
      className="space-y-3 rounded-xl border border-crit/40 bg-crit-soft p-6 text-sm text-fg"
    >
      <p className="flex items-center gap-2 font-head font-semibold">
        <ServerOff className="size-4 shrink-0 text-crit" aria-hidden="true" />
        {t('chat.coreUnavailableTitle')}
      </p>
      <p className="text-muted">{t('chat.coreUnavailableBody')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onRestart}
          disabled={restart === 'pending'}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-panel px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          {restart === 'pending'
            ? t('workspace.status.core.restarting')
            : t('workspace.status.core.restart')}
        </button>
        {restart === 'failed' && (
          <span className="text-xs">{t('workspace.status.core.restartFailed')}</span>
        )}
      </div>
    </div>
  );
}

export function ChatCentral() {
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const coreState = useUiStore((s) => s.coreStatus.state);
  const coreDetail = useUiStore((s) => s.coreStatus.detail);
  const { t, locale } = useT();
  const mode = useLayoutStore((s) => s.dispatcherMode);
  const setMode = useLayoutStore((s) => s.setDispatcherMode);
  // The bottom panel is short: a compact header (the panel already names the Dispatcher) keeps
  // the composer in view; the thread scrolls and the whole view scrolls only as a last resort.
  const compact = useLayoutStore((s) => s.dispatcherLocation === 'panel');

  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  useEffect(() => {
    const box = scroll.current;
    if (last && box && mode === 'zero') {
      const item = box.lastElementChild;
      if (item) box.scrollTop += item.getBoundingClientRect().top - box.getBoundingClientRect().top;
    }
  }, [last, mode]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orchestrator, setOrchestrator] = useState<OrchestratorSelection | null>(null);
  const [conversation, setConversation] = useState<string | null>(null);
  const client = useQueryClient();
  const operations = useQuery({
    queryKey: [...runKey(activeProjectId ?? ''), 'operational', undefined],
    enabled: !!activeProjectId && coreState === 'ready' && mode === 'orchestrator',
    queryFn: () => coreCall('operations.list', { projectId: activeProjectId ?? '' }),
    refetchInterval: (query) =>
      Array.isArray(query.state.data) &&
      query.state.data.some((run) => run.status === 'running' || run.status === 'starting')
        ? 850
        : false,
  });
  const knownRuns = Array.isArray(operations.data) ? operations.data : [];
  const thread = conversation
    ? knownRuns.filter((run) => (run.conversationId ?? run.id) === conversation).reverse()
    : [];
  const latest = thread.at(-1);
  const stop = useMutation({
    mutationFn: (run: OperationalAttempt) =>
      coreCall('operations.stop', { projectId: run.projectId, runId: run.id }),
    onSuccess: () => void client.invalidateQueries({ queryKey: runKey(activeProjectId ?? '') }),
  });
  const prevProjectIdRef = useRef<string | null>(activeProjectId);
  const requestGenRef = useRef(0);
  const inFlightRef = useRef(false);

  // Reset thread and cancel in-flight generation when switching active project
  useEffect(() => {
    if (prevProjectIdRef.current !== activeProjectId) {
      prevProjectIdRef.current = activeProjectId;
      requestGenRef.current += 1;
      inFlightRef.current = false;
      setIsSubmitting(false);
      setTurns([]);
      setInput('');
      setConversation(null);
      setOrchestrator(null);
    }
  }, [activeProjectId]);

  const submitQuestion = async (rawText: string) => {
    const text = rawText.trim();
    if (!activeProjectId || text.length === 0 || inFlightRef.current) {
      return;
    }

    const turnId = nextTurnId();
    inFlightRef.current = true;
    const gen = requestGenRef.current + 1;
    requestGenRef.current = gen;
    setIsSubmitting(true);
    setTurns((prev) => [...prev, { id: turnId, question: text, pending: true }]);

    try {
      const answer = await coreCall('chat.ask', {
        projectId: activeProjectId,
        text,
        locale,
        ...(/^(?:e|mas|and|y|então|so|entonces|agora|now|continue|continuar|próxim[oa]|next|siguiente|abra|leia|open|read|leer|lee|mostre|show|muestra)\b/iu.test(
          text,
        ) && turns.at(-1)?.question
          ? { previous: turns.at(-1)?.question.slice(0, 10_000) }
          : {}),
      });
      if (gen !== requestGenRef.current) {
        return;
      }
      setTurns((prev) =>
        prev.map((turn) => (turn.id === turnId ? { ...turn, answer, pending: false } : turn)),
      );
    } catch (err) {
      if (gen !== requestGenRef.current) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      setTurns((prev) =>
        prev.map((turn) =>
          turn.id === turnId ? { ...turn, error: message, pending: false } : turn,
        ),
      );
    } finally {
      if (gen === requestGenRef.current) {
        inFlightRef.current = false;
        setIsSubmitting(false);
      }
    }
  };

  const handleSend = () => {
    if (mode !== 'zero') {
      return;
    }
    const text = input.trim();
    if (!activeProjectId || text.length === 0 || inFlightRef.current) {
      return;
    }
    setInput('');
    void submitQuestion(text);
  };

  const handleChipSelect = (prompt: string) => {
    if (mode !== 'zero') {
      return;
    }
    void submitQuestion(prompt);
  };

  return (
    <section
      className={`relative @container mx-auto flex h-full max-w-5xl flex-col overflow-y-auto ${
        compact ? 'gap-1.5 px-3 py-1.5' : 'gap-3 p-4'
      }`}
    >
      <header
        className={`flex flex-wrap items-start justify-between gap-3 ${
          compact ? '' : 'border-b border-line pb-4'
        }`}
      >
        <div className={compact ? 'sr-only' : 'space-y-1'}>
          <div className="flex flex-wrap items-center gap-2.5">
            <MessageSquare className="h-5 w-5 text-accent" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-fg">{t('chat.title')}</h1>
            {mode === 'zero' && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/40 bg-ok-soft px-2.5 py-0.5 text-xs font-medium text-fg">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('chat.layerBadge')}</span>
              </span>
            )}
          </div>
          {mode === 'orchestrator' && (
            <p className="text-sm text-muted">{t('view.dispatcher.description')}</p>
          )}
        </div>

        {mode === 'zero' && turns.length > 0 ? (
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => setTurns([])}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong/80 bg-panel px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-line-strong hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('chat.clear')}</span>
          </button>
        ) : null}
      </header>

      {coreState !== 'ready' ? (
        // Remounts on every status change so a stale restart outcome is forgotten.
        <CoreUnavailable key={`${coreState}:${coreDetail ?? ''}`} state={coreState} />
      ) : mode === 'direct' ? (
        <DirectConversation
          key={activeProjectId ?? 'no-project'}
          projectId={activeProjectId}
          draft={input}
          onDraft={setInput}
          onModeChange={setMode}
        />
      ) : !activeProjectId ? (
        <div className="space-y-3 rounded-xl border border-line bg-panel/60 p-4 text-sm text-fg">
          <ModeSwitch value={mode} onChange={setMode} />
          <p>{t('chat.noActiveProject')}</p>
        </div>
      ) : (
        <>
          <div
            className={
              compact
                ? 'flex min-w-0 shrink-0 items-start gap-2 [&>details]:shrink-0 [&>details[open]]:flex-1'
                : 'contents'
            }
          >
            {mode === 'zero' && <QuickChips disabled={isSubmitting} onSelect={handleChipSelect} />}
            <DraftInbox
              key={`draft-inbox:${activeProjectId}`}
              projectId={activeProjectId}
              onUse={(body) => {
                if (useUiStore.getState().activeProjectId === activeProjectId) {
                  setInput((current) => (current ? `${current}\n\n${body}` : body));
                }
              }}
            />
          </div>
          {mode === 'orchestrator' && (
            <OrchestratorPanel
              projectId={activeProjectId}
              objective={input}
              onSelection={setOrchestrator}
            />
          )}

          <div
            ref={scroll}
            className={`relative flex-1 space-y-4 overflow-y-auto pr-1 ${compact ? 'min-h-8' : 'min-h-12'}`}
          >
            {mode !== 'zero' ? (
              <>
                <select
                  className="max-w-full rounded border border-line bg-ground p-1.5 text-xs"
                  aria-label={t('ops.conversation')}
                  value={conversation ?? ''}
                  onChange={(event) => setConversation(event.currentTarget.value || null)}
                >
                  <option value="">{t('ops.newConversation')}</option>
                  {knownRuns
                    .filter(
                      (run, index) =>
                        knownRuns.findIndex(
                          (item) =>
                            (item.conversationId ?? item.id) === (run.conversationId ?? run.id),
                        ) === index,
                    )
                    .map((run) => (
                      <option key={run.id} value={run.conversationId ?? run.id}>
                        {run.model} · {(run.prompt ?? run.taskId).slice(0, 70)}
                      </option>
                    ))}
                </select>
                {thread.map((run) => (
                  <article
                    key={run.id}
                    className="space-y-1.5 rounded-lg border border-line bg-panel px-3 py-2 text-sm"
                  >
                    {run.prompt && (
                      <p className="whitespace-pre-wrap break-words font-medium">{run.prompt}</p>
                    )}
                    <p className="text-xs text-muted">
                      {run.model} · {t(`ops.status.${run.status}`)}
                    </p>
                    {run.result && <p className="whitespace-pre-wrap break-words">{run.result}</p>}
                    {run.error && (
                      <p role="alert" className="text-xs text-crit">
                        {run.failureDetail ?? run.error}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <button
                        className={runButton}
                        type="button"
                        onClick={() => openRunInDock(run)}
                      >
                        {t('ops.openRun')}
                      </button>
                      {(run.status === 'starting' || run.status === 'running') && (
                        <button
                          className={runButton}
                          type="button"
                          disabled={stop.isPending}
                          onClick={() => stop.mutate(run)}
                        >
                          {t('ops.stop')}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </>
            ) : null}
            {turns.length === 0
              ? mode === 'zero' && (
                  <section className="mx-auto max-w-3xl py-4">
                    <h2 className="mb-3 font-head text-lg font-semibold">{t('zero.topic')}</h2>
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(210px,100%),1fr))] gap-2">
                      {(['specs', 'agents', 'plans', 'permissions'] as const).map((key) => {
                        const Icon = {
                          specs: FileText,
                          agents: Activity,
                          plans: BookOpen,
                          permissions: KeyRound,
                        }[key];
                        const question = t(`zero.${key}`);
                        return (
                          <button
                            type="button"
                            className="flex items-center gap-3 rounded-xl border border-line bg-panel p-4 text-left text-sm font-medium hover:border-accent hover:bg-hover"
                            key={key}
                            onClick={() => handleChipSelect(question)}
                          >
                            <Icon className="shrink-0 text-accent" size={19} />
                            {question}
                          </button>
                        );
                      })}
                    </div>
                    <p className="sr-only">{t('chat.emptyThread')}</p>
                  </section>
                )
              : turns.map((turn) => (
                  <div key={turn.id} className="space-y-2.5">
                    <div className="flex justify-end">
                      <div className="max-w-2xl rounded-2xl rounded-br-sm border border-accent/40 bg-accent-soft px-4 py-2 text-sm text-fg">
                        {turn.question}
                      </div>
                    </div>

                    {turn.pending ? (
                      <div className="rounded-xl border border-line bg-panel/60 p-4 text-xs text-muted">
                        {t('chat.submitting')}
                      </div>
                    ) : turn.error ? (
                      <div
                        role="alert"
                        className="rounded-xl border border-crit/40 bg-crit-soft p-4 text-xs text-fg"
                      >
                        {t('chat.errorPrefix')} {turn.error}
                      </div>
                    ) : turn.answer ? (
                      <AnswerCard
                        answer={turn.answer}
                        disabled={isSubmitting || mode !== 'zero'}
                        onAskSuggestion={handleChipSelect}
                      />
                    ) : null}
                  </div>
                ))}
          </div>

          <Composer
            compact={compact}
            key={activeProjectId}
            projectId={activeProjectId}
            mode={mode}
            onModeChange={(next) => {
              setMode(next);
              setConversation(null);
              setOrchestrator(null);
            }}
            draft={input}
            onDraftChange={setInput}
            onSend={handleSend}
            busy={isSubmitting}
            orchestrator={orchestrator}
            followup={latest}
            onRun={(run) => setConversation(run.conversationId ?? run.id)}
          />
        </>
      )}
    </section>
  );
}
