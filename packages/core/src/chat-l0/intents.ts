import type { AppLocale, ChatIntent } from '@hs/protocol';

export type ChatLocale = AppLocale;

export interface QuickChipDefinition {
  readonly intent: Exclude<ChatIntent, 'unknown'>;
  readonly label: Readonly<Record<ChatLocale, string>>;
  readonly prompt: Readonly<Record<ChatLocale, string>>;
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
      es: '¿Cuánto tengo disponible?',
    },
    prompt: {
      'pt-BR': 'Quanto tenho disponível?',
      en: 'How much quota is available?',
      es: '¿Cuánto tengo disponible?',
    },
  },
  {
    intent: 'changes',
    label: {
      'pt-BR': 'O que mudou?',
      en: 'What changed?',
      es: '¿Qué cambió?',
    },
    prompt: {
      'pt-BR': 'O que mudou?',
      en: 'What changed?',
      es: '¿Qué cambió?',
    },
  },
  {
    intent: 'validated',
    label: {
      'pt-BR': 'O que foi validado?',
      en: 'What was verified?',
      es: '¿Qué está validado?',
    },
    prompt: {
      'pt-BR': 'O que foi validado?',
      en: 'What was verified?',
      es: '¿Qué está validado?',
    },
  },
  {
    intent: 'pending',
    label: {
      'pt-BR': 'O que falta na Spec?',
      en: 'What is left in the Spec?',
      es: '¿Qué falta en la Spec?',
    },
    prompt: {
      'pt-BR': 'O que falta na Spec?',
      en: 'What is left in the Spec?',
      es: '¿Qué falta en la Spec?',
    },
  },
  {
    intent: 'last_task',
    label: {
      'pt-BR': 'Última tarefa',
      en: 'Last task',
      es: 'Última tarea',
    },
    prompt: {
      'pt-BR': 'Qual foi a última tarefa?',
      en: 'What was the last task?',
      es: '¿Cuál fue la última tarea?',
    },
  },
  {
    intent: 'errors',
    label: {
      'pt-BR': 'Erros recentes',
      en: 'Recent errors',
      es: 'Errores recientes',
    },
    prompt: {
      'pt-BR': 'Quais erros ocorreram?',
      en: 'What failed recently?',
      es: '¿Qué errores ocurrieron?',
    },
  },
  {
    intent: 'storage_status',
    label: { 'pt-BR': 'Armazenamento', en: 'Storage', es: 'Almacenamiento' },
    prompt: {
      'pt-BR': 'Como está o armazenamento local?',
      en: 'How much local storage is in use?',
      es: '¿Cuánto almacenamiento local se usa?',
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

type ChatLanguage = ChatLocale;
type ClassifiableIntent = Exclude<ChatIntent, 'unknown' | 'project_files'>;

/**
 * Synonym tables per intent and language (ADR-0022 §6). Patterns run against normalized text
 * (lowercase, accents stripped), so they are written unaccented. The classifier tries every
 * language regardless of the UI locale; the locale only affects the language of the answer.
 */
const INTENT_PATTERNS: Readonly<
  Record<ClassifiableIntent, Readonly<Record<ChatLanguage, readonly RegExp[]>>>
> = {
  storage_status: {
    'pt-BR': [/\barmazenamento\b/, /\bespaco em disco\b/, /\buso de memoria\b/],
    en: [/\bstorage\b/, /\bdisk space\b/, /\bmemory usage\b/],
    es: [/\balmacenamiento\b/, /\bespacio en disco\b/, /\buso de memoria\b/],
  },
  quota: {
    'pt-BR': [
      /\bquanto\s+tenho(\s+disponivel)?\b/,
      /\bdisponivel\b/,
      /\b(cota|cotas|quota|quotas|saldo|limite|limites|usage)\b/,
    ],
    en: [
      /\bhow\s+much\s+quota\b/,
      // Bare "available" is not a quota question ("is the file available?").
      /\bavailable\s+(quota|quotas|limit|limits|usage)\b/,
      /\bhow\s+much\b.*\bavailable\b/,
      /\brate\s+limit(s)?\b/,
    ],
    es: [
      /\bcuanto\s+tengo(\s+disponible)?\b/,
      /\bcuanto\s+(me\s+)?queda\b/,
      /\bdisponibles?\b/,
      // Bare "uso" collides with Portuguese "como uso o Git".
      /\b(cuota|cuotas|saldo|limite|limites)\b/,
      /\buso\s+de\s+(la\s+)?(cuota|cuotas)\b/,
    ],
  },
  errors: {
    'pt-BR': [
      /\b(erro|erros|falha|falhas|falhou|falharam)\b/,
      /\bo\s+que\s+falhou\b/,
      /\bquarentena\b/,
    ],
    en: [/\b(error|errors|failure|failures|failed)\b/, /\bwhat\s+failed\b/, /\bquarantined\b/],
    es: [
      /\b(error|errores|fallo|fallos|fallido|fallidos|fallaron)\b/,
      /\bque\s+fallo\b/,
      /\bultimo\s+error\b/,
      /\bcuarentena\b/,
    ],
  },
  validated: {
    'pt-BR': [
      /\b(validado|validada|validacao|verificado|verificada|verificacao)\b/,
      /\bo\s+que\s+foi\s+validado\b/,
      /\btestes\s+passaram\b/,
    ],
    en: [
      /\b(verified|validation|verification|verify)\b/,
      /\bwhat\s+was\s+(verified|validated)\b/,
      /\btests?\s+pass(ed)?\b/,
    ],
    es: [
      /\b(validado|validada|validados|validadas|validacion|verificado|verificada|verificacion)\b/,
      /\bque\s+esta\s+validado\b/,
      /\blas\s+pruebas\s+pasaron\b/,
    ],
  },
  changes: {
    'pt-BR': [/\bo\s+que\s+mudou\b/, /\b(mudanca|mudancas|alteracao|alteracoes|diff)\b/],
    en: [/\bgit\s+status\b/, /\bwhat\s+changed\b/, /\b(changed|changes)\b/],
    es: [
      /\bque\s+cambio\b/,
      /\b(cambio|cambios|modificacion|modificaciones|diff)\b/,
      /\bestado\s+de\s+git\b/,
    ],
  },
  pending: {
    'pt-BR': [
      /\bo\s+que\s+falta(\s+na\s+spec)?\b/,
      /\b(pendente|pendentes|pendencia|pendencias|spec|especificacao)\b/,
    ],
    en: [/\bwhat\s+is\s+left\b/, /\bwhats\s+left\b/, /\b(pending|checklist)\b/],
    es: [/\bque\s+falta\b/, /\b(pendiente|pendientes|especificacion)\b/, /\bpor\s+hacer\b/],
  },
  last_task: {
    'pt-BR': [/\bultima\s+tarefa\b/, /\btarefa\s+atual\b/, /\b(tarefa|tarefas)\b/],
    en: [/\blast\s+task\b/, /\bcurrent\s+task\b/, /\b(task|tasks)\b/],
    es: [/\bultima\s+tarea\b/, /\btarea\s+actual\b/, /\b(tarea|tareas)\b/],
  },
};

/** Evaluation order; the first intent with a matching synonym wins. */
const INTENT_PRIORITY: readonly ClassifiableIntent[] = [
  'storage_status',
  'quota',
  'errors',
  'validated',
  'changes',
  'pending',
  'last_task',
];

const INTENT_TABLE: ReadonlyArray<readonly [ClassifiableIntent, readonly RegExp[]]> =
  INTENT_PRIORITY.map((intent) => [
    intent,
    [
      ...INTENT_PATTERNS[intent]['pt-BR'],
      ...INTENT_PATTERNS[intent].en,
      ...INTENT_PATTERNS[intent].es,
    ],
  ]);

function matchesAny(normalized: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(normalized));
}

/**
 * Pure, deterministic, zero-LLM Layer 0 intent classifier for Chat Central.
 * Never calls an LLM or external process; unrecognized inputs resolve to `'unknown'`.
 */
export function classifyChatIntent(text: string): ClassifiableIntent | 'unknown' {
  const normalized = normalizeChatQuery(text);
  if (normalized.length === 0) {
    return 'unknown';
  }

  for (const [intent, patterns] of INTENT_TABLE) {
    if (matchesAny(normalized, patterns)) {
      return intent;
    }
  }

  return 'unknown';
}
