import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// One PO authorization covers all providers, restarts, retries and disposable profiles.
// A crash after reservation consumes the attempt. Never refund an ambiguous send.
export function reserveLiveTurn(root, grant, provider, scenario) {
  const { id, total, expiresAt, limits } = grant ?? {};
  const valid = (n) => Number.isSafeInteger(n) && n > 0;
  if (
    !root ||
    typeof id !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,96}$/.test(id) ||
    !valid(total) ||
    !limits ||
    !Object.hasOwn(limits, provider) ||
    !Object.entries(limits).every(
      ([key, n]) => ['codex', 'claude', 'antigravity'].includes(key) && valid(n),
    ) ||
    typeof expiresAt !== 'string' ||
    !(Date.parse(expiresAt) > Date.now())
  ) {
    throw Error('A current, explicit HS_QA_AUTHORIZATION with provider limits is required');
  }
  const policy = JSON.stringify([total, expiresAt, Object.entries(limits).sort()]);
  mkdirSync(root, { recursive: true });
  const db = new DatabaseSync(join(root, 'live-turns.sqlite'));
  try {
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS attempts (
        grant_id TEXT NOT NULL, policy TEXT NOT NULL, provider TEXT NOT NULL,
        scenario TEXT NOT NULL, reserved_at TEXT NOT NULL);
      BEGIN IMMEDIATE`);
    const previous = db.prepare('SELECT policy, provider FROM attempts WHERE grant_id=?').all(id);
    if (previous.some((row) => row.policy !== policy)) throw Error('Authorization changed');
    if (
      previous.length >= total ||
      previous.filter((row) => row.provider === provider).length >= limits[provider] ||
      Date.parse(expiresAt) <= Date.now()
    )
      throw Error('Live turn budget exhausted or expired');
    db.prepare('INSERT INTO attempts VALUES (?,?,?,?,?)').run(
      id,
      policy,
      provider,
      scenario,
      new Date().toISOString(),
    );
    db.exec('COMMIT');
    return { id, attempt: previous.length + 1, total };
  } finally {
    db.close();
  }
}
