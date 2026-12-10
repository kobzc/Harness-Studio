import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Duplex, Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const packageDirectory = fileURLToPath(new URL('../dist/native/', import.meta.url));
const Manifest = z.strictObject({
  version: z.literal(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

export async function verifiedTransport(pipe: string, tokenPath: string): Promise<Duplex> {
  const binary = resolve(packageDirectory, 'hs-transport.exe');
  const manifestPath = resolve(packageDirectory, 'transport.json');
  const manifest = Manifest.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  const [actual, metadata] = await Promise.all([realpath(binary), lstat(binary)]);
  if (!metadata.isFile() || actual.toLowerCase() !== binary.toLowerCase()) {
    throw new Error('Invalid native transport path');
  }
  const digest = createHash('sha256')
    .update(await readFile(binary))
    .digest('hex');
  if (digest !== manifest.sha256) throw new Error('Native transport integrity check failed');

  const helper = spawn(binary, [pipe, resolve(`${tokenPath}.endpoint`)], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    shell: false,
    cwd: packageDirectory,
  });
  const stream = Duplex.from({
    readable: Readable.toWeb(helper.stdout),
    writable: Writable.toWeb(helper.stdin),
  });
  helper.on('error', (error) => stream.destroy(error));
  helper.on('exit', () => stream.destroy());
  stream.on('close', () => {
    if (helper.exitCode === null) helper.kill();
  });
  return stream;
}
