import type { QuotaWindow } from '@hs/protocol';

/** Test-only quota window factory (a plausible observed codex 5h window). */
export function quotaWindow(overrides: Partial<QuotaWindow> = {}): QuotaWindow {
  return {
    providerId: 'codex',
    plan: 'codex:plus',
    bucket: 'codex',
    window: '5h',
    state: 'observed',
    usedPct: 30,
    remainingFraction: 0.7,
    resetsAt: '2026-12-05T14:00:00.000Z',
    readAt: '2026-12-05T11:59:00.000Z',
    reason: null,
    source: 'codex-appserver',
    lastValid: null,
    rawRef: null,
    ...overrides,
  };
}
