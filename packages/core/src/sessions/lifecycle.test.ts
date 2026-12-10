import { SESSION_STATES, type SessionState } from '@hs/protocol';
import { expect, test } from 'vitest';
import { canTransitionSession, isTerminalSession } from './lifecycle.js';

test('validates every pair of session lifecycle states', () => {
  const permitted: Record<SessionState, string> = {
    queued: 'starting blocked interrupted',
    starting: 'running blocked failed interrupting interrupted',
    running: 'waiting_approval verifying blocked interrupting done failed interrupted',
    waiting_approval: 'running blocked failed interrupting interrupted',
    verifying: 'done blocked failed interrupting interrupted',
    blocked: 'queued failed interrupted',
    interrupting: 'interrupted done failed',
    done: '',
    failed: '',
    interrupted: '',
  };
  for (const from of SESSION_STATES) {
    for (const to of SESSION_STATES) {
      expect(canTransitionSession(from, to), `${from} → ${to}`).toBe(
        permitted[from].split(' ').includes(to),
      );
    }
    expect(isTerminalSession(from)).toBe(['done', 'failed', 'interrupted'].includes(from));
  }
});
