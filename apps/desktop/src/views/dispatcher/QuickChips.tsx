import type { ChatIntent } from '@hs/protocol';
import { Sparkles } from 'lucide-react';
import { type Locale, translate } from '../../lib/i18n';

export interface QuickChipItem {
  readonly intent: Exclude<ChatIntent, 'unknown'>;
  readonly label: Readonly<Record<Locale, string>>;
  readonly prompt: Readonly<Record<Locale, string>>;
}

export const QUICK_CHIPS: readonly QuickChipItem[] = [
  {
    intent: 'quota',
    label: {
      'pt-BR': 'Quanto tenho disponível?',
      en: 'How much quota is available?',
    },
    prompt: {
      'pt-BR': 'Quanto tenho disponível?',
      en: 'How much quota is available?',
    },
  },
  {
    intent: 'changes',
    label: {
      'pt-BR': 'O que mudou?',
      en: 'What changed?',
    },
    prompt: {
      'pt-BR': 'O que mudou?',
      en: 'What changed?',
    },
  },
  {
    intent: 'validated',
    label: {
      'pt-BR': 'O que foi validado?',
      en: 'What was verified?',
    },
    prompt: {
      'pt-BR': 'O que foi validado?',
      en: 'What was verified?',
    },
  },
  {
    intent: 'pending',
    label: {
      'pt-BR': 'O que falta na Spec?',
      en: 'What is left in the Spec?',
    },
    prompt: {
      'pt-BR': 'O que falta na Spec?',
      en: 'What is left in the Spec?',
    },
  },
  {
    intent: 'last_task',
    label: {
      'pt-BR': 'Última tarefa',
      en: 'Last task',
    },
    prompt: {
      'pt-BR': 'Qual foi a última tarefa?',
      en: 'What was the last task?',
    },
  },
  {
    intent: 'errors',
    label: {
      'pt-BR': 'Erros recentes',
      en: 'Recent errors',
    },
    prompt: {
      'pt-BR': 'Quais erros ocorreram?',
      en: 'What failed recently?',
    },
  },
];

export interface QuickChipsProps {
  locale: Locale;
  disabled?: boolean;
  onSelect: (prompt: string) => void;
}

export function QuickChips({ locale, disabled = false, onSelect }: QuickChipsProps) {
  const t = (key: string) => translate(locale, key);

  return (
    <section className="space-y-2" aria-label={t('chat.quickChipsLabel')}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
        <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
        <span>{t('chat.quickChipsLabel')}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip.intent}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(chip.prompt[locale])}
            className="rounded-full border border-line-strong/80 bg-panel/80 px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-accent/60 hover:bg-accent/10 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {chip.label[locale]}
          </button>
        ))}
      </div>
    </section>
  );
}
