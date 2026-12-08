import { Send, Workflow, Zap } from 'lucide-react';
import { useId } from 'react';
import { type MessageKey, useT } from '../../i18n';
import { DISPATCHER_MODES, type DispatcherMode } from '../../store/layout';

const MODE_ICON = { zero: Zap, direct: Send, orchestrator: Workflow } as const;

export interface ModeSwitchProps {
  value: DispatcherMode;
  onChange: (mode: DispatcherMode) => void;
}

/** Zero-Cota | Direto | Orquestrador. Changing the mode only changes the view, never sends. */
export function ModeSwitch({ value, onChange }: ModeSwitchProps) {
  const { t } = useT();
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={t('dispatcher.mode.label')}
      className="flex flex-wrap items-center gap-1"
    >
      {DISPATCHER_MODES.map((mode) => {
        const Icon = MODE_ICON[mode];
        const selected = value === mode;
        return (
          <label
            key={mode}
            title={t(`dispatcher.mode.${mode}.hint` as MessageKey)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium text-fg transition-colors focus-within:ring-2 focus-within:ring-accent ${
              selected
                ? 'border-accent/45 bg-accent-soft'
                : 'border-transparent text-muted hover:bg-hover hover:text-fg'
            }`}
          >
            <input
              type="radio"
              name={name}
              value={mode}
              checked={selected}
              onChange={() => onChange(mode)}
              className="sr-only"
            />
            <Icon className="size-3.5" aria-hidden="true" />
            {t(`dispatcher.mode.${mode}` as MessageKey)}
          </label>
        );
      })}
    </div>
  );
}
