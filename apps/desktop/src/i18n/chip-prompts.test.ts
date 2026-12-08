import { describe, expect, it } from 'vitest';
// Plain-data/pure imports: the core classifier has no Node dependency (only a type import).
import {
  classifyChatIntent,
  DEFAULT_QUICK_CHIPS,
} from '../../../../packages/core/src/chat-l0/intents';
import { en } from './locales/en';
import { es } from './locales/es';
import { ptBR } from './locales/pt-BR';

const CATALOGS = { en, 'pt-BR': ptBR, es } as const;

describe('desktop quick-chip prompts stay aligned with the core classifier', () => {
  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    for (const chip of DEFAULT_QUICK_CHIPS) {
      it(`${locale}: chat.chip.${chip.intent}.prompt classifies as ${chip.intent}`, () => {
        const prompt = (catalog as Record<string, string>)[`chat.chip.${chip.intent}.prompt`];
        expect(prompt, 'catalog key exists').toBeTypeOf('string');
        expect(classifyChatIntent(prompt as string)).toBe(chip.intent);
      });
    }
  }

  it('the catalogs carry exactly the core chips (no extra or missing chip.*.prompt key)', () => {
    const core = DEFAULT_QUICK_CHIPS.map((chip) => `chat.chip.${chip.intent}.prompt`).sort();
    for (const catalog of Object.values(CATALOGS)) {
      const keys = Object.keys(catalog)
        .filter((key) => /^chat\.chip\..+\.prompt$/.test(key))
        .sort();
      expect(keys).toEqual(core);
    }
  });

  it('the catalog prompts equal the core chip prompts for the same locale', () => {
    for (const chip of DEFAULT_QUICK_CHIPS) {
      expect(en[`chat.chip.${chip.intent}.prompt` as keyof typeof en]).toBe(chip.prompt.en);
      expect(ptBR[`chat.chip.${chip.intent}.prompt` as keyof typeof en]).toBe(chip.prompt['pt-BR']);
      expect(es[`chat.chip.${chip.intent}.prompt` as keyof typeof en]).toBe(chip.prompt.es);
    }
  });
});
