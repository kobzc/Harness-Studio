import { mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Project, ProviderId, SessionState } from '@hs/protocol';
import { z } from 'zod';
import { resolveProviderCommand } from '../adapters/operational/process.js';
import type { Repositories } from '../db/repos/index.js';
import { sameFilesystemPath } from '../git/git.js';
import { OperationError } from '../runs/errors.js';
import { statusLineObservation } from './status-line.js';

const settings = z.object({
  statusLine: z.object({ type: z.literal('command'), command: z.string().max(8192) }).optional(),
});
const executable: Record<ProviderId, string> = {
  codex: 'codex',
  claude: 'claude',
  antigravity: 'agy',
};

async function readSmall(path: string, limit = 128 * 1024) {
  const info = await stat(path);
  if (!info.isFile() || info.size > limit) throw new Error('Local metadata is unavailable.');
  return readFile(path, 'utf8');
}

async function previousStatusLine(root: string) {
  // Project-local status line overrides checked-in project settings and home settings.
  for (const path of [
    join(root, '.claude', 'settings.local.json'),
    join(root, '.claude', 'settings.json'),
    join(homedir(), '.claude', 'settings.json'),
  ]) {
    try {
      const config = settings.parse(JSON.parse(await readSmall(path)));
      if (config.statusLine) return config.statusLine.command;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return null;
}

export class InteractiveSessions {
  private readonly repos: Repositories;
  private readonly directory: string;
  private readonly alive = new Map<
    string,
    { projectId: string; collector: boolean; state: SessionState; revision: number }
  >();

  constructor(repos: Repositories, dataDir: string) {
    this.repos = repos;
    this.directory = join(dataDir, 'interactive');
    repos.productRecords.handle.db
      .prepare(`UPDATE sessions SET state='interrupted', revision=revision+1, ended_at=?
      WHERE id IN (SELECT session_id FROM interactive_sessions) AND state IN ('queued','starting','running')`)
      .run(new Date().toISOString());
  }

  async begin(project: Project, provider: ProviderId, collector: boolean, validate: () => void) {
    if (
      !project.allowedProviders.includes(provider) ||
      process.env.HARNESS_STUDIO_DISABLE_PROVIDER_READS === '1' ||
      (collector && provider !== 'claude')
    )
      throw new OperationError(
        'TERMINAL_PROVIDER_UNAVAILABLE',
        'Interactive provider launch is not available.',
      );
    const root = await realpath(project.rootPath);
    if (!sameFilesystemPath(root, project.rootPath)) throw new Error('Project root changed.');
    const { command, env } = await resolveProviderCommand(executable[provider]);
    const prior = collector ? await previousStatusLine(root) : null;
    validate();
    const session = this.repos.productRecords.handle.transaction(() => {
      const session = this.repos.sessions.create({
        projectId: project.id,
        provider,
        requestedModel: 'interactive',
        role: 'interactive',
        worktree: root,
      });
      this.repos.productRecords.handle.db
        .prepare('INSERT INTO interactive_sessions (session_id,statusline) VALUES (?,?)')
        .run(session.id, Number(collector));
      this.repos.sessions.transition(
        project.id,
        session.id,
        { state: 'queued', revision: 0 },
        'starting',
      );
      return session;
    });
    const id = session.id;
    const args = [...command.prefixArgs];
    this.alive.set(id, { projectId: project.id, collector, state: 'starting', revision: 1 });
    try {
      if (collector) {
        const entry = join(dirname(resolve(process.argv[1] ?? '')), 'status-line.mjs');
        await stat(entry);
        const wrap = (value: string) => {
          if (/["%\r\n`$]/.test(value))
            throw new Error('The collector runtime path contains shell metacharacters.');
          return `"${value}"`;
        };
        const directory = join(this.directory, id);
        await mkdir(directory, { recursive: true, mode: 0o700 });
        if (prior)
          await writeFile(join(directory, 'previous-status-line.txt'), prior, {
            flag: 'wx',
            mode: 0o600,
          });
        const config = join(directory, 'settings.json');
        const bridge = `${wrap(process.execPath)} ${wrap(entry)} ${id}`;
        await writeFile(
          config,
          JSON.stringify({ statusLine: { type: 'command', command: bridge } }),
          { flag: 'wx', mode: 0o600 },
        );
        args.push('--settings', config);
        env.HS_INTERACTIVE_DIR = this.directory;
      }
      validate();
      return { id, executable: command.file, args, env };
    } catch (error) {
      await this.finish(id, 'failed');
      throw error;
    }
  }

  started(id: string, projectId: string) {
    const lease = this.alive.get(id);
    if (!lease || lease.projectId !== projectId || lease.state !== 'starting')
      throw new Error('Interactive session unavailable.');
    const handle = this.repos.productRecords.handle;
    handle.transaction(() => {
      if (!this.repos.sessions.transition(projectId, id, lease, 'running'))
        throw new Error('Interactive session unavailable.');
      handle.db
        .prepare('UPDATE interactive_sessions SET started_at=? WHERE session_id=?')
        .run(new Date().toISOString(), id);
    });
    this.alive.set(id, { ...lease, state: 'running', revision: lease.revision + 1 });
    return {};
  }

  async sample(id: string) {
    const lease = this.alive.get(id);
    if (!lease?.collector || lease.state !== 'running') return {};
    try {
      const data = statusLineObservation.parse(
        JSON.parse(await readSmall(join(this.directory, id, 'observation.json'), 4096)),
      );
      if (!this.alive.has(id)) return {};
      const repo = this.repos.productRecords.handle.db;
      repo
        .prepare(`UPDATE interactive_sessions SET observation_json=? WHERE session_id=? AND
        (observation_json IS NULL OR json_extract(observation_json,'$.at') < ?)`)
        .run(JSON.stringify(data), id, data.at);
    } catch {
      /* A collector can have no sample yet. */
    }
    return {};
  }

  async finish(id: string, state: 'done' | 'failed' | 'interrupted') {
    const lease = this.alive.get(id);
    if (!lease) return {};
    await this.sample(id);
    this.alive.delete(id);
    this.repos.sessions.transition(
      lease.projectId,
      id,
      lease,
      state === 'done' && lease.state === 'starting' ? 'failed' : state,
    );
    if (lease.collector)
      await rm(join(this.directory, id), { recursive: true, force: true }).catch(() => undefined);
    return {};
  }
}
