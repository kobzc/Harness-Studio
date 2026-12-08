import type { AppLocale } from '@hs/protocol';
import { en, type MessageKey } from './locales/en';
import { es } from './locales/es';
import { ptBR } from './locales/pt-BR';

/**
 * i18n core (ADR-0022): catalogs, interpolation, plurals and Intl formatters.
 * Pure and store-independent so `store/ui.ts` can sync the active locale without an import cycle.
 */
export type Locale = AppLocale;
export type { MessageKey };

export const LOCALES: readonly Locale[] = ['pt-BR', 'en', 'es'];
export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_STORAGE_KEY = 'hs.locale';

export type MessageParams = Readonly<Record<string, string | number>>;

/** Base keys that have `.one` and `.other` variants (`sessions.count`). */
export type PluralKey = MessageKey extends infer K
  ? K extends `${infer Base}.one`
    ? Base
    : never
  : never;

type Catalog = Readonly<Record<string, string>>;
export interface Catalogs {
  en: Catalog;
  'pt-BR'?: Catalog;
  es?: Catalog;
}

const CATALOGS: Catalogs = { en, 'pt-BR': ptBR, es };

// Intl tags: plain `es` (decimal comma) is used for Latin-American neutral Spanish.
const INTL_TAG: Readonly<Record<Locale, string>> = { 'pt-BR': 'pt-BR', en: 'en', es: 'es' };

const warned = new Set<string>();
function warnMissing(locale: Locale, key: string): void {
  if (!import.meta.env?.DEV) {
    return;
  }
  const id = `${locale}:${key}`;
  if (warned.has(id)) {
    return;
  }
  warned.add(id);
  console.warn(`[i18n] missing key "${key}" for locale "${locale}"; falling back to en`);
}

function interpolate(template: string, params?: MessageParams): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export function translateWithCatalogs(
  locale: Locale,
  key: string,
  params: MessageParams | undefined,
  catalogs: Catalogs,
): string {
  const own = catalogs[locale]?.[key];
  if (own !== undefined && own.length > 0) {
    return interpolate(own, params);
  }
  if (locale !== 'en') {
    warnMissing(locale, key);
  }
  const fallback = catalogs.en[key];
  if (fallback !== undefined && fallback.length > 0) {
    return interpolate(fallback, params);
  }
  warnMissing('en', key);
  return key;
}

export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  return translateWithCatalogs(locale, key, params, CATALOGS);
}

export interface Formatters {
  number(value: number, options?: Intl.NumberFormatOptions): string;
  /** Takes a fraction: `0.425` -> "42.5%" (pass `maximumFractionDigits` for decimals). */
  percent(fraction: number, options?: Intl.NumberFormatOptions): string;
  date(value: Date | number | string, options?: Intl.DateTimeFormatOptions): string;
  time(value: Date | number | string, options?: Intl.DateTimeFormatOptions): string;
  relative(
    value: number,
    unit: Intl.RelativeTimeFormatUnit,
    options?: Intl.RelativeTimeFormatOptions,
  ): string;
}

const formatterCache = new Map<Locale, Formatters>();

