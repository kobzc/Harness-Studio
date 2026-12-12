import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  isPathInsideRoot,
  runGit,
  sameFilesystemPath,
  validateRelativeRepoPath,
} from '../git/git.js';
import type { BridgeTool } from './mcp.js';

const limit = 24_000;
const maxFileBytes = 8 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const pathShape = { type: 'string', maxLength: 512 };
const object = (props: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties: props,
  required,
  additionalProperties: false,
});
const arg = z.string().max(512);
const forbidden = (name: string) =>
  /^(?:\.git(?:config|modules)?|\.harness-studio|\.env(?:\..*)?|\.ssh|\.aws|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.docker|\.kube|\.hs-chat-.*)$/i.test(
    name,
  ) ||
  /^((con|prn|aux|nul|com[1-9]|lpt[1-9])\b|id_(rsa|ed25519|dsa)\b)/i.test(name) ||
  /[ .]$|\.(pem|pfx|key)$/i.test(name);

const missing = (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
  throw error;
};

async function inside(root: string, relative: string, createParents = false) {
  const parts = validateRelativeRepoPath(relative).split('/');
  if (parts.some(forbidden)) throw new Error('Protected project path');
  const path = join(root, ...parts);
  if (!sameFilesystemPath(root, await realpath(root)) || !isPathInsideRoot(root, path))
    throw new Error('Project path escapes its directory');
  let parent = root;
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part);
    const current = await lstat(parent).catch(missing);
    if (!current && !createParents) break;
    if (!current) await mkdir(parent);
    if (!(await lstat(parent)).isDirectory() || !sameFilesystemPath(parent, await realpath(parent)))
      throw new Error('Project path escapes its directory');
  }
  return path;
}

function sha(data: Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

async function withProjectFile<T>(
  path: string,
  read: (file: Awaited<ReturnType<typeof open>>, size: number) => Promise<T>,
) {
  const info = await lstat(path).catch(missing);
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1 || !sameFilesystemPath(path, await realpath(path)))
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
    const result = await read(file, opened.size);
    const after = await file.stat();
    if (
      after.size !== opened.size ||
      after.mtimeMs !== opened.mtimeMs ||
      after.ctimeMs !== opened.ctimeMs
    )
      throw new Error('Project file changed while reading');
    return result;
  } finally {
    await file.close();
  }
}

async function fileAt(path: string) {
  return withProjectFile(path, async (file, size) => {
    if (size > maxFileBytes) throw new Error('Use paginated byte reads for large files');
    const buffer = Buffer.alloc(size + 1);
    let bytesRead = 0;
    while (bytesRead < buffer.length) {
      const result = await file.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
      if (!result.bytesRead) break;
      bytesRead += result.bytesRead;
    }
    if (bytesRead !== size) throw new Error('Project file changed while reading');
    const data = buffer.subarray(0, bytesRead);
    if (data.includes(0)) throw new Error('Not a project text file');
    return { content: utf8.decode(data), sha256: sha(data) };
  });
}

type IsolatedFiles = {
  root: string;
  base: string;
  gitConfig: string[];
  approve(path: string, detail: string): Promise<boolean>;
};

