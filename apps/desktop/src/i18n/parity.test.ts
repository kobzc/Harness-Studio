import { describe, expect, it } from 'vitest';
import { en } from './locales/en';
import { es } from './locales/es';
import { ptBR } from './locales/pt-BR';

const CATALOGS = { en, 'pt-BR': ptBR, es } as const;

/** Sorted `{name}` placeholder names used by a message. */
export function placeholders(message: string): string[] {
  return [...new Set([...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? ''))].sort();
}

describe('i18n catalog parity (ADR-0022)', () => {
  const enKeys = Object.keys(en).sort();

  it('extracts placeholder names', () => {
    expect(placeholders('Hi {who}, {n} of {n}')).toEqual(['n', 'who']);
    expect(placeholders('plain')).toEqual([]);
  });

  for (const locale of ['pt-BR', 'es'] as const) {
    const catalog: Readonly<Record<string, string>> = CATALOGS[locale];

    it(`${locale} has exactly the same keys as en`, () => {
      const keys = Object.keys(catalog).sort();
      expect(keys.filter((key) => !enKeys.includes(key))).toEqual([]);
      expect(enKeys.filter((key) => !keys.includes(key))).toEqual([]);
    });

    it(`${locale} uses the same {placeholders} as en for every key`, () => {
      const mismatches = enKeys
        .filter((key) => catalog[key] !== undefined)
        .filter(
          (key) =>
            placeholders(catalog[key] ?? '').join(',') !==
            placeholders((en as Readonly<Record<string, string>>)[key] ?? '').join(','),
        );
      expect(mismatches).toEqual([]);
    });

    it(`${locale} has no empty messages`, () => {
      const empty = Object.entries(catalog)
        .filter(([, value]) => value.trim().length === 0)
        .map(([key]) => key);
      expect(empty).toEqual([]);
    });
  }

  it('every plural group has both .one and .other', () => {
    const bases = new Set(
      enKeys.filter((key) => key.endsWith('.one')).map((key) => key.replace(/\.one$/, '')),
    );
    expect(bases.size).toBeGreaterThan(0);
    for (const base of bases) {
      expect(enKeys, `${base}.one`).toContain(`${base}.one`);
      expect(enKeys, `${base}.other`).toContain(`${base}.other`);
    }
  });

  it('plural messages interpolate {count}', () => {
    const pluralKeys = enKeys.filter((key) => {
      const base = key.replace(/\.(one|other)$/, '');
      return enKeys.includes(`${base}.one`) && key !== base;
    });
    for (const key of pluralKeys) {
      for (const locale of ['en', 'pt-BR', 'es'] as const) {
        expect(
          placeholders((CATALOGS[locale] as Readonly<Record<string, string>>)[key] ?? ''),
          `${locale}:${key}`,
        ).toContain('count');
      }
    }
  });

  it('keeps technical/brand names untranslated where the three languages agree', () => {
    for (const locale of ['pt-BR', 'es'] as const) {
      expect(CATALOGS[locale]['app.name']).toBe('Harness Studio');
    }
  });
});
