import { describe, expect, it } from 'vitest';
import { classifyChatIntent, DEFAULT_QUICK_CHIPS } from './intents.js';

describe('classifyChatIntent (Camada 0 deterministic router)', () => {
  it('classifies canonical PT-BR queries into the expected intents', () => {
    expect(classifyChatIntent('quanto tenho disponível?')).toBe('quota');
    expect(classifyChatIntent('o que mudou?')).toBe('changes');
    expect(classifyChatIntent('o que foi validado?')).toBe('validated');
    expect(classifyChatIntent('o que falta na Spec?')).toBe('pending');
    expect(classifyChatIntent('última tarefa')).toBe('last_task');
    expect(classifyChatIntent('erros')).toBe('errors');
  });

  it('matches PT-BR queries regardless of case, accents, and punctuation', () => {
    expect(classifyChatIntent('QUANTO TENHO DISPONIVEL???')).toBe('quota');
    expect(classifyChatIntent('cotas e limites')).toBe('quota');
    expect(classifyChatIntent('Saldo de cota')).toBe('quota');

    expect(classifyChatIntent('Quais alteracoes existem?')).toBe('changes');
    expect(classifyChatIntent('mudancas no repo')).toBe('changes');
    expect(classifyChatIntent('git status')).toBe('changes');
    expect(classifyChatIntent('ver diff')).toBe('changes');

    expect(classifyChatIntent('Verificacao recente')).toBe('validated');
    expect(classifyChatIntent('os testes passaram?')).toBe('validated');

    expect(classifyChatIntent('O que falta fazer?')).toBe('pending');
    expect(classifyChatIntent('itens pendentes na spec')).toBe('pending');

    expect(classifyChatIntent('Qual foi a ultima tarefa?')).toBe('last_task');
    expect(classifyChatIntent('tarefa atual')).toBe('last_task');
    expect(classifyChatIntent('listar tarefas')).toBe('last_task');

    expect(classifyChatIntent('O que falhou?')).toBe('errors');
    expect(classifyChatIntent('Quais falhas ocorreram?')).toBe('errors');
  });

  it('classifies English equivalent queries accurately', () => {
    expect(classifyChatIntent('How much quota is available?')).toBe('quota');
    expect(classifyChatIntent('check usage limits')).toBe('quota');

    expect(classifyChatIntent('What changed?')).toBe('changes');
    expect(classifyChatIntent('show changes')).toBe('changes');

    expect(classifyChatIntent('What was verified?')).toBe('validated');
    expect(classifyChatIntent('validation status')).toBe('validated');

    expect(classifyChatIntent('What is left in the spec?')).toBe('pending');
    expect(classifyChatIntent('pending items')).toBe('pending');

    expect(classifyChatIntent('What was the last task?')).toBe('last_task');
    expect(classifyChatIntent('What failed?')).toBe('errors');
    expect(classifyChatIntent('recent errors and failures')).toBe('errors');
  });

  it('routes arbitrary unmatched or empty prompts to unknown without LLM fallback', () => {
    expect(classifyChatIntent('')).toBe('unknown');
    expect(classifyChatIntent('   ')).toBe('unknown');
    expect(classifyChatIntent('explique o algoritmo de Dijkstra em detalhes')).toBe('unknown');
    expect(classifyChatIntent('write a haiku about TypeScript')).toBe('unknown');
    expect(classifyChatIntent('olá, tudo bem?')).toBe('unknown');
  });

  it('keeps every DEFAULT_QUICK_CHIPS prompt aligned with classifyChatIntent', () => {
    expect(DEFAULT_QUICK_CHIPS.length).toBeGreaterThanOrEqual(4);
    for (const chip of DEFAULT_QUICK_CHIPS) {
      expect(classifyChatIntent(chip.prompt['pt-BR'])).toBe(chip.intent);
      expect(classifyChatIntent(chip.prompt.en)).toBe(chip.intent);
      expect(classifyChatIntent(chip.prompt.es)).toBe(chip.intent);
      expect(chip.label.es.length).toBeGreaterThan(0);
    }
  });

  it('classifies the Gate Zero-Cota questions and synonyms in Spanish', () => {
    expect(classifyChatIntent('¿Cuánto tengo disponible?')).toBe('quota');
    expect(classifyChatIntent('cuota restante')).toBe('quota');
    expect(classifyChatIntent('mi límite')).toBe('quota');
    expect(classifyChatIntent('saldo')).toBe('quota');

    expect(classifyChatIntent('¿Qué cambió?')).toBe('changes');
    expect(classifyChatIntent('ver cambios')).toBe('changes');

    expect(classifyChatIntent('¿Qué falta?')).toBe('pending');
    expect(classifyChatIntent('tareas pendientes')).toBe('pending');

    expect(classifyChatIntent('último error')).toBe('errors');
    expect(classifyChatIntent('errores')).toBe('errors');
    expect(classifyChatIntent('¿Qué falló?')).toBe('errors');

    expect(classifyChatIntent('¿Qué está validado?')).toBe('validated');
    expect(classifyChatIntent('verificación reciente')).toBe('validated');

    expect(classifyChatIntent('última tarea')).toBe('last_task');
    expect(classifyChatIntent('¿Cuál fue la última tarea?')).toBe('last_task');
  });

  it('classifies the 4 Gate questions equally in all three languages regardless of locale', () => {
    const gate: Record<string, string[]> = {
      quota: ['quanto tenho disponível', 'how much do I have available', 'cuánto tengo disponible'],
      changes: ['o que mudou', 'what changed', 'qué cambió'],
      pending: ['o que falta', 'what is left', 'qué falta'],
      errors: ['último erro', 'last error', 'último error'],
    };
    for (const [intent, phrases] of Object.entries(gate)) {
      for (const phrase of phrases) {
        expect(classifyChatIntent(phrase), phrase).toBe(intent);
      }
    }
  });

  it('keeps unrelated Spanish text unknown', () => {
    expect(classifyChatIntent('hola, ¿cómo estás?')).toBe('unknown');
  });

  it('does not route everyday phrases to quota through over-broad synonyms', () => {
    // Spanish "uso" must not capture the Portuguese verb "usar" ("como uso o Git").
    expect(classifyChatIntent('como uso o Git')).not.toBe('quota');
    // "available" alone is not a quota question.
    expect(classifyChatIntent('is the file available?')).not.toBe('quota');
  });

  it('still routes quota-context phrasing that used the tightened synonyms', () => {
    expect(classifyChatIntent('uso de cuota')).toBe('quota');
    expect(classifyChatIntent('available quota')).toBe('quota');
    expect(classifyChatIntent('how much do I have available')).toBe('quota');
    expect(classifyChatIntent('available usage')).toBe('quota');
  });
});