export function projectFileTools(
  root: string,
  write: boolean,
  signal: AbortSignal,
  active: () => Promise<void>,
  isolated?: IsolatedFiles,
  approveWrite?: IsolatedFiles['approve'],
): BridgeTool[] {
  const check = async () => {
    signal.throwIfAborted();
    await active();
  };
  const destination = isolated?.root ?? root;
  const pendingWrites = new Set<string>();
  const selectedFile = async (path: string, source?: 'local' | 'isolated') => {
    const local = await inside(root, path);
    if (!isolated || source === 'local') return { path: local, source: 'local' };
    const staged = await inside(isolated.root, path);
    if (source === 'isolated') return { path: staged, source: 'isolated' };
    const literal = `:(literal)${validateRelativeRepoPath(path)}`;
    const opts = { allowNonZero: true, disableLazyFetch: true };
    const delta = await runGit(
      isolated.root,
      [
        ...isolated.gitConfig,
        'diff',
        '--quiet',
        '--no-ext-diff',
        '--no-textconv',
        isolated.base,
        '--',
        literal,
      ],
      opts,
    );
    if (delta.code === 1) return { path: staged, source: 'isolated' };
    if (delta.code !== 0) throw new Error('Isolated revision unavailable');
    if (await lstat(staged).catch(missing)) {
      const tracked = await runGit(
        isolated.root,
        ['ls-files', '--error-unmatch', '--', literal],
        opts,
      );
      if (tracked.code === 1) return { path: staged, source: 'isolated' };
      if (tracked.code !== 0) throw new Error('Isolated revision unavailable');
    }
    return { path: local, source: 'local' };
  };
  const sourceShape = { enum: ['local', 'isolated'] };
  const sourceSchema = z.enum(['local', 'isolated']).optional();
  const tools: BridgeTool[] = [
    {
      name: 'list_project_files',
      readOnly: true,
      description:
        'List the live project directory, including untracked files. Use an empty path for the root, source isolated to list the run worktree, or offset for the next page.',
      inputSchema: object(
        { path: pathShape, source: sourceShape, offset: { type: 'integer', minimum: 0 } },
        ['path'],
      ),
      async call(raw) {
        const {
          path,
          source,
          offset = 0,
        } = z
          .strictObject({
            path: arg,
            source: sourceSchema,
            offset: z.int().nonnegative().optional(),
          })
          .parse(raw);
        await check();
        const base = source === 'isolated' ? destination : root;
        const dir = path ? await inside(base, path) : base;
        if (!(await lstat(dir)).isDirectory() || !sameFilesystemPath(dir, await realpath(dir)))
          throw new Error('Not a project directory');
        const entries = (await readdir(dir, { withFileTypes: true }))
          .filter(({ name }) => !forbidden(name))
          .filter((entry) => entry.isDirectory() || entry.isFile())
          .sort((a, b) => a.name.localeCompare(b.name));
        return {
          entries: entries
            .slice(offset, offset + 200)
            .map((entry) => ({ name: entry.name, directory: entry.isDirectory() })),
          truncated: entries.length > offset + 200,
          nextOffset: entries.length > offset + 200 ? offset + 200 : null,
        };
      },
    },
    {
      name: 'read_project_text',
      readOnly: true,
      description:
        'Read UTF-8 text with a revision hash. Uses the live folder unless the run has isolated changes at this path. Use source local for the current user file, or offset for the next page.',
      inputSchema: object(
        { path: pathShape, source: sourceShape, offset: { type: 'integer', minimum: 0 } },
        ['path'],
      ),
      async call(raw) {
        const {
          path,
          source,
          offset = 0,
        } = z
          .strictObject({
            path: arg,
            source: sourceSchema,
            offset: z.int().nonnegative().optional(),
          })
          .parse(raw);
        await check();
        const selected = await selectedFile(path, source);
        const file = await fileAt(selected.path);
        if (!file) throw new Error('Project file not found');
        let end = Math.min(offset + limit, file.content.length);
        if (end < file.content.length && /[\uDC00-\uDFFF]/.test(file.content.charAt(end))) end--;
        return {
          content: file.content.slice(offset, end),
          sha256: file.sha256,
          source: selected.source,
          nextOffset: end < file.content.length ? end : null,
        };
      },
    },
    {
      name: 'read_project_bytes',
      readOnly: true,
      description:
        'Read a page of bytes from a large or binary project file as base64. Use the next byte offset to continue.',
      inputSchema: object(
        { path: pathShape, source: sourceShape, offset: { type: 'integer', minimum: 0 } },
        ['path'],
      ),
      async call(raw) {
        const {
          path,
          source,
          offset = 0,
        } = z
          .strictObject({
            path: arg,
            source: sourceSchema,
            offset: z.int().nonnegative().optional(),
          })
          .parse(raw);
        await check();
        const selected = await selectedFile(path, source);
        const page = await withProjectFile(selected.path, async (file, size) => {
          const buffer = Buffer.alloc(Math.min(12_000, Math.max(0, size - offset)));
          const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
          return {
            base64: buffer.subarray(0, bytesRead).toString('base64'),
            size,
            source: selected.source,
            nextOffset: offset + bytesRead < size ? offset + bytesRead : null,
          };
        });
        if (!page) throw new Error('Project file not found');
        return page;
      },
    },
  ];
  if (write)
    tools.push({
      name: 'save_project_text',
      readOnly: false,
      description:
        'Save UTF-8 text. Supply the current hash from read_project_text for an edit or null to create a new file. For a partial edit, supply start and end offsets from the file (UTF-16). In isolated runs this writes only to the worktree after approval.',
      inputSchema: object(
        {
          path: pathShape,
          content: { type: 'string', maxLength: limit },
          sha256: { type: ['string', 'null'] },
          start: { type: 'integer', minimum: 0 },
          end: { type: 'integer', minimum: 0 },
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
            start: z.int().nonnegative().optional(),
            end: z.int().nonnegative().optional(),
          })
          .parse(raw);
        const relative = validateRelativeRepoPath(args.path);
        const key = process.platform === 'win32' ? relative.toLowerCase() : relative;
        if (pendingWrites.has(key)) throw new Error('An edit is already pending for this path');
        pendingWrites.add(key);
        try {
          await check();
          const source = await selectedFile(args.path);
          const previous = await fileAt(source.path);
          if ((previous?.sha256 ?? null) !== args.sha256)
            throw new Error('Project file changed. Read it again before editing.');
          const { start, end } = args;
          if (
            (start === undefined) !== (end === undefined) ||
            (start !== undefined &&
              end !== undefined &&
              (!previous ||
                start > end ||
                end > previous.content.length ||
                [start, end].some((point) =>
                  /[\uDC00-\uDFFF]/.test(previous.content.charAt(point)),
                )))
          )
            throw new Error('Invalid text range');
          const content =
            previous && start !== undefined && end !== undefined
              ? previous.content.slice(0, start) + args.content + previous.content.slice(end)
              : args.content;
          const bytes = Buffer.from(content);
          if (bytes.length > maxFileBytes || bytes.includes(0))
            throw new Error('Invalid project text');
          await inside(destination, args.path);
          const approve = isolated?.approve ?? approveWrite;
          if (
            approve &&
            !(await approve(
              args.path,
              `Texto proposto${start === undefined ? '' : ` (${start}–${end})`} · SHA-256 ${sha(bytes)}\n${args.content}`,
            ))
          )
            throw new Error('Project operation declined');
          await check();
          if (
            ((await fileAt((await selectedFile(args.path)).path))?.sha256 ?? null) !== args.sha256
          )
            throw new Error('Project file changed. Read it again before editing.');
          const path = await inside(destination, args.path, true);
          const existing = await lstat(path).catch(missing);
          if (!existing) {
            await check();
            signal.throwIfAborted();
            await writeFile(path, bytes, { flag: 'wx' });
          } else {
            await fileAt(path);
            const temporary = join(dirname(path), `.hs-chat-${randomUUID()}.tmp`);
            const mode = existing.mode & 0o777;
            await writeFile(temporary, bytes, { flag: 'wx', mode });
            try {
              await check();
              await inside(destination, args.path);
              if (
                ((await fileAt((await selectedFile(args.path)).path))?.sha256 ?? null) !==
                args.sha256
              )
                throw new Error('Project file changed. Read it again before editing.');
              signal.throwIfAborted();
              await rename(temporary, path);
            } finally {
              await unlink(temporary).catch(() => undefined);
            }
          }
          return { saved: args.path, sha256: sha(bytes) };
        } finally {
          pendingWrites.delete(key);
        }
      },
    });
  return tools;
}
