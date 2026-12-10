import { expect, it, vi } from 'vitest';
import { claudeToolArgs } from '../adapters/operational/stream-adapters.js';
import { claudePermissionTool } from '../bridge/claude-permissions.js';
import { parseStatusLine } from './status-line.js';

it('keeps only session metrics from the Claude status line', () => {
  const at = '2026-12-10T12:00:00.000Z';
  expect(
    parseStatusLine(
      {
        model: { id: 'claude-sonnet-5-5', display_name: 'Unexpected field' },
        context_window: { used_percentage: 75, total_input_tokens: 123456 },
        rate_limits: {
          five_hour: { used_percentage: 20, resets_at: 1797000000, plan: 'untrusted' },
        },
        transcript_path: 'personal-local-path',
      },
      at,
    ),
  ).toEqual({
    at,
    model: 'claude-sonnet-5-5',
    contextUsedFraction: 0.75,
    read: null,
    written: null,
    ttl: null,
    ratio: null,
    rateLimits: { five_hour: { used_percentage: 20, resets_at: 1797000000 } },
  });
  expect(parseStatusLine({ transcript_path: 'personal-local-path' }, at)).toBeNull();
});

it('requires individual Claude approval for a single edit and denies a replay or another tool', async () => {
  const ask = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const tool = claudePermissionTool(ask);
  const args = {
    tool_use_id: 'edit-1',
    tool_name: 'Edit',
    input: { file_path: 'src/file.ts', old_string: 'old', new_string: 'new' },
  };
  expect(await tool.call(args)).toEqual({ behavior: 'allow', updatedInput: args.input });
  expect(ask).toHaveBeenCalledWith('isolated_patch', ['src/file.ts'], '- old\n+ new');
  expect(await tool.call(args)).toMatchObject({ behavior: 'deny' });
  expect(await tool.call({ ...args, tool_use_id: 'shell-1', tool_name: 'Bash' })).toMatchObject({
    behavior: 'deny',
  });
  expect(await tool.call({ ...args, tool_use_id: 'edit-2' })).toMatchObject({ behavior: 'deny' });
  expect(ask).toHaveBeenCalledTimes(2);
  expect(() => claudeToolArgs({ access: 'isolated_write' })).toThrow(/transport/i);
  expect(
    claudeToolArgs({ access: 'isolated_write', bridgeUrl: 'http://127.0.0.1:1234/token' }),
  ).toContain('mcp__hs__permission_prompt');
});
