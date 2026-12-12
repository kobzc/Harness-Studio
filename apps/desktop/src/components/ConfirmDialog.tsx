import { ShieldAlert } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

export interface ConfirmAction {
  label: string;
  onSelect: () => void;
  /** `primary` = accent button; `danger` = destructive (crit tone border, `text-fg`). */
  tone?: 'primary' | 'danger' | 'default';
  disabled?: boolean;
}

export interface ConfirmDialogProps {
  title: string;
  body: string;
  actions: ConfirmAction[];
  /** Escape and the backdrop cancel. */
  onCancel: () => void;
}

const TONE: Record<NonNullable<ConfirmAction['tone']>, string> = {
  primary: 'border-accent bg-accent text-accent-fg hover:opacity-90',
  danger: 'border-crit/60 bg-crit-soft text-fg hover:bg-hover',
  default: 'border-line-strong bg-surface text-fg hover:bg-hover',
};

/** Small modal confirmation (`alertdialog`); focus starts on the first action. */
export function ConfirmDialog({ title, body, actions, onCancel }: ConfirmDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const firstAction = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    firstAction.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancelRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ground/70 p-4 backdrop-blur-xs">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="w-full max-w-md rounded-2xl border border-line-strong bg-panel p-5 shadow-2xl"
      >
        <h2
          id={titleId}
          className="flex items-center gap-3 font-head text-base font-semibold text-fg"
        >
          <span aria-hidden="true" className="hs-brand-mark">
            {'HS'}
          </span>
          <ShieldAlert size={16} className="text-warn" aria-hidden="true" />
          {title}
        </h2>
        <p id={bodyId} className="mt-3 whitespace-pre-wrap break-words text-sm text-muted">
          {body}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {actions.map((action, index) => (
            <button
              key={action.label}
              ref={index === 0 ? firstAction : undefined}
              type="button"
              disabled={action.disabled}
              onClick={action.onSelect}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${TONE[action.tone ?? 'default']}`}
            >
              {action.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
