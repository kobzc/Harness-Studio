import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { sameFilesystemPath } from '../git/git.js';

export const MAX_ARTIFACT_BYTES = 64_000_000;
export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

export function relativeFile(root: string, file: string) {
  const value = relative(root, file);
  if (!value || value === '..' || value.startsWith(`..${sep}`) || isAbsolute(value))
    throw new Error('Artifact is outside the application storage directory.');
  return value.split(sep).join('/');
}

export function fileWithin(root: string, rel: string, createParent = false) {
  const parts = rel.split('/');
  if (
    !parts.every(
      (part) =>
        part && part !== '.' && part !== '..' && !/[\\:"<>|?*]/.test(part) && !/[. ]$/.test(part),
    )
  )
    throw new Error('Invalid storage path.');
  let parent = root;
  for (const part of parts.slice(0, -1)) {
    parent = resolve(parent, part);
    if (createParent) {
      try {
        mkdirSync(parent);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
    }
    const info = lstatSync(parent);
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      !sameFilesystemPath(realpathSync(parent), parent)
    )
      throw new Error('Redirected storage directory.');
  }
  const file = resolve(parent, parts.at(-1) ?? '');
  relativeFile(root, file);
  return file;
}

export function inspectFile(file: string) {
  try {
    const info = lstatSync(file, { bigint: true });
    if (info.isSymbolicLink() || !info.isFile() || !sameFilesystemPath(file, realpathSync(file)))
      throw new Error('Storage entries must be regular files.');
    return info;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export function readArtifact(file: string) {
  const before = inspectFile(file);
  if (!before || before.size > BigInt(MAX_ARTIFACT_BYTES))
    throw new Error('Artifact missing or too large.');
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (
      opened.ino !== before.ino ||
      opened.dev !== before.dev ||
      opened.size !== before.size ||
      !opened.isFile()
    )
      throw new Error('Artifact changed during read.');
    const buffer = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (count === 0) throw new Error('Artifact changed during read.');
      offset += count;
    }
    const current = fstatSync(fd, { bigint: true });
    if (
      current.mtimeNs !== opened.mtimeNs ||
      current.ctimeNs !== opened.ctimeNs ||
      current.size !== opened.size
    )
      throw new Error('Artifact changed during read.');
    return buffer;
  } finally {
    closeSync(fd);
  }
}

export const archivePath = (id: string) => `archive/${id}.gz`;
export const stagedPath = (id: string) => `archive/.operations/${id}.tmp`;
export function existing(root: string, rel: string) {
  try {
    const path = fileWithin(root, rel);
    return inspectFile(path) ? path : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}
export const displayName = (rel: string) =>
  rel.slice(dirname(rel).length + (rel.includes('/') ? 1 : 0)) || rel;
