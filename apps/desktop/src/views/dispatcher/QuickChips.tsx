import type { ChatIntent } from '@hs/protocol';
import { Sparkles } from 'lucide-react';
import { type MessageKey, useT } from '../../i18n';

type ChipIntent = Exclude<ChatIntent, 'unknown' | 'project_files'>;

/** Layer 0 quick chips; labels and prompts come from the catalog (`chat.chip.<intent>.*`). */
export const QUICK_CHIP_INTENTS: readonly ChipIntent[] = [
  'quota',
  'changes',
  'validated',
  'pending',
  'last_task',
  'errors',
  'storage_status',
];

function chipKey(intent: ChipIntent, part: 'label' | 'prompt'): MessageKey {
  return `chat.chip.${intent}.${part}`;
}

export interface QuickChipsProps {
  disabled?: boolean;
  onSelect: (prompt: string) => void;
}

export function QuickChips({ disabled = false, onSelect }: QuickChipsProps) {
  const { t } = useT();

  return (
    <section className="space-y-2" aria-label={t('chat.quickChipsLabel')}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
        <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
        <span>{t('chat.quickChipsLabel')}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {QUICK_CHIP_INTENTS.map((intent) => (
          <button
            key={intent}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(t(chipKey(intent, 'prompt')))}
            className="rounded-full border border-line-strong/80 bg-panel/80 px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-accent/60 hover:bg-accent-soft hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t(chipKey(intent, 'label'))}
          </button>
        ))}
      </div>
    </section>
  );
}
