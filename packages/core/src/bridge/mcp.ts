import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

const supported = ['2025-11-25', '2025-06-18', '2025-03-26'];
const requestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string().max(100), z.number().int()]).optional(),
  method: z.string().max(100),
  params: z.record(z.string(), z.unknown()).optional(),
});

export interface BridgeTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly?: boolean;
  call(args: unknown): unknown | Promise<unknown>;
}

/** A capability that exists only for one admitted run. No static port or desktop credentials. */
export async function openMcpBridge(
  tools: BridgeTool[],
  signal: AbortSignal,
  activity?: (name: string, state: 'started' | 'finished', result?: unknown) => void,
) {
  signal.throwIfAborted();
  const path = `/${randomBytes(32).toString('hex')}/mcp`;
  let initialized = false;
  let toolsListed = false;
  const server = createServer(
    // Tool calls can legitimately wait for the native approval card. The per-turn abort
    // signal and ToolApprovals' 60-second expiry bound the request lifetime.
    { requestTimeout: 0, headersTimeout: 4000, maxHeaderSize: 8192 },
    async (req, res) => {
      const host = `127.0.0.1:${(server.address() as AddressInfo | null)?.port}`;
      if (req.url !== path || req.headers.host !== host || req.headers.origin) {
        res.writeHead(404).end();
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      if (!req.headers['content-type']?.startsWith('application/json')) {
        res.writeHead(415).end();
        return;
      }
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          const bytes = Buffer.from(chunk);
          size += bytes.length;
          // JSON may escape each UTF-16 unit in a 24,000-character edit as six bytes.
          if (size > 160 * 1024) {
            res.writeHead(413).end();
            return;
          }
          chunks.push(bytes);
        }
        const frame = requestSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        if (frame.id === undefined) {
          res.writeHead(202).end();
          return;
        }
        const respond = (payload: object) =>
          res
            .writeHead(200, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ jsonrpc: '2.0', id: frame.id, ...payload }));
        if (signal.aborted) {
          res.writeHead(410).end();
          return;
        }
        if (frame.method === 'initialize') {
          initialized = true;
          const version = frame.params?.protocolVersion;
          respond({
            result: {
              protocolVersion:
                typeof version === 'string' && supported.includes(version) ? version : supported[0],
              serverInfo: { name: 'harness-bridge', version: '0.1.0' },
              capabilities: { tools: {} },
            },
          });
        } else if (frame.method === 'ping') {
          respond({ result: {} });
        } else if (initialized && frame.method === 'tools/list') {
          toolsListed = true;
          respond({
            result: {
              tools: tools.map(({ name, description, inputSchema, readOnly }) => ({
                name,
                description,
                inputSchema,
                ...(readOnly === undefined
                  ? {}
                  : { annotations: { readOnlyHint: readOnly, openWorldHint: false } }),
              })),
            },
          });
        } else if (initialized && frame.method === 'tools/call') {
          const tool = tools.find((item) => item.name === frame.params?.name);
          if (!tool) {
            respond({ error: { code: -32602, message: 'Unknown bridge tool' } });
            return;
          }
          activity?.(tool.name, 'started');
          try {
            const value = await tool.call(frame.params?.arguments ?? {});
            activity?.(tool.name, 'finished', value);
            respond({ result: { content: [{ type: 'text', text: JSON.stringify(value) }] } });
          } catch (error) {
            activity?.(tool.name, 'finished');
            const message =
              error instanceof Error &&
              [
                'Project file changed. Read it again before editing.',
                'Project file not found',
                'Invalid text range',
                'Protected project path',
                'Use paginated byte reads for large files',
                'Project operation declined',
                'Unsupported project task. Use a test, build, check or package script.',
                'An edit is already pending for this path',
              ].includes(error.message)
                ? error.message
                : error instanceof z.ZodError
                  ? 'Invalid tool arguments. Check the declared input schema.'
                  : 'Denied by the active task scope, route or budget.';
            respond({
              result: {
                isError: true,
                content: [{ type: 'text', text: message }],
              },
            });
          }
        } else {
          respond({ error: { code: -32601, message: 'Unsupported bridge method' } });
        }
      } catch {
        if (!res.headersSent) res.writeHead(400).end();
      }
    },
  );
  server.maxConnections = 4;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
  const close = () => {
    signal.removeEventListener('abort', close);
    server.close();
    server.closeAllConnections();
  };
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted) close();
  const waitForTools = async () => {
    const deadline = Date.now() + 20_000;
    while (!toolsListed && Date.now() < deadline) await delay(50, undefined, { signal });
    if (!toolsListed) throw new Error('Antigravity ACP did not load the project tools.');
  };
  return { url, close, waitForTools };
}
