import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

function readConfig(relative: string) {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
}

it('ships a local-only script and connection policy and keeps dialog permission native', () => {
  const { app } = readConfig('../../src-tauri/tauri.conf.json');
  const { permissions } = readConfig('../../src-tauri/capabilities/default.json');
  expect(app.security.csp).toMatchObject({
    'script-src': "'self'",
    'connect-src': 'ipc: http://ipc.localhost',
    'object-src': "'none'",
    'base-uri': "'none'",
    'frame-src': "'none'",
  });
  expect(permissions).not.toContain('dialog:allow-open');
  expect(permissions).not.toContain('core:default');
  expect(permissions).toContain('allow-open-project-file');
  expect(JSON.stringify(permissions)).not.toMatch(/opener:|core:event:allow-emit/);
});
