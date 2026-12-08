import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '../store/ui';
import {
  createFormatters,
  detectLocale,
  fmt,
  getLocale,
  plural,
  setLocale,
  t,
  translate,
  translateWithCatalogs,
  useT,
} from './index';
import { en } from './locales/en';

describe('translate / t', () => {
  beforeEach(() => {
    setLocale('en');
  });

  it('resolves the same key in the three languages', () => {
    expect(translate('en', 'workspace.activity.settings')).toBe('Settings');
    expect(translate('pt-BR', 'workspace.activity.settings')).toBe('Configurações');
    expect(translate('es', 'workspace.activity.settings')).toBe('Configuración');
  });

  it('interpolates {name} placeholders and leaves unknown placeholders intact', () => {
    const catalogs = { en: { 'x.hi': 'Hi {who}, {n} items, {missing}' } };
    expect(translateWithCatalogs('en', 'x.hi', { who: 'Ana', n: 3 }, catalogs)).toBe(
      'Hi Ana, 3 items, {missing}',
    );
  });

  it('falls back to en for a key missing at runtime, then to the key itself, warning in dev', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const catalogs = {
      en: { 'only.en': 'English only' },
      'pt-BR': {},
      es: {},
    };
    expect(translateWithCatalogs('es', 'only.en', undefined, catalogs)).toBe('English only');
    expect(translateWithCatalogs('es', 'nowhere', undefined, catalogs)).toBe('nowhere');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('non-hook t follows setLocale and keeps document.lang in sync', () => {
    setLocale('pt-BR');
    expect(getLocale()).toBe('pt-BR');
    expect(t('nav.explorer')).toBe('Explorador');
    expect(document.documentElement.lang).toBe('pt-BR');
    setLocale('es');
    expect(t('nav.explorer')).toBe('Explorador');
    expect(t('settings.title')).toBe('Configuración');
    expect(document.documentElement.lang).toBe('es');
    setLocale('en');
    expect(document.documentElement.lang).toBe('en');
  });
});

describe('plural', () => {
  it('picks one/other per language and interpolates {count}', () => {
    expect(plural('sessions.count', 1, 'pt-BR')).toBe('1 sessão');
    expect(plural('sessions.count', 2, 'pt-BR')).toBe('2 sessões');
    expect(plural('sessions.count', 1, 'es')).toBe('1 sesión');
    expect(plural('sessions.count', 2, 'es')).toBe('2 sesiones');
    expect(plural('sessions.count', 1, 'en')).toBe('1 session');
    expect(plural('sessions.count', 5, 'en')).toBe('5 sessions');
  });

  it('uses the optional .zero form when present and formats big counts per locale', () => {
    expect(plural('sessions.count', 0, 'en')).toBe('No sessions');
    expect(plural('sessions.count', 1500, 'pt-BR')).toBe('1.500 sessões');
    expect(plural('sessions.count', 1500, 'en')).toBe('1,500 sessions');
  });
});

describe('fmt (Intl formatters)', () => {
  it('formats decimals per language: 1,5 vs 1.5', () => {
    expect(createFormatters('pt-BR').number(1.5)).toBe('1,5');
    expect(createFormatters('es').number(1.5)).toBe('1,5');
    expect(createFormatters('en').number(1.5)).toBe('1.5');
  });

  it('formats percent from a fraction', () => {
    expect(createFormatters('en').percent(0.425, { maximumFractionDigits: 1 })).toBe('42.5%');
    expect(createFormatters('pt-BR').percent(0.425, { maximumFractionDigits: 1 })).toBe('42,5%');
  });

  it('formats dates, times and relative time with Intl', () => {
    const date = new Date(Date.UTC(2026, 11, 8, 15, 30));
    const opts = { timeZone: 'UTC' } as const;
    expect(createFormatters('en').date(date, { ...opts, dateStyle: 'medium' })).toBe('Dec 8, 2026');
    expect(createFormatters('pt-BR').date(date, { ...opts, dateStyle: 'medium' })).toBe(
      '8 de dez. de 2026',
    );
    expect(createFormatters('es').date(date, { ...opts, dateStyle: 'medium' })).toBe('8 dic 2026');
    expect(createFormatters('en').time(date, opts)).toMatch(/3:30\s?PM/);
    expect(createFormatters('pt-BR').time(date, opts)).toBe('15:30');
    const always = { numeric: 'always' } as const;
    expect(createFormatters('en').relative(-2, 'day', always)).toBe('2 days ago');
    expect(createFormatters('pt-BR').relative(-2, 'day', always)).toBe('há 2 dias');
    expect(createFormatters('es').relative(-2, 'day', always)).toBe('hace 2 días');
    expect(createFormatters('en').relative(-1, 'day')).toBe('yesterday');
  });

  it('caches one formatter set per language', () => {
    expect(createFormatters('es')).toBe(createFormatters('es'));
    expect(createFormatters('es')).not.toBe(createFormatters('en'));
  });

  it('module-level fmt follows the current locale', () => {
    setLocale('pt-BR');
    expect(fmt.number(1.5)).toBe('1,5');
    setLocale('en');
    expect(fmt.number(1.5)).toBe('1.5');
  });
});

describe('detectLocale', () => {
  it('maps navigator languages: pt* -> pt-BR, es* -> es, anything else -> en', () => {
    expect(detectLocale('pt-BR')).toBe('pt-BR');
    expect(detectLocale('pt-PT')).toBe('pt-BR');
    expect(detectLocale('pt')).toBe('pt-BR');
    expect(detectLocale('es-MX')).toBe('es');
    expect(detectLocale('es')).toBe('es');
    expect(detectLocale('en-US')).toBe('en');
    expect(detectLocale('de-DE')).toBe('en');
    expect(detectLocale(undefined)).toBe('en');
    expect(detectLocale(['fr-FR', 'es-AR'])).toBe('es');
  });
});

let mounts = 0;

function Probe() {
  const { t: tt, plural: pl, fmt: f, locale } = useT();
  useEffect(() => {
    mounts += 1;
  }, []);
  return (
    <div>
      <span data-testid="lang">{locale}</span>
      <h1>{tt('settings.title')}</h1>
      <p>{pl('sessions.count', 2)}</p>
      <small>{f.number(1.5)}</small>
    </div>
  );
}

describe('useT', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });
  afterEach(() => {
    useUiStore.getState().reset();
  });

  it('re-renders with the new language without remounting the tree', () => {
    mounts = 0;
    render(<Probe />);
    expect(screen.getByRole('heading')).toHaveTextContent('Configurações');
    const heading = screen.getByRole('heading');

    act(() => useUiStore.getState().setLocale('en'));
    expect(screen.getByRole('heading')).toHaveTextContent('Settings');
    expect(screen.getByText('2 sessions')).toBeInTheDocument();
    expect(screen.getByText('1.5')).toBeInTheDocument();

    act(() => useUiStore.getState().setLocale('es'));
    expect(screen.getByRole('heading')).toHaveTextContent('Configuración');
    expect(screen.getByText('2 sesiones')).toBeInTheDocument();
    expect(screen.getByText('1,5')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('es');

    // same DOM node: the tree was updated, not remounted
    expect(screen.getByRole('heading')).toBe(heading);
    expect(mounts).toBe(1);
  });
});

describe('catalog sanity', () => {
  it('exposes message keys through the en catalog', () => {
    expect(Object.keys(en).length).toBeGreaterThan(200);
  });
});
