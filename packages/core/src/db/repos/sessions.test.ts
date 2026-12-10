import { afterEach, beforeEach, expect, test } from 'vitest';
import { migrate } from '../migrate.js';
import { type DatabaseHandle, openDatabase } from '../sqlite.js';
import { ProjectsRepo } from './projects.js';
import { SessionsRepo } from './sessions.js';

let handle: DatabaseHandle;
let sessions: SessionsRepo;

const draft = {
  projectId: 'a',
  provider: 'codex',
  requestedModel: 'requested-fixture-model',
  role: 'implementer',
} as const;

beforeEach(() => {
  handle = openDatabase(':memory:');
  migrate(handle);
  const projects = new ProjectsRepo(handle);
  projects.add({ id: 'a', rootPath: 'C:/fixture-a' });
  projects.add({ id: 'b', rootPath: 'C:/fixture-b' });
  sessions = new SessionsRepo(handle);
});

afterEach(() => handle.close());

test('stores factual session state and rejects stale, illegal and cross-project transitions', () => {
  const session = sessions.create(draft);
  expect(session).toMatchObject({
    state: 'queued',
    effectiveModel: null,
    endedAt: null,
    warmth: { state: 'unknown', source: 'none', resumable: false },
  });
  const queued = { state: 'queued', revision: 0 } as const;
  expect(sessions.transition('b', session.id, queued, 'starting')).toBe(false);
  expect(sessions.transition('a', session.id, queued, 'running')).toBe(false);
  expect(sessions.transition('a', session.id, queued, 'blocked')).toBe(true);
  expect(sessions.transition('a', session.id, { state: 'blocked', revision: 1 }, 'queued')).toBe(
    true,
  );
  expect(sessions.transition('a', session.id, queued, 'starting')).toBe(false);
  expect(sessions.transition('a', session.id, { state: 'queued', revision: 2 }, 'starting')).toBe(
    true,
  );
  expect(sessions.transition('a', session.id, { state: 'starting', revision: 3 }, 'running')).toBe(
    true,
  );
  expect(
    sessions.transition('a', session.id, { state: 'running', revision: 4 }, 'interrupting'),
  ).toBe(true);
  expect(
    sessions.transition('a', session.id, { state: 'interrupting', revision: 5 }, 'interrupted'),
  ).toBe(true);
  expect(
    sessions.transition('a', session.id, { state: 'interrupted', revision: 6 }, 'starting'),
  ).toBe(false);
  const [stored] = new SessionsRepo(handle).list('a');
  expect(stored).toMatchObject({
    id: session.id,
    state: 'interrupted',
    endedAt: expect.any(String),
  });
  expect(sessions.list('b')).toEqual([]);
});

test('keeps parent and run associations within one project', () => {
  let now = new Date('2026-12-10T12:00:00.000Z');
  sessions = new SessionsRepo(handle, () => now);
  const parent = sessions.create(draft);
  now = new Date('2026-12-10T09:00:00-04:00');
  const child = sessions.create({
    ...draft,
    parentSessionId: parent.id,
  });
  expect(child.createdAt).toBe('2026-12-10T13:00:00.000Z');
  expect(sessions.list('a').map((session) => session.id)).toEqual([child.id, parent.id]);
  handle.db.exec(`
    INSERT INTO runs (
      id, project_id, purpose, provider, runtime_id, cli_version, model_ref_json,
      permission_profile, status, started_at
    ) VALUES ('run-a', 'a', 'dispatch', 'codex', 'fixture', '1.0', '{}', 'read-only',
              'queued', '2026-12-10T12:00:00.000Z');
  `);
  expect(sessions.create({ ...draft, runId: 'run-a' }).runId).toBe('run-a');
  expect(() => sessions.create({ ...draft, projectId: 'b', runId: 'run-a' })).toThrow(
    /FOREIGN KEY/,
  );
  expect(() => sessions.create({ ...draft, projectId: 'b', parentSessionId: parent.id })).toThrow(
    /FOREIGN KEY/,
  );
  expect(sessions.list('b')).toEqual([]);
});
