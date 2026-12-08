import type { ChatAnswer } from '@hs/protocol';
import { MessageSquare, Send, ShieldCheck, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { coreCall } from '../../lib/core';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { AnswerCard } from './AnswerCard';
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

export function ChatCentral() {
  const locale = useUiStore((s) => s.locale);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const t = (key: string) => translate(locale, key);

  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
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

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = input.trim();
    if (!activeProjectId || text.length === 0 || inFlightRef.current) {
      return;
    }
    setInput('');
    void submitQuestion(text);
  };

  const handleChipSelect = (prompt: string) => {
    void submitQuestion(prompt);
  };

  return (
    <section className="mx-auto flex h-full max-w-5xl flex-col gap-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <MessageSquare className="h-5 w-5 text-accent" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-fg">{t('chat.title')}</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/40 bg-ok-soft px-2.5 py-0.5 text-xs font-medium text-fg">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('chat.layerBadge')}</span>
            </span>
          </div>
          <p className="text-sm text-muted">{t('view.dispatcher.description')}</p>
        </div>

        {turns.length > 0 ? (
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

      {!activeProjectId ? (
        <div className="rounded-xl border border-line bg-panel/60 p-6 text-sm text-fg">
          {t('chat.noActiveProject')}
        </div>
      ) : (
        <>
          <QuickChips locale={locale} disabled={isSubmitting} onSelect={handleChipSelect} />

          <div className="flex-1 space-y-4 overflow-y-auto pr-1">
            {turns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-panel/40 p-6 text-center text-sm text-muted">
                {t('chat.emptyThread')}
              </div>
            ) : (
              turns.map((turn) => (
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
                      locale={locale}
                      disabled={isSubmitting}
                      onAskSuggestion={handleChipSelect}
                    />
                  ) : null}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleFormSubmit}
            className="flex items-center gap-2 rounded-xl border border-line bg-panel/80 p-2"
          >
            <input
              type="text"
              value={input}
              disabled={isSubmitting}
              onChange={(event) => setInput(event.target.value)}
              placeholder={t('chat.inputPlaceholder')}
              aria-label={t('chat.inputPlaceholder')}
              className="flex-1 bg-transparent px-3 py-2 text-sm text-fg placeholder:text-subtle focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isSubmitting || input.trim().length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-fg transition-colors hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSubmitting ? t('chat.submitting') : t('chat.submit')}</span>
            </button>
          </form>
        </>
      )}
    </section>
  );
}
