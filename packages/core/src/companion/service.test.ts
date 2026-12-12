import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { expect, it, vi } from 'vitest';
import type { CoreMethodDeps } from '../rpc/methods.js';
import { mobilePage } from './mobile.js';
import { Companion, privateAddress } from './service.js';

it('denies public and ambiguous binds and emits a parseable client', () => {
  for (const host of ['0.0.0.0', '8.8.8.8', 'localhost', '127.0.0.1.example', '172.32.1.2', '::'])
    expect(privateAddress(host)).toBe(false);
  for (const host of ['127.0.0.1', '192.168.1.2', '10.0.0.3', '172.31.1.4'])
    expect(privateAddress(host)).toBe(true);
  const client = mobilePage('nonce').split('<script nonce="nonce">')[1]?.split('</script>')[0];
  expect(client).toBeTruthy();
  expect(() => new Script(client ?? '')).not.toThrow();
});
const openssl =
  process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : '/usr/bin/openssl';
it.runIf(existsSync(openssl))(
  'serves private TLS and rejects forged keys, remote execution and project changes',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-companion-'));
    const service = new Companion(dir);
    const create = vi.fn();
    const deps = {
      repos: {
        projects: { getById: () => ({ name: 'sample' }) },
        drafts: { create },
        tasks: { listByProject: () => [] },
      },
    } as unknown as CoreMethodDeps;
    let active = true;
    vi.stubEnv('HS_MOBILE_ADDRESS', '127.0.0.1');
    try {
      execFileSync(
        openssl,
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '1',
          '-subj',
          '/CN=127.0.0.1',
          '-addext',
          'subjectAltName=IP:127.0.0.1',
          '-out',
          'mobile-cert.pem',
          '-keyout',
          'mobile-key.pem',
        ],
        { cwd: dir, stdio: 'ignore' },
      );
      const { url, token } = await service.start('p1', deps, () => active);
      const ca = readFileSync(join(dir, 'mobile-cert.pem'));
      const post = (action: string, key = token) =>
        new Promise<number>((resolve, reject) => {
          const req = request(
            `${url}/api`,
            {
              ca,
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
            },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.once('error', reject);
          req.end(JSON.stringify({ action, text: 'sample' }));
        });
      expect(await post('status', 'wrong')).toBe(403);
      expect(await post('status')).toBe(200);
      expect(await post('approve')).toBe(403);
      expect(await post('direct.send')).toBe(403);
      expect(await post('draft')).toBe(200);
      expect(create).toHaveBeenCalledOnce();
      active = false;
      expect(await post('draft')).toBe(403);
      expect(create).toHaveBeenCalledOnce();
    } finally {
      service.stop();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
