import { useMemo } from 'react';
import { useUiStore } from '../store/ui';
import {
  createFormatters,
  type Formatters,
  type Locale,
  type MessageKey,
  type MessageParams,
  type PluralKey,
  pluralFor,
  translate,
} from './core';

export {
  applyLocale,
  createFormatters,
  DEFAULT_LOCALE,
  detectLocale,
  type Formatters,
  fmt,
  getLocale,
  isLocale,
  LOCALE_STORAGE_KEY,
  LOCALES,
  type Locale,
  type MessageKey,
  type MessageParams,
  type PluralKey,
  plural,
  readStoredLocale,
  rememberLocale,
  t,
  translate,
  translateWithCatalogs,
} from './core';

/** Switches the UI language (store, `<html lang>`, module-level `t`) without reloading. */
export function setLocale(locale: Locale): void {
  useUiStore.getState().setLocale(locale);
}

export interface UseT {
  locale: Locale;
  t: (key: MessageKey, params?: MessageParams) => string;
  plural: (key: PluralKey, count: number, params?: MessageParams) => string;
  fmt: Formatters;
}

/** React hook: re-renders when the ui-store locale changes, no remount needed. */
export function useT(): UseT {
  const locale = useUiStore((state) => state.locale);
  return useMemo(
    () => ({
      locale,
      t: (key, params) => translate(locale, key, params),
      plural: (key, count, params) => pluralFor(locale, key, count, params),
      fmt: createFormatters(locale),
    }),
    [locale],
  );
}
