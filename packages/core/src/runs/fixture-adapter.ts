import { setTimeout } from 'node:timers/promises';
import type { HandoffCapsule, ProviderId, RuntimeId } from '@hs/protocol';
import { z } from 'zod';

type Signal =
  | { kind: 'progress'; text: string }
  | { kind: 'result'; text: string }
  | { kind: 'failure'; text: string };

interface FixtureAdapter {
  provider: ProviderId;
  runtime: RuntimeId;
  version: string;
  model: string;
  normalize(value: unknown): Signal | null;
  replay(capsule: HandoffCapsule | null, fail: boolean): readonly Signal[];
}

/** Curated wire excerpts beside the existing recorded telemetry fixtures. Only text is exposed. */
const CodexFrame = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('item/agentMessage/delta'),
    params: z.object({ delta: z.string() }),
  }),
  z.object({
    method: z.literal('item/completed'),
    params: z.object({ item: z.object({ type: z.literal('agentMessage'), text: z.string() }) }),
  }),
  z.object({
    method: z.literal('error'),
    params: z.object({ error: z.object({ message: z.string() }) }),
  }),
]);

const AntigravityFrame = z.discriminatedUnion('event', [
  z.object({ event: z.literal('step_update'), step_update: z.object({ text_delta: z.string() }) }),
  z.object({ event: z.literal('result'), result: z.string() }),
  z.object({ event: z.literal('error'), message: z.string() }),
]);

const ClaudeFrame = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('assistant'),
    message: z.object({
      content: z.array(z.object({ type: z.literal('text'), text: z.string() })).min(1),
    }),
  }),
  z.object({
    type: z.literal('result'),
    is_error: z.boolean(),
    result: z.string().optional(),
    errors: z.array(z.string()).optional(),
  }),
]);

function makeAdapter(
  identity: Pick<FixtureAdapter, 'provider' | 'runtime' | 'version' | 'model'>,
  normalize: FixtureAdapter['normalize'],
  frames: (analysis: string, result: string, failure: string, fail: boolean) => unknown[],
): FixtureAdapter {
  return {
    ...identity,
    normalize,
    replay(capsule, fail) {
      const analysis = capsule
        ? `Resumed from checkpoint at step ${capsule.completed}; predecessor event ${capsule.eventId}.`
        : 'Fixture analysis completed.';
      const result = capsule
        ? `Fixture continuation completed for ${capsule.specRef ?? 'the task'}.`
        : 'Fixture result available. Run Verify to check the actual workspace.';
      return frames(
        analysis,
        result,
        'The fixture reported a simulated adapter failure.',
        fail,
      ).map((frame) => {
        const event = normalize(frame);
        if (!event) throw new Error('Invalid bundled fixture frame');
        return { ...event, text: event.text.slice(0, 500) };
      });
    },
  };
}

export const fixtureAdapters: Record<ProviderId, FixtureAdapter> = {
  codex: makeAdapter(
    { provider: 'codex', runtime: 'codex-appserver', version: '0.173.0', model: 'gpt-6-luna' },
    (value) => {
      const parsed = CodexFrame.safeParse(value);
      if (!parsed.success) return null;
      const frame = parsed.data;
      switch (frame.method) {
        case 'item/agentMessage/delta':
          return { kind: 'progress', text: frame.params.delta };
        case 'item/completed':
          return { kind: 'result', text: frame.params.item.text };
        case 'error':
          return { kind: 'failure', text: frame.params.error.message };
      }
    },
    (analysis, result, failure, fail) => [
      { method: 'item/agentMessage/delta', params: { delta: analysis } },
      fail
        ? { method: 'error', params: { error: { message: failure } } }
        : { method: 'item/completed', params: { item: { type: 'agentMessage', text: result } } },
    ],
  ),
  antigravity: makeAdapter(
    {
      provider: 'antigravity',
      runtime: 'agy-headless',
      version: '1.5.23',
      model: 'gemini-4-hydrogen',
    },
    (value) => {
      const parsed = AntigravityFrame.safeParse(value);
      if (!parsed.success) return null;
      const frame = parsed.data;
      switch (frame.event) {
        case 'step_update':
          return { kind: 'progress', text: frame.step_update.text_delta };
        case 'result':
          return { kind: 'result', text: frame.result };
        case 'error':
          return { kind: 'failure', text: frame.message };
      }
    },
    (analysis, result, failure, fail) => [
      { event: 'step_update', step_update: { text_delta: analysis } },
      fail ? { event: 'error', message: failure } : { event: 'result', result },
    ],
  ),
  claude: makeAdapter(
    {
      provider: 'claude',
      runtime: 'claude-streamjson',
      version: '2.1.334',
      model: 'claude-sonnet-5-5',
    },
    (value) => {
      const parsed = ClaudeFrame.safeParse(value);
      if (!parsed.success) return null;
      const frame = parsed.data;
      if (frame.type === 'assistant') {
        return {
          kind: 'progress',
          text: frame.message.content.map((part) => part.text).join('\n'),
        };
      }
      return frame.is_error
        ? { kind: 'failure', text: frame.errors?.join('\n') || 'Fixture error' }
        : { kind: 'result', text: frame.result ?? '' };
    },
    (analysis, result, failure, fail) => [
      { type: 'assistant', message: { content: [{ type: 'text', text: analysis }] } },
      {
        type: 'result',
        is_error: fail,
        result: fail ? undefined : result,
        errors: fail ? [failure] : undefined,
      },
    ],
  ),
};

export function waitForFixture(ms: number, signal: AbortSignal): Promise<void> {
  return setTimeout(ms, undefined, { signal });
}
