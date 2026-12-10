import { z } from 'zod';
import type { TurnRequest } from '../adapters/operational/contracts.js';
import { redact } from '../raw/redact.js';
import type { BridgeTool } from './mcp.js';

const path = z.string().min(1).max(512);
const edit = z.strictObject({
  file_path: path,
  old_string: z.string().max(16000),
  new_string: z.string().max(16000),
  replace_all: z.boolean().optional(),
});
const write = z.strictObject({ file_path: path, content: z.string().max(24000) });
const request = z.object({
  tool_name: z.enum(['Edit', 'Write']),
  tool_use_id: z.string().min(1).max(128),
  input: z.unknown(),
});

export function claudePermissionTool(ask: NonNullable<TurnRequest['approveTool']>): BridgeTool {
  const seen = new Set<string>();
  const denied = { behavior: 'deny', message: 'This isolated file operation was not approved.' };
  return {
    name: 'permission_prompt',
    description: 'Request one desktop approval for an isolated Claude file edit.',
    inputSchema: {
      type: 'object',
      properties: {
        tool_name: { type: 'string' },
        tool_use_id: { type: 'string' },
        input: { type: 'object' },
      },
      required: ['tool_name', 'tool_use_id', 'input'],
    },
    async call(raw) {
      const parsed = request.safeParse(raw);
      if (!parsed.success || seen.size >= 64 || seen.has(parsed.data.tool_use_id)) return denied;
      const { tool_name, input, tool_use_id } = parsed.data;
      const update = tool_name === 'Edit' ? edit.safeParse(input) : write.safeParse(input);
      if (!update.success) return denied;
      seen.add(tool_use_id);
      const preview =
        'content' in update.data
          ? update.data.content
          : `- ${update.data.old_string}\n+ ${update.data.new_string}`;
      if (!(await ask('isolated_patch', [update.data.file_path], redact(preview).slice(0, 1600))))
        return denied;
      return { behavior: 'allow', updatedInput: update.data };
    },
  };
}
