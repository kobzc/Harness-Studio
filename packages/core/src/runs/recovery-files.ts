import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sameFilesystemPath } from '../git/git.js';

const maxFileBytes = 4 * 1024 * 1024;
export const maxRecoveryBytes = 16 * 1024 * 1024;

export function recoveryPath(path: string) {
  return (
    !/[\\:"<>|?*]/.test(path) &&
    !Array.from(path).some((character) => character.charCodeAt(0) < 32) &&
    path
      .split('/')
      .every(
        (part) =>
          part.length > 0 &&
          !/[. ]$/.test(part) &&
          !/^(?:\.git|con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part),
      )
  );
}

async function regularPath(root: string, path: string) {
  if (!recoveryPath(path)) throw new Error('Unsafe recovery file path.');
  let parent = root;
  for (const part of path.split('/').slice(0, -1)) {
    parent = join(parent, part);
    const info = await lstat(parent).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!info) return { file: join(root, path), info: null };
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      !sameFilesystemPath(parent, await realpath(parent))
    )
      throw new Error('Recovery path contains a redirected directory.');
  }
  const file = join(root, path);
  const info = await lstat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (
    info &&
    (!info.isFile() || info.isSymbolicLink() || !sameFilesystemPath(file, await realpath(file)))
  )
    throw new Error('Recovery supports regular files only.');
  return { file, info };
}

export async function recoveryEntry(root: string, path: string) {
  const { file, info } = await regularPath(root, path);
  if (info && info.size > maxFileBytes) throw new Error('Recovery file exceeds 4 MiB.');
  return { file, info, action: info ? ('copy' as const) : ('delete' as const) };
}

export async function readRecoveryFile(root: string, path: string) {
  const { file, info } = await recoveryEntry(root, path);
  if (!info) return null;
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = await handle.stat();
    if (
      !actual.isFile() ||
      actual.size > maxFileBytes ||
      actual.ino !== info.ino ||
      actual.dev !== info.dev
    )
      throw new Error('Recovery file changed since preview.');
    const buffer = Buffer.alloc(actual.size + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== actual.size) throw new Error('Recovery file changed since preview.');
    return { buffer: buffer.subarray(0, bytesRead), mode: actual.mode & 0o777 };
  } finally {
    await handle.close();
  }
}

export async function restoreRecoveryFile(
  root: string,
  path: string,
  source: Awaited<ReturnType<typeof readRecoveryFile>>,
) {
  const { file, info } = await regularPath(root, path);
  if (info) await unlink(file);
  if (source) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source.buffer, { flag: 'wx', mode: source.mode });
  }
}