function toDate(value: Date | number | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Formatter set for a language; `Intl` instances are cached per language and option set. */
export function createFormatters(locale: Locale): Formatters {
  const cached = formatterCache.get(locale);
  if (cached) {
    return cached;
  }
  const tag = INTL_TAG[locale];
  const numberFormats = new Map<string, Intl.NumberFormat>();
  const dateFormats = new Map<string, Intl.DateTimeFormat>();
  const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

  const numberFormat = (options?: Intl.NumberFormatOptions) => {
    const id = JSON.stringify(options ?? {});
    let format = numberFormats.get(id);
    if (!format) {
      format = new Intl.NumberFormat(tag, options);
      numberFormats.set(id, format);
    }
    return format;
  };
  const dateFormat = (options: Intl.DateTimeFormatOptions) => {
    const id = JSON.stringify(options);
    let format = dateFormats.get(id);
    if (!format) {
      format = new Intl.DateTimeFormat(tag, options);
      dateFormats.set(id, format);
    }
    return format;
  };

  const formatters: Formatters = {
    number: (value, options) => numberFormat(options).format(value),
    percent: (fraction, options) => numberFormat({ style: 'percent', ...options }).format(fraction),
    date: (value, options) => dateFormat(options ?? { dateStyle: 'medium' }).format(toDate(value)),
    time: (value, options) => dateFormat({ timeStyle: 'short', ...options }).format(toDate(value)),
    relative: (value, unit, options) => {
      const id = JSON.stringify(options ?? {});
      let format = relativeFormats.get(id);
      if (!format) {
        format = new Intl.RelativeTimeFormat(tag, { numeric: 'auto', ...options });
        relativeFormats.set(id, format);
      }
      return format.format(value, unit);
    },
  };
  formatterCache.set(locale, formatters);
  return formatters;
}

const pluralRulesCache = new Map<Locale, Intl.PluralRules>();

/**
 * Picks `${key}.zero` (only when `count === 0` and present), else the `Intl.PluralRules`
 * category (`one`/`other`...), and interpolates `{count}` (locale-formatted) plus `params`.
 */
export function pluralFor(
  locale: Locale,
  key: PluralKey,
  count: number,
  params?: MessageParams,
): string {
  let rules = pluralRulesCache.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(INTL_TAG[locale]);
    pluralRulesCache.set(locale, rules);
  }
  const fullParams: MessageParams = {
    count: createFormatters(locale).number(count),
    ...params,
  };
  const category = rules.select(count);
  const candidates: string[] = [];
  if (count === 0) {
    candidates.push(`${key}.zero`);
  }
  candidates.push(`${key}.${category}`, `${key}.other`);
  for (const candidate of candidates) {
    const own = CATALOGS[locale]?.[candidate];
    if (own !== undefined && own.length > 0) {
      return interpolate(own, fullParams);
    }
  }
  return translateWithCatalogs(locale, `${key}.other`, fullParams, CATALOGS);
}

/** First-run language from `navigator.language`: `pt*` -> pt-BR, `es*` -> es, otherwise en. */
export function detectLocale(languages?: string | readonly string[] | null | undefined): Locale {
  const list =
    typeof languages === 'string'
      ? [languages]
      : (languages ?? (typeof navigator === 'undefined' ? [] : [navigator.language]));
  for (const raw of list) {
    const lang = raw.toLowerCase();
    if (lang.startsWith('pt')) {
      return 'pt-BR';
    }
    if (lang.startsWith('es')) {
      return 'es';
    }
    if (lang.startsWith('en')) {
      return 'en';
    }
  }
  return DEFAULT_LOCALE;
}

export function isLocale(value: unknown): value is Locale {
  return value === 'pt-BR' || value === 'en' || value === 'es';
}

export function readStoredLocale(): Locale | null {
  try {
    const value = localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}

let currentLocale: Locale = 'pt-BR';

export function getLocale(): Locale {
  return currentLocale;
}

/**
 * Applies a locale to the module-level state and `<html lang>`.
 * React components should switch language through the ui store (`setLocale`), which calls this.
 */
export function applyLocale(locale: Locale): void {
  currentLocale = locale;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

/** Mirrors an explicit choice (settings or hydration) for the next pre-paint boot. */
export function rememberLocale(locale: Locale): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // storage unavailable: the core settings remain the source of truth
  }
}

/** Non-React translator bound to the current locale. */
export function t(key: MessageKey, params?: MessageParams): string {
  return translate(currentLocale, key, params);
}

export function plural(
  key: PluralKey,
  count: number,
  localeOrParams?: Locale | MessageParams,
  params?: MessageParams,
): string {
  if (typeof localeOrParams === 'string') {
    return pluralFor(localeOrParams, key, count, params);
  }
  return pluralFor(currentLocale, key, count, localeOrParams);
}

/** Formatters bound to the current locale (non-React code). */
export const fmt: Formatters = {
  number: (value, options) => createFormatters(currentLocale).number(value, options),
  percent: (fraction, options) => createFormatters(currentLocale).percent(fraction, options),
  date: (value, options) => createFormatters(currentLocale).date(value, options),
  time: (value, options) => createFormatters(currentLocale).time(value, options),
  relative: (value, unit, options) =>
    createFormatters(currentLocale).relative(value, unit, options),
};
