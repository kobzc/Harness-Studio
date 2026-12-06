import type { ChatIntent } from '@hs/protocol';

export interface QuickChipDefinition {
  readonly intent: Exclude<ChatIntent, 'unknown'>;
  readonly label: Readonly<Record<'pt-BR' | 'en', string>>;
  readonly prompt: Readonly<Record<'pt-BR' | 'en', string>>;
}

/**
 * Canonical zero-quota quick chips shared between Layer 0 `unknown` suggestions and the Desktop UI.
 */
export const DEFAULT_QUICK_CHIPS: readonly QuickChipDefinition[] = Object.freeze([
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
]);

/**
 * Normalizes a chat query by lowercasing, stripping Unicode combining diacritics (PT-BR accents),
 * replacing punctuation with spaces, and collapsing whitespace.
 */
export function normalizeChatQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const QUOTA_PATTERNS: readonly RegExp[] = [
  /\bquanto\s+tenho(\s+disponivel)?\b/,
  /\bdisponivel\b/,
  /\b(cota|cotas|quota|quotas|saldo|limite|limites|usage)\b/,
  /\bhow\s+much\s+quota\b/,
  /\bavailable\s+quota\b/,
  /\brate\s+limit(s)?\b/,
];

const ERRORS_PATTERNS: readonly RegExp[] = [
  /\b(erro|erros|falha|falhas|falhou|falharam)\b/,
  /\b(error|errors|failure|failures|failed)\b/,
  /\bo\s+que\s+falhou\b/,
  /\bwhat\s+failed\b/,
  /\b(quarentena|quarantined)\b/,
];

const VALIDATED_PATTERNS: readonly RegExp[] = [
  /\b(validado|validada|validacao|verificado|verificada|verificacao)\b/,
  /\b(verified|validation|verification|verify)\b/,
  /\bo\s+que\s+foi\s+validado\b/,
  /\btestes\s+passaram\b/,
  /\bwhat\s+was\s+(verified|validated)\b/,
  /\btests?\s+pass(ed)?\b/,
];

const CHANGES_PATTERNS: readonly RegExp[] = [
  /\bo\s+que\s+mudou\b/,
  /\b(mudanca|mudancas|alteracao|alteracoes|diff)\b/,
  /\bgit\s+status\b/,
  /\bwhat\s+changed\b/,
  /\b(changed|changes)\b/,
];

const PENDING_PATTERNS: readonly RegExp[] = [
  /\bo\s+que\s+falta(\s+na\s+spec)?\b/,
  /\b(pendente|pendentes|pendencia|pendencias|spec|especificacao)\b/,
  /\bwhat\s+is\s+left\b/,
  /\bwhats\s+left\b/,
  /\b(pending|checklist)\b/,
];

const LAST_TASK_PATTERNS: readonly RegExp[] = [
  /\bultima\s+tarefa\b/,
  /\blast\s+task\b/,
  /\btarefa\s+atual\b/,
  /\bcurrent\s+task\b/,
  /\b(tarefa|tarefas|task|tasks)\b/,
];

function matchesAny(normalized: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(normalized));
}

/**
 * Pure, deterministic, zero-LLM Layer 0 intent classifier for Chat Central.
 * Never calls an LLM or external process; unrecognized inputs resolve to `'unknown'`.
 */
export function classifyChatIntent(text: string): ChatIntent {
  const normalized = normalizeChatQuery(text);
  if (normalized.length === 0) {
    return 'unknown';
  }

  if (matchesAny(normalized, QUOTA_PATTERNS)) {
    return 'quota';
  }
  if (matchesAny(normalized, ERRORS_PATTERNS)) {
    return 'errors';
  }
  if (matchesAny(normalized, VALIDATED_PATTERNS)) {
    return 'validated';
  }
  if (matchesAny(normalized, CHANGES_PATTERNS)) {
    return 'changes';
  }
  if (matchesAny(normalized, PENDING_PATTERNS)) {
    return 'pending';
  }
  if (matchesAny(normalized, LAST_TASK_PATTERNS)) {
    return 'last_task';
  }

  return 'unknown';
}
