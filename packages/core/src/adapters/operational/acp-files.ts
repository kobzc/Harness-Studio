import { isAbsolute, relative, sep } from 'node:path';
import { z } from 'zod';
import type { BridgeTool } from '../../bridge/mcp.js';
import { isPathInsideRoot } from '../../git/git.js';

const base = z.object({ sessionId: z.string().min(1), path: z.string().min(1).max(1024) });
const read = base.extend({
  line: z.int().positive().nullish(),
  limit: z.int().positive().nullish(),
});
const write = base.extend({ content: z.string().max(24_000) });

// ACP addresses files under the session cwd. Resolve that namespace through the
// same live-folder tools as MCP, never by opening an agent-supplied absolute path.
export function acpClientFiles(
  cwd: string,
  tools: BridgeTool[],
  activity: (name: string, state: 'started' | 'finished' | 'file') => void,
) {
  const reader = tools.find((tool) => tool.name === 'read_project_text');
  const writer = tools.find((tool) => tool.name === 'save_project_text');
  if (!reader) throw new Error('Missing ACP reader');
  const revisions = new Map<string, string>();
  return {
    capabilities: { readTextFile: true, writeTextFile: !!writer },
    async handle(sessionId: string, method: string, raw: unknown) {
      const params = base.parse(raw);
      if (
        params.sessionId !== sessionId ||
        !isAbsolute(params.path) ||
        !isPathInsideRoot(cwd, params.path)
      )
        throw new Error('Outside ACP session');
      const path = relative(cwd, params.path).split(sep).join('/');
      activity(method, 'started');
      try {
        if (method === 'fs/read_text_file') {
          const { line, limit } = read.parse(raw);
          const result = z
            .object({ content: z.string(), sha256: z.string(), nextOffset: z.number().nullable() })
            .parse(await reader.call({ path }));
          if (result.nextOffset !== null)
            throw new Error('Use read_project_text with pagination for large documents');
          const start = (line ?? 1) - 1;
          const content = result.content
            .split(/(?<=\n)/)
            .slice(start, limit ? start + limit : undefined)
            .join('');
          if (!line && !limit) revisions.set(path, result.sha256);
          return { content };
        }
        if (method !== 'fs/write_text_file' || !writer) throw new Error('ACP write not granted');
        const { content } = write.parse(raw);
        // A missing revision only permits creation. Existing files require a full read.
        const result = z
          .object({ sha256: z.string() })
          .parse(await writer.call({ path, content, sha256: revisions.get(path) ?? null }));
        revisions.set(path, result.sha256);
        activity(path, 'file');
        return {};
      } finally {
        activity(method, 'finished');
      }
    },
  };
}
