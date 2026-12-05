import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';

const permLogPath = process.env.HS_PERM_LOG?.trim() || '';

function logEvent(entry) {
  if (!permLogPath) {
    return;
  }
  try {
    mkdirSync(dirname(permLogPath), { recursive: true });
    const line = JSON.stringify({ t: new Date().toISOString(), ...entry });
    appendFileSync(permLogPath, `${line}\n`, 'utf8');
  } catch {
    // Fail-safe logging: never break MCP stdio protocol on log write error.
  }
}

function sendResponse(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

logEvent({ event: 'started', pid: process.pid });

const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return;
  }

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    logEvent({ event: 'parse_error', rawLine: trimmed });
    return;
  }

  if (!msg || typeof msg !== 'object') {
    return;
  }

  logEvent({
    event: 'rpc',
    method: typeof msg.method === 'string' ? msg.method : null,
    id: msg.id ?? null,
    raw: msg,
  });

  if (msg.id === undefined || msg.id === null) {
    logEvent({
      event: 'notification',
      method: typeof msg.method === 'string' ? msg.method : null,
      params: msg.params ?? null,
    });
    return;
  }

  if (msg.method === 'initialize') {
    const requestedVersion =
      typeof msg.params?.protocolVersion === 'string' && msg.params.protocolVersion.length > 0
        ? msg.params.protocolVersion
        : '2024-11-05';
    sendResponse({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'hs-m0-permission-stub', version: '0.1.0' },
      },
    });
    return;
  }

  if (msg.method === 'ping') {
    sendResponse({
      jsonrpc: '2.0',
      id: msg.id,
      result: {},
    });
    return;
  }

  if (msg.method === 'tools/list') {
    sendResponse({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: [
          {
            name: 'permission_prompt',
            description:
              'M0 C-P8 permission prompt stub that logs raw request payloads and denies edits.',
            inputSchema: {
              type: 'object',
              properties: {
                tool_name: { type: 'string' },
                input: { type: 'object', additionalProperties: true },
                tool_use_id: { type: 'string' },
              },
              additionalProperties: true,
            },
          },
        ],
      },
    });
    return;
  }

  if (msg.method === 'tools/call') {
    const toolName = msg.params?.name;
    logEvent({
      event: 'tools/call',
      id: msg.id,
      toolName: typeof toolName === 'string' ? toolName : null,
      params: msg.params ?? null,
      raw: msg,
    });

    if (toolName === 'permission_prompt') {
      sendResponse({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                behavior: 'deny',
                message: 'Denied by M0 C-P8 stub',
              }),
            },
          ],
        },
      });
      return;
    }

    sendResponse({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Unsupported tool: ${String(toolName ?? '')}`,
          },
        ],
      },
    });
    return;
  }

  sendResponse({
    jsonrpc: '2.0',
    id: msg.id,
    error: {
      code: -32601,
      message: `Method not found: ${String(msg.method ?? '')}`,
    },
  });
});

rl.on('close', () => {
  process.exit(0);
});
