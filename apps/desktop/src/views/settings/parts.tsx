import type { ReactNode } from 'react';
import { useT } from '../../i18n';

/** A titled settings section; `error` shows the translated inline "reverted" message. */
export function Section({
  id,
  title,
  hint,
  error = false,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  error?: boolean;
  children: ReactNode;
}) {
  const { t } = useT();
  return (
    <section
      aria-labelledby={`hs-settings-${id}`}
      className="space-y-3 rounded-xl border border-line bg-panel p-5 text-fg"
    >
      <div>
        <h3
          id={`hs-settings-${id}`}
          className="font-head text-xs font-semibold tracking-wide text-muted uppercase"
        >
          {title}
        </h3>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      {children}
      {error && (
        <p
          role="alert"
          className="rounded-md border border-crit/40 bg-crit-soft px-3 py-2 text-xs text-fg"
        >
          {t('settings.error.revert')}
        </p>
      )}
    </section>
  );
}

/** One option of a radio group: a real radio input (keyboard + screen readers) styled as a card. */
export function Choice({
  name,
  checked,
  onSelect,
  children,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs text-fg hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="sr-only" />
      {children}
    </label>
  );
}

export function selectClass(): string {
  return 'w-full rounded-md border border-line-strong bg-ground px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none';
}
