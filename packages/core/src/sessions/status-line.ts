import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

const counters = z.number().int().nonnegative();
const rateWindow = z.object({
  used_percentage: z.number().min(0).max(100),
  resets_at: counters.max(9_999_999_999).optional(),
});
const windows = z.object({ five_hour: rateWindow.optional(), seven_day: rateWindow.optional() });
const modelId = z.string().regex(/^[a-zA-Z0-9._:-]{1,100}$/);
const raw = z.object({
  model: z.union([modelId, z.object({ id: modelId })]).optional(),
  context_window: z.object({ used_percentage: z.number().min(0).max(100).nullish() }).optional(),
  rate_limits: windows.optional(),
  prompt_cache: z
    .object({
      cache_read_input_tokens: counters.optional(),
      cache_creation_input_tokens: counters.optional(),
      ttl_remaining_seconds: counters.max(86400).optional(),
      hit_ratio: z.number().min(0).max(1).optional(),
    })
    .optional(),
});

export const statusLineObservation = z.strictObject({
  at: z.iso.datetime(),
  model: modelId.nullable(),
  contextUsedFraction: z.number().min(0).max(1).nullable(),
  read: counters.nullable(),
  written: counters.nullable(),
  ttl: counters.max(86400).nullable(),
  ratio: z.number().min(0).max(1).nullable(),
  rateLimits: windows.optional(),
});

export function parseStatusLine(value: unknown, at: string) {
  const parsed = raw.safeParse(value);
  if (!parsed.success) return null;
  const fields = parsed.data;
  const used = fields.context_window?.used_percentage;
  if (!fields.model && used == null && !fields.prompt_cache && !fields.rate_limits) return null;
  return statusLineObservation.parse({
    at,
    model: (typeof fields.model === 'string' ? fields.model : fields.model?.id) ?? null,
    contextUsedFraction: used == null ? null : used / 100,
    read: fields.prompt_cache?.cache_read_input_tokens ?? null,
    written: fields.prompt_cache?.cache_creation_input_tokens ?? null,
    ttl: fields.prompt_cache?.ttl_remaining_seconds ?? null,
    ratio: fields.prompt_cache?.hit_ratio ?? null,
    rateLimits: fields.rate_limits,
  });
}

async function readInput(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  const timer = setTimeout(() => process.stdin.destroy(), 120);
  try {
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 65536) break;
      chunks.push(bytes);
    }
    return size <= 65536 ? Buffer.concat(chunks) : Buffer.alloc(0);
  } finally {
    clearTimeout(timer);
  }
}

function chain(command: string, payload: Buffer) {
  // This is the user's existing Claude status line, opted into the same terminal by the user.
  return new Promise<void>((resolve) => {
    const child = spawn(command, [], {
      shell: true,
      windowsHide: true,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve();
    }, 2000);
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(payload);
    child.once('error', () => {
      clearTimeout(timer);
      resolve();
    });
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Standalone collector entry point. It emits only sanitized metrics, even when Claude sends paths. */
export async function collectStatusLine(id: string | undefined) {
  const directory = process.env.HS_INTERACTIVE_DIR;
  if (!id || !/^[A-Z0-9]{26}$/.test(id) || !directory || !isAbsolute(directory)) return;
  const root = join(directory, id);
  const payload = await readInput().catch(() => Buffer.alloc(0));
  const previous = await readFile(join(root, 'previous-status-line.txt'), 'utf8').catch(() => '');
  let observation: ReturnType<typeof parseStatusLine> = null;
  const pending = join(root, `observation-${randomUUID()}.tmp`);
  try {
    observation = parseStatusLine(JSON.parse(payload.toString('utf8')), new Date().toISOString());
    if (observation) {
      await writeFile(pending, JSON.stringify(observation), { flag: 'wx', mode: 0o600 });
      await rename(pending, join(root, 'observation.json'));
    }
  } catch {
    await unlink(pending).catch(() => undefined);
  }
  if (previous.length && previous.length <= 8192) await chain(previous, payload);
  else {
    const five = observation?.rateLimits?.five_hour?.used_percentage;
    const seven = observation?.rateLimits?.seven_day?.used_percentage;
    const line = [
      'HS',
      observation?.model,
      five === undefined ? null : `5h:${Math.round(five)}%`,
      seven === undefined ? null : `7d:${Math.round(seven)}%`,
      observation?.contextUsedFraction == null
        ? null
        : `ctx:${Math.round(observation.contextUsedFraction * 100)}%`,
    ]
      .filter(Boolean)
      .join(' ');
    process.stdout.write(`${line}\n`);
  }
}
