import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FsError, type ReadFileResult, setFsTransport } from '../lib/fs';
import {
  bufferKey,
  diskChanged,
  EDITABLE_LIMIT_BYTES,
  isDirty,
  openBuffer,
  overwriteWithMine,
  reloadFromDisk,
  saveBuffer,
  setBufferContent,
  useEditorBuffers,
} from './editorBuffers';

const ROOT = 'C:\\work\\alpha-repo';
const KEY = bufferKey(ROOT, 'src/a.ts');
const buffer = () => useEditorBuffers.getState().buffers[KEY];

interface FakeDisk {
  files: Map<string, { content: string; hash: string }>;
  invoke: ReturnType<typeof vi.fn>;
}

function installFakeDisk(initial: Record<string, string>): FakeDisk {
  let counter = 0;
  const files = new Map<string, { content: string; hash: string }>();
  for (const [path, content] of Object.entries(initial)) {
    counter += 1;
    files.set(path, { content, hash: `h${counter}` });
  }
  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    const path = String(args?.relPath ?? '');
    if (command === 'fs_read_file') {
      const file = files.get(path);
      if (!file) {
        throw { code: 'E_NOT_FOUND', path };
      }
      const result: ReadFileResult = {
        path,
        content: file.content,
        binary: false,
        truncated: false,
        lossy: false,
        sizeBytes: file.content.length,
        hash: file.hash,
      };
      return result;
    }
    if (command === 'fs_write_file') {
      const file = files.get(path);
      if ((file?.hash ?? null) !== args?.expectedHash) {
        throw { code: file ? 'E_CONFLICT' : 'E_NOT_FOUND', path, detail: 'changed' };
      }
      counter += 1;
      files.set(path, { content: String(args?.content), hash: `h${counter}` });
      return { path, hash: `h${counter}`, sizeBytes: 1 };
    }
    return undefined;
  });
  setFsTransport({ invoke: invoke as never, listen: vi.fn(async () => () => {}) });
  return { files, invoke };
}

function externalEdit(disk: FakeDisk, path: string, content: string) {
  disk.files.set(path, { content, hash: `ext-${content.length}-${Math.random()}` });
}

