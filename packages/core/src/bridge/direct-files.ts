import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { isPathInsideRoot, sameFilesystemPath, validateRelativeRepoPath } from '../git/git.js';
import type { BridgeTool } from './mcp.js';

const limit = 24_000;
const names = new Set(['node_modules', 'vendor', '__pycache__']);
const utf8 = new TextDecoder('utf-8', { fatal: true });
const pathShape = { type: 'string', maxLength: 512 };
const object = (props: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties: props,
  required,
  additionalProperties: false,
});
const arg = z.string().max(512);
const forbidden = (name: string) =>
  name.startsWith('.') ||
  names.has(name.toLowerCase()) ||
  /^((con|prn|aux|nul|com[1-9]|lpt[1-9])\b|id_(rsa|ed25519|dsa)\b)/i.test(name) ||
  /[ .]$|\.(pem|pfx|key)$/i.test(name);

async function inside(root: string, relative: string) {
  const parts = validateRelativeRepoPath(relative).split('/');
  if (parts.some(forbidden)) throw new Error('Protected project path');
  const path = join(root, ...parts);
  const parent = await realpath(dirname(path));
  if (
    (!sameFilesystemPath(root, parent) && !isPathInsideRoot(root, parent)) ||
    !sameFilesystemPath(dirname(path), parent)
  )
    throw new Error('Project path escapes its directory');
  return path;
}

function sha(data: Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

async function fileAt(path: string) {
  const info = await lstat(path);
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    info.size > limit ||
    !sameFilesystemPath(path, await realpath(path))
  )
    throw new Error('Not a project text file');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await file.stat();
    if (
      opened.ino !== info.ino ||
      opened.dev !== info.dev ||
      !opened.isFile() ||
      opened.nlink !== 1
    ) {
      throw new Error('File changed while opening');
    }
    const buffer = Buffer.alloc(limit + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const data = buffer.subarray(0, bytesRead);
    if (bytesRead > limit || data.includes(0)) throw new Error('Not a project text file');
    return { content: utf8.decode(data), sha256: sha(data) };
  } finally {
    await file.close();
  }
}

export function directFileTools(
  root: string,
  write: boolean,
  signal: AbortSignal,
  active: () => Promise<void>,
): BridgeTool[] {
  const check = async () => {
    signal.throwIfAborted();
    await active();
  };
  const tools: BridgeTool[] = [
    {
      name: 'list_project_files',
      description:
        'List one directory in the selected project, using a relative path or an empty path for the root.',
      inputSchema: object({ path: pathShape }, ['path']),
      async call(raw) {
        const { path } = z.strictObject({ path: arg }).parse(raw);
        await check();
        const dir = path ? await inside(root, path) : root;
        if (!(await lstat(dir)).isDirectory() || !sameFilesystemPath(dir, await realpath(dir)))
          throw new Error('Not a project directory');
        const entries = (await readdir(dir, { withFileTypes: true }))
          .filter(({ name }) => !forbidden(name))
          .filter((entry) => entry.isDirectory() || entry.isFile())
          .sort((a, b) => a.name.localeCompare(b.name));
        return {
          entries: entries
            .slice(0, 200)
            .map((entry) => ({ name: entry.name, directory: entry.isDirectory() })),
          truncated: entries.length > 200,
        };
      },
    },
    {
      name: 'read_project_text',
      description:
        'Read a UTF-8 text file inside the selected project. Returns its contents and revision hash.',
      inputSchema: object({ path: pathShape }, ['path']),
      async call(raw) {
        const { path } = z.strictObject({ path: arg }).parse(raw);
        await check();
        return fileAt(await inside(root, path));
      },
    },
  ];
  if (write)
    tools.push({
      name: 'save_project_text',
      description:
        'Save a UTF-8 text file inside the selected project. Supply the current hash from read_project_text for an edit or null to create a new file. Cannot delete files.',
      inputSchema: object(
        {
          path: pathShape,
          content: { type: 'string', maxLength: limit },
          sha256: { type: ['string', 'null'] },
        },
        ['path', 'content', 'sha256'],
      ),
      async call(raw) {
        const args = z
          .strictObject({
            path: arg,
            content: z.string().max(limit),
            sha256: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .nullable(),
          })
          .parse(raw);
        await check();
        const path = await inside(root, args.path);
        const bytes = Buffer.from(args.content);
        if (bytes.length > limit || bytes.includes(0)) throw new Error('Invalid project text');
        if (args.sha256 === null) {
          await writeFile(path, bytes, { flag: 'wx' });
        } else {
          const temporary = join(dirname(path), `.hs-chat-${randomUUID()}.tmp`);
          const mode = (await lstat(path)).mode & 0o777;
          await writeFile(temporary, bytes, { flag: 'wx', mode });
          try {
            await check();
            await inside(root, args.path);
            if ((await fileAt(path)).sha256 !== args.sha256)
              throw new Error('Project file changed. Read it again before editing.');
            await rename(temporary, path);
          } finally {
            await unlink(temporary).catch(() => undefined);
          }
        }
        return { saved: args.path, sha256: sha(bytes) };
      },
    });
  return tools;
}
