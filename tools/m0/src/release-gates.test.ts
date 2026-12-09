import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const workflow = readFileSync(
  new URL('../../../.github/workflows/release.yml', import.meta.url),
  'utf8',
);
const steps = workflow.split(/^ {6}- /m).slice(1);
const buildIndex = steps.findIndex((step) => step.startsWith('name: Build @hs/core'));
const draftIndex = steps.findIndex((step) => step.startsWith('name: Create Draft GitHub Release'));

it('uses the same four-worker test command in CI and release', () => {
  const { scripts } = JSON.parse(
    readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
  );
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  expect(scripts.test).toBe('vitest run --maxWorkers=4');
  expect(ci).toMatch(/^ {6}- run: pnpm test\r?$/m);
});

it.each([
  'pnpm lint',
  'pnpm typecheck',
  'pnpm test',
  'cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml',
  'cargo clippy --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings',
])('runs %s as its own required release step before build and draft', (command) => {
  const index = steps.findIndex((step) => step.split(/\r?\n/).includes(`        run: ${command}`));
  expect(index).toBeGreaterThanOrEqual(0);
  expect(index).toBeLessThan(buildIndex);
  expect(buildIndex).toBeLessThan(draftIndex);
  expect(steps[index]).not.toMatch(/continue-on-error:|\bif:/);
  expect(steps[buildIndex]).toMatch(/^ {8}if: success\(\)$/m);
  expect(steps[draftIndex]).toMatch(/^ {8}if: success\(\) &&/m);
});
