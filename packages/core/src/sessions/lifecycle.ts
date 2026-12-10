import type { SessionState } from '@hs/protocol';

const nextStates: Record<SessionState, readonly SessionState[]> = {
  queued: ['starting', 'blocked', 'interrupted'],
  starting: ['running', 'blocked', 'failed', 'interrupting', 'interrupted'],
  running: [
    'waiting_approval',
    'verifying',
    'blocked',
    'interrupting',
    'done',
    'failed',
    'interrupted',
  ],
  waiting_approval: ['running', 'blocked', 'failed', 'interrupting', 'interrupted'],
  verifying: ['done', 'blocked', 'failed', 'interrupting', 'interrupted'],
  blocked: ['queued', 'failed', 'interrupted'],
  interrupting: ['interrupted', 'done', 'failed'],
  done: [],
  failed: [],
  interrupted: [],
};

export function canTransitionSession(from: SessionState, to: SessionState): boolean {
  return nextStates[from].includes(to);
}

export function isTerminalSession(state: SessionState): boolean {
  return nextStates[state].length === 0;
}
