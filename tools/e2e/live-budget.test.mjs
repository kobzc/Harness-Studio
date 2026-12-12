import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { reserveLiveTurn } from './live-budget.mjs';

test('reservations persist across scenarios and enforce both ceilings', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hs-budget-'));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const grant = {
    id: 'fixture-test',
    total: 2,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    limits: { claude: 1, codex: 2 },
  };
  const attempt = (id, config = grant) => reserveLiveTurn(root, config, id, 'project');
  assert.throws(() => attempt('antigravity'));
  assert.throws(() => attempt('codex', { ...grant, expiresAt: '2020-01-01' }));
  assert.equal(attempt('claude').attempt, 1);
  assert.throws(() => attempt('claude'), /exhausted/);
  assert.throws(() => attempt('codex', { ...grant, total: 3 }), /changed/);
  assert.equal(reserveLiveTurn(root, grant, 'codex', 'resume').attempt, 2);
  assert.throws(() => attempt('codex'), /exhausted/);
});