describe('editor buffers', () => {
  beforeEach(() => {
    useEditorBuffers.getState().reset();
  });

  afterEach(() => {
    setFsTransport(null);
  });

  it('loads a file once (with the 2 MiB editable limit), normalizing CRLF for the editor', async () => {
    const disk = installFakeDisk({ 'src/a.ts': 'one\r\ntwo\r\n' });
    await openBuffer(ROOT, 'src/a.ts');
    await openBuffer(ROOT, 'src/a.ts');

    expect(disk.invoke).toHaveBeenCalledTimes(1);
    expect(disk.invoke).toHaveBeenCalledWith('fs_read_file', {
      rootPath: ROOT,
      relPath: 'src/a.ts',
      maxBytes: EDITABLE_LIMIT_BYTES,
    });
    expect(buffer()).toMatchObject({
      status: 'ready',
      content: 'one\ntwo\n',
      base: 'one\ntwo\n',
      hash: 'h1',
      readOnly: null,
    });
    expect(isDirty(buffer())).toBe(false);
  });

  it('binary, truncated (above the limit) and non-UTF-8 files are read-only', async () => {
    const results: Record<string, Partial<ReadFileResult>> = {
      'bin.png': { content: null, binary: true },
      'big.log': { content: 'x', truncated: true },
      'latin1.txt': { content: 'a\uFFFDo', lossy: true },
    };
    setFsTransport({
      invoke: vi.fn(async (_command: string, args?: Record<string, unknown>) => ({
        path: args?.relPath,
        content: '',
        binary: false,
        truncated: false,
        lossy: false,
        sizeBytes: 1,
        hash: 'h',
        ...results[String(args?.relPath)],
      })) as never,
      listen: vi.fn(async () => () => {}),
    });
    for (const path of Object.keys(results)) {
      await openBuffer(ROOT, path);
    }
    const all = useEditorBuffers.getState().buffers;
    expect(all[bufferKey(ROOT, 'bin.png')]?.readOnly).toBe('binary');
    expect(all[bufferKey(ROOT, 'big.log')]?.readOnly).toBe('tooLarge');
    expect(all[bufferKey(ROOT, 'latin1.txt')]?.readOnly).toBe('notUtf8');
    // Read-only buffers never save.
    setBufferContent(bufferKey(ROOT, 'big.log'), 'edited');
    expect(await saveBuffer(bufferKey(ROOT, 'big.log'))).toBe('noop');
  });

  it('edits mark the buffer dirty; saving sends the read hash and adopts the new one', async () => {
    const disk = installFakeDisk({ 'src/a.ts': 'v1\n' });
    await openBuffer(ROOT, 'src/a.ts');
    setBufferContent(KEY, 'v2\n');
    expect(isDirty(buffer())).toBe(true);

    expect(await saveBuffer(KEY)).toBe('saved');
    expect(disk.invoke).toHaveBeenLastCalledWith('fs_write_file', {
      rootPath: ROOT,
      relPath: 'src/a.ts',
      content: 'v2\n',
      expectedHash: 'h1',
    });
    expect(disk.files.get('src/a.ts')?.content).toBe('v2\n');
    expect(buffer()).toMatchObject({ base: 'v2\n', hash: 'h2', saving: false, conflict: false });
    expect(isDirty(buffer())).toBe(false);
  });

  it('a conflict keeps the edit; reload discards it, overwrite re-reads the hash and saves', async () => {
    const disk = installFakeDisk({ 'src/a.ts': 'v1\n' });
    await openBuffer(ROOT, 'src/a.ts');
    setBufferContent(KEY, 'mine\n');
    externalEdit(disk, 'src/a.ts', 'theirs\n');

    expect(await saveBuffer(KEY)).toBe('conflict');
    expect(buffer()).toMatchObject({ conflict: true, content: 'mine\n' });
    expect(disk.files.get('src/a.ts')?.content).toBe('theirs\n');

    expect(await overwriteWithMine(KEY)).toBe('saved');
    expect(disk.files.get('src/a.ts')?.content).toBe('mine\n');
    expect(buffer()).toMatchObject({ conflict: false, base: 'mine\n' });

    setBufferContent(KEY, 'draft\n');
    externalEdit(disk, 'src/a.ts', 'newer\n');
    expect(await saveBuffer(KEY)).toBe('conflict');
    await reloadFromDisk(KEY);
    expect(buffer()).toMatchObject({ conflict: false, content: 'newer\n', base: 'newer\n' });
    expect(isDirty(buffer())).toBe(false);
  });

  it('overwrite recreates a file deleted on disk (null hash = create)', async () => {
    const disk = installFakeDisk({ 'src/a.ts': 'v1\n' });
    await openBuffer(ROOT, 'src/a.ts');
    setBufferContent(KEY, 'mine\n');
    disk.files.delete('src/a.ts');
    disk.invoke.mockImplementationOnce(async () => {
      throw { code: 'E_CONFLICT', path: 'src/a.ts' };
    });
    expect(await saveBuffer(KEY)).toBe('conflict');
    disk.invoke.mockClear();
    expect(await overwriteWithMine(KEY)).toBe('saved');
    expect(disk.invoke).toHaveBeenLastCalledWith(
      'fs_write_file',
      expect.objectContaining({ expectedHash: null, content: 'mine\n' }),
    );
  });

  it('other save failures keep the edit and expose a translated-ready error code', async () => {
    installFakeDisk({ 'src/a.ts': 'v1\n' });
    await openBuffer(ROOT, 'src/a.ts');
    setFsTransport({
      invoke: vi.fn(async () => {
        throw { code: 'E_TOO_LARGE', path: 'src/a.ts', detail: 'too big' };
      }) as never,
      listen: vi.fn(async () => () => {}),
    });
    setBufferContent(KEY, 'huge');
    expect(await saveBuffer(KEY)).toBe('error');
    expect(buffer()?.saveError).toBeInstanceOf(FsError);
    expect(buffer()?.saveError?.code).toBe('E_TOO_LARGE');
    expect(isDirty(buffer())).toBe(true);
  });

  it('disk changes: a clean buffer reloads silently, a dirty one is flagged, own saves are ignored', async () => {
    const disk = installFakeDisk({ 'src/a.ts': 'v1\n', 'src/b.ts': 'b1\n' });
    await openBuffer(ROOT, 'src/a.ts');
    await openBuffer(ROOT, 'src/b.ts');
    const keyB = bufferKey(ROOT, 'src/b.ts');

    externalEdit(disk, 'src/a.ts', 'v2 external\n');
    await diskChanged(ROOT, ['src/a.ts']);
    expect(buffer()).toMatchObject({ content: 'v2 external\n', changedOnDisk: false });

    setBufferContent(keyB, 'b mine\n');
    externalEdit(disk, 'src/b.ts', 'b external\n');
    await diskChanged(ROOT, ['src/b.ts', 'unrelated.md']);
    expect(useEditorBuffers.getState().buffers[keyB]).toMatchObject({
      content: 'b mine\n',
      changedOnDisk: true,
    });

    // The watcher event that follows our own save leaves the buffer alone.
    setBufferContent(KEY, 'saved by me\n');
    await saveBuffer(KEY);
    setBufferContent(KEY, 'typing after save\n');
    await diskChanged(ROOT, ['src/a.ts']);
    expect(buffer()).toMatchObject({ content: 'typing after save\n', changedOnDisk: false });

    // Other roots are not touched.
    await diskChanged('C:\\work\\beta-repo', ['src/a.ts']);
    expect(buffer()?.content).toBe('typing after save\n');
  });
});
