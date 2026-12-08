import type { QuotaWindow } from '@hs/protocol';
import { describe, expect, it } from 'vitest';
import {
  formatBucketLabel,
  formatPlanLabel,
  formatProviderName,
  formatQuota,
  formatRelativeInstant,
  formatWindowLabel,
  latestObservedPlan,
  resolveRemainingFraction,
} from './formatQuota';

const NOW = '2026-12-05T12:00:00.000Z';

function makeWindow(overrides: Partial<QuotaWindow>): QuotaWindow {
  return {
    providerId: 'codex',
    plan: 'codex:plus',
    bucket: 'codex',
    window: '5h',
    state: 'observed',
    usedPct: 62,
    remainingFraction: 0.38,
    resetsAt: '2026-12-05T14:30:00.000Z',
    readAt: '2026-12-05T11:58:00.000Z',
    reason: null,
    source: 'codex-appserver',
    lastValid: null,
    rawRef: null,
    ...overrides,
  };
}

describe('formatQuota', () => {
  it('formats observed quota at 62% (38% remaining, attention) with warn tone and reset countdown in pt-BR and en', () => {
    const win = makeWindow({ usedPct: 62, remainingFraction: 0.38 });

    const pt = formatQuota(win, { now: NOW, locale: 'pt-BR' });
    expect(pt.state).toBe('observed');
    expect(pt.label).toBe('62% usado');
    expect(pt.tone).toBe('warn');
    expect(pt.progressPct).toBe(62);
    expect(pt.usedPct).toBe(62);
    expect(pt.resetLabel).toContain('2h 30min');
    expect(pt.reasonLabel).toBeNull();
    expect(pt.lastValidLabel).toBeNull();

    const en = formatQuota(win, { now: NOW, locale: 'en' });
    expect(en.label).toBe('62% used');
    expect(en.tone).toBe('warn');
    expect(en.resetLabel).toContain('2h 30m');
  });

  it('assigns the tone from remaining availability: ok >= 40%, warn [20, 40)%, crit < 20%', () => {
    expect(formatQuota(makeWindow({ usedPct: 59.9 }), { now: NOW }).tone).toBe('ok');
    expect(formatQuota(makeWindow({ usedPct: 60 }), { now: NOW }).tone).toBe('ok');
    expect(formatQuota(makeWindow({ usedPct: 60.1 }), { now: NOW }).tone).toBe('warn');
    expect(formatQuota(makeWindow({ usedPct: 80 }), { now: NOW }).tone).toBe('warn');
    expect(formatQuota(makeWindow({ usedPct: 80.1 }), { now: NOW }).tone).toBe('crit');
    expect(formatQuota(makeWindow({ usedPct: 97.5 }), { now: NOW }).tone).toBe('crit');
    expect(formatQuota(makeWindow({ usedPct: 97.5 }), { now: NOW, locale: 'pt-BR' }).label).toBe(
      '97,5% usado',
    );
  });

  it('derives usedPct from remainingFraction when usedPct is null in observed state', () => {
    const win = makeWindow({ usedPct: null, remainingFraction: 0.2 });
    const formatted = formatQuota(win, { now: NOW, locale: 'pt-BR' });
    expect(formatted.label).toBe('80% usado');
    expect(formatted.progressPct).toBe(80);
    expect(formatted.tone).toBe('warn');
  });

  it('formats unavailable state with reason, lastValid reading and age, and NEVER renders 0%', () => {
    const win = makeWindow({
      providerId: 'claude',
      plan: 'claude:max',
      bucket: 'claude',
      window: '5h',
      state: 'unavailable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      reason: 'schema_drift',
      rawRef: 'raw/claude/usage-schema-drift-2026-12-05.json',
      lastValid: {
        usedPct: 45,
        remainingFraction: 0.55,
        resetsAt: '2026-12-05T15:00:00.000Z',
        readAt: '2026-12-05T11:48:00.000Z',
      },
    });

    const pt = formatQuota(win, { now: NOW, locale: 'pt-BR' });
    expect(pt.state).toBe('unavailable');
    expect(pt.label).toBe('Indisponível');
    expect(pt.tone).toBe('muted');
    expect(pt.progressPct).toBeNull();
    expect(pt.usedPct).toBeNull();
    expect(pt.reasonCode).toBe('schema_drift');
    expect(pt.reasonLabel).toMatch(/schema drift/i);
    expect(pt.lastValidLabel).toBe('última leitura: 45% há 12 min');
    expect(pt.rawRef).toBe('raw/claude/usage-schema-drift-2026-12-05.json');
    expect(pt.label).not.toContain('0%');
    expect(pt.reasonLabel).not.toContain('0%');
    expect(pt.lastValidLabel).not.toContain('0%');

    const en = formatQuota(win, { now: NOW, locale: 'en' });
    expect(en.label).toBe('Unavailable');
    expect(en.lastValidLabel).toBe('last reading: 45% 12 min ago');
    expect(en.progressPct).toBeNull();
  });

  it('formats unavailable without lastValid across known reasons and NEVER produces 0%', () => {
    const reasons = [
      'cli_missing',
      'command_not_found',
      'cli_error',
      'field_missing',
      'auth_required',
      'timeout',
      'inbox_empty',
      'rate_limited',
      'parse_error',
    ];

    for (const reason of reasons) {
      const win = makeWindow({
        state: 'unavailable',
        usedPct: null,
        remainingFraction: null,
        resetsAt: null,
        reason,
        lastValid: null,
      });
      const formatted = formatQuota(win, { now: NOW, locale: 'pt-BR' });
      expect(formatted.label).toBe('Indisponível');
      expect(formatted.progressPct).toBeNull();
      expect(formatted.usedPct).toBeNull();
      expect(formatted.lastValidLabel).toBeNull();
      expect(formatted.reasonLabel).toBeTruthy();
      expect(formatted.label).not.toContain('0%');
      expect(formatted.reasonLabel).not.toContain('0%');
    }
  });

  it('formats not_applicable state cleanly without ever rendering 0%', () => {
    const win = makeWindow({
      providerId: 'codex',
      plan: 'codex:pro',
      window: '5h',
      state: 'not_applicable',
      usedPct: null,
      remainingFraction: null,
      resetsAt: null,
      reason: 'plan_window_not_applicable',
      lastValid: null,
    });

    const pt = formatQuota(win, { now: NOW, locale: 'pt-BR' });
    expect(pt.state).toBe('not_applicable');
    expect(pt.label).toBe('Não aplicável');
    expect(pt.tone).toBe('muted');
    expect(pt.progressPct).toBeNull();
    expect(pt.usedPct).toBeNull();
    expect(pt.label).not.toContain('0%');
    expect(pt.reasonLabel).not.toContain('0%');

    const en = formatQuota(win, { now: NOW, locale: 'en' });
    expect(en.label).toBe('Not applicable');
    expect(en.progressPct).toBeNull();
    expect(en.label).not.toContain('0%');
  });

  it('degrades safely to unavailable (never 0%) if observed window lacks both numeric fields', () => {
    const corrupted = makeWindow({
      state: 'observed',
      usedPct: null,
      remainingFraction: null,
    });
    const formatted = formatQuota(corrupted, { now: NOW, locale: 'pt-BR' });
    expect(formatted.state).toBe('unavailable');
    expect(formatted.label).toBe('Indisponível');
    expect(formatted.progressPct).toBeNull();
    expect(formatted.usedPct).toBeNull();
    expect(formatted.label).not.toContain('0%');
  });

  it('formats provider, window, bucket, and plan labels descriptively', () => {
    expect(formatProviderName('codex')).toBe('Codex CLI');
    expect(formatProviderName('antigravity')).toBe('Antigravity');
    expect(formatProviderName('claude')).toBe('Claude Code');

    expect(formatWindowLabel('5h', 'pt-BR')).toBe('Janela 5h');
    expect(formatWindowLabel('7d', 'en')).toBe('7d window');

    expect(formatBucketLabel('antigravity', 'gemini', 'pt-BR')).toBe('Pool Gemini');
    expect(formatBucketLabel('antigravity', '3p', 'en')).toBe('3P Pool');
    expect(formatPlanLabel('codex:pro', 'pt-BR')).toBe('Pro');
    expect(formatPlanLabel('unknown', 'pt-BR')).toBe('Plano não detectado');
  });

  it('formats reset countdowns and lastValid ages across minutes, hours, and days', () => {
    const soon = formatQuota(makeWindow({ usedPct: 10, resetsAt: '2026-12-05T12:15:00.000Z' }), {
      now: NOW,
      locale: 'pt-BR',
    });
    expect(soon.resetLabel).toBe('reinicia em 15 min');

    const days = formatQuota(makeWindow({ usedPct: 10, resetsAt: '2026-12-07T15:00:00.000Z' }), {
      now: NOW,
      locale: 'en',
    });
    expect(days.resetLabel).toBe('resets in 2d 3h');

    const past = formatQuota(makeWindow({ usedPct: 10, resetsAt: '2026-12-05T11:59:00.000Z' }), {
      now: NOW,
      locale: 'pt-BR',
    });
    expect(past.resetLabel).toBe('reiniciando agora');

    const hoursOld = formatQuota(
      makeWindow({
        state: 'unavailable',
        usedPct: null,
        remainingFraction: null,
        resetsAt: null,
        reason: 'timeout',
        lastValid: {
          usedPct: 33,
          remainingFraction: 0.67,
          resetsAt: null,
          readAt: '2026-12-05T09:00:00.000Z',
        },
      }),
      { now: NOW, locale: 'pt-BR' },
    );
    expect(hoursOld.lastValidLabel).toBe('última leitura: 33% há 3h');

    const noReadAt = formatQuota(
      makeWindow({
        state: 'unavailable',
        usedPct: null,
        remainingFraction: null,
        resetsAt: null,
        reason: 'timeout',
        lastValid: {
          usedPct: 28,
          remainingFraction: 0.72,
          resetsAt: null,
          readAt: null,
        },
      }),
      { now: NOW, locale: 'en' },
    );
    expect(noReadAt.lastValidLabel).toBe('last reading: 28%');
  });
});

