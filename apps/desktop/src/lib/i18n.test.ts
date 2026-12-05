import { describe, expect, it } from 'vitest';
import { EN_MESSAGES, PT_BR_MESSAGES, translate, translateWithCatalogs } from './i18n';

describe('i18n', () => {
  it('resolves pt-BR and en dictionaries for core UI keys', () => {
    expect(translate('pt-BR', 'nav.overview')).toBe('Visão Geral');
    expect(translate('en', 'nav.overview')).toBe('Overview');
    expect(translate('pt-BR', 'settings.title')).toBe('Configurações');
    expect(translate('en', 'settings.title')).toBe('Settings');
  });

  it('falls back strictly from pt-BR to en when a key is missing in pt-BR', () => {
    const resolved = translateWithCatalogs('pt-BR', 'only.in.english', {
      'pt-BR': { 'nav.overview': 'Visão Geral' },
      en: {
        'nav.overview': 'Overview',
        'only.in.english': 'English Fallback Label',
      },
    });
    expect(resolved).toBe('English Fallback Label');
  });

  it('returns the raw key when absent from both pt-BR and en catalogs', () => {
    expect(translate('pt-BR', 'nonexistent.key')).toBe('nonexistent.key');
  });

  it('contains all 7 navigation keys in both catalogs', () => {
    const navKeys = [
      'nav.overview',
      'nav.dispatcher',
      'nav.explorer',
      'nav.tasks',
      'nav.routing',
      'nav.promptlab',
      'nav.sessions',
    ];
    for (const key of navKeys) {
      expect(EN_MESSAGES[key]).toBeTruthy();
      expect(PT_BR_MESSAGES[key]).toBeTruthy();
    }
  });
});
