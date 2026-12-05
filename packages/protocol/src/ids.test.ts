import { expect, expectTypeOf, test } from 'vitest';
import { PLAN_IDS, PROVIDER_IDS, TASK_CLASSES } from './ids.js';
import type { PlanId, ProviderId, RuntimeId, TaskClass } from './index.js';
import {
  PLAN_IDS as INDEX_PLAN_IDS,
  PROVIDER_IDS as INDEX_PROVIDER_IDS,
  TASK_CLASSES as INDEX_TASK_CLASSES,
} from './index.js';

test('provider, plan, and class catalogs', () => {
  expect(PROVIDER_IDS).toEqual(['codex', 'antigravity', 'claude']);
  expect(PLAN_IDS).toContain('codex:team');
  expect(PLAN_IDS).toEqual([
    'codex:plus',
    'codex:pro',
    'codex:team',
    'antigravity:free',
    'antigravity:plus',
    'antigravity:pro',
    'antigravity:ultra',
    'claude:pro',
    'claude:max',
    'claude:ultra',
    'unknown',
  ]);
  expect(TASK_CLASSES).toEqual(['N0', 'N1', 'N1+', 'N2', 'N2+', 'N3', 'N3+', 'EXC']);
});

test('package index re-exports id catalogs and types', () => {
  expect(INDEX_PROVIDER_IDS).toBe(PROVIDER_IDS);
  expect(INDEX_PLAN_IDS).toBe(PLAN_IDS);
  expect(INDEX_TASK_CLASSES).toBe(TASK_CLASSES);
  expectTypeOf<ProviderId>().toEqualTypeOf<'codex' | 'antigravity' | 'claude'>();
  expectTypeOf<TaskClass>().toEqualTypeOf<
    'N0' | 'N1' | 'N1+' | 'N2' | 'N2+' | 'N3' | 'N3+' | 'EXC'
  >();
  expectTypeOf<RuntimeId>().toEqualTypeOf<
    'codex-appserver' | 'agy-headless' | 'agy-acp' | 'claude-streamjson'
  >();
  expectTypeOf<PlanId>().toEqualTypeOf<
    | 'codex:plus'
    | 'codex:pro'
    | 'codex:team'
    | 'antigravity:free'
    | 'antigravity:plus'
    | 'antigravity:pro'
    | 'antigravity:ultra'
    | 'claude:pro'
    | 'claude:max'
    | 'claude:ultra'
    | 'unknown'
  >();
});