describe('resolveRemainingFraction and formatRelativeInstant', () => {
  const NOW_ISO = '2026-12-05T12:00:00.000Z';
  const snapshot = (usedPct: number | null, remainingFraction: number | null) => ({
    usedPct,
    remainingFraction,
    resetsAt: null,
    readAt: null,
  });

  it('prefers remainingFraction, derives from usedPct, and never turns absence into 0', () => {
    expect(resolveRemainingFraction(snapshot(30, 0.6))).toBe(0.6);
    expect(resolveRemainingFraction(snapshot(60, null))).toBe(0.4);
    expect(resolveRemainingFraction(snapshot(80, null))).toBe(0.2);
    expect(resolveRemainingFraction(snapshot(null, null))).toBeNull();
  });

  it('formats future and past instants through Intl.RelativeTimeFormat', () => {
    expect(formatRelativeInstant('2026-12-05T14:00:00.000Z', NOW_ISO, 'en')).toBe('in 2 hours');
    expect(formatRelativeInstant('2026-12-05T11:55:00.000Z', NOW_ISO, 'en')).toBe('5 minutes ago');
    expect(formatRelativeInstant('2026-12-08T12:00:00.000Z', NOW_ISO, 'en')).toBe('in 3 days');
    expect(formatRelativeInstant('2026-12-05T12:00:20.000Z', NOW_ISO, 'en')).toBe('this minute');
    expect(formatRelativeInstant(null, NOW_ISO, 'en')).toBeNull();
    expect(formatRelativeInstant('not a date', NOW_ISO, 'en')).toBeNull();
  });
});

it('shows the latest unknown plan even when an older weekly window still knows a plan', () => {
  const weekly = makeWindow({ window: '7d', readAt: '2026-12-05T11:00:00.000Z' });
  const current = makeWindow({ plan: 'unknown' });
  expect(latestObservedPlan([weekly, current])).toBe('unknown');
  expect(latestObservedPlan([current, weekly])).toBe('unknown');
});
