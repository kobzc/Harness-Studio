import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';
import { answerChatLayer0 } from '../chat-l0/answer.js';
import { redact } from '../raw/redact.js';
import type { CoreMethodDeps } from '../rpc/methods.js';
import { mobilePage } from './mobile.js';

const input = z.strictObject({
  action: z.enum(['status', 'ask', 'draft', 'decline', 'recommend']),
  text: z.string().trim().min(1).max(1600).optional(),
  previous: z.string().max(1600).optional(),
  language: z.string().max(10).optional(),
  runId: z.string().max(80).optional(),
  id: z.uuid().optional(),
});
export function privateAddress(value: string) {
  return (
    isIPv4(value) && /^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(value)
  );
}
export class Companion {
  private server?: Server;
  private timeout?: NodeJS.Timeout;
  private generation = 0;
  private readonly directory: string;
  constructor(directory: string) {
    this.directory = directory;
  }
  stop() {
    this.generation++;
    clearTimeout(this.timeout);
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = undefined;
    return {};
  }
  async start(projectId: string, deps: CoreMethodDeps, active: () => boolean) {
    this.stop();
    const generation = this.generation;
    const current = () => generation === this.generation && active();
    const host = process.env.HS_MOBILE_ADDRESS ?? '127.0.0.1';
    if (!privateAddress(host)) throw new Error('PRIVATE_ADDRESS_REQUIRED');
    const token = randomBytes(32).toString('base64url');
    const expected = Buffer.from(`Bearer ${token}`);
    const config = {
      cert: readFileSync(join(this.directory, 'mobile-cert.pem')),
      key: readFileSync(join(this.directory, 'mobile-key.pem')),
      minVersion: 'TLSv1.2' as const,
      requestTimeout: 6000,
      headersTimeout: 5000,
      maxHeaderSize: 4096,
    };
    const server = createServer(config, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      const deny = () => res.writeHead(403).end();
      if (!current()) return deny();
      if (req.url === '/' && req.method === 'GET') {
        const nonce = randomBytes(18).toString('base64url');
        res.setHeader(
          'Content-Security-Policy',
          `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'`,
        );
        return res
          .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          .end(mobilePage(nonce));
      }
      const auth = Buffer.from(req.headers.authorization ?? '');
      if (
        req.method !== 'POST' ||
        req.url !== '/api' ||
        req.headers['content-type'] !== 'application/json' ||
        auth.length !== expected.length ||
        !timingSafeEqual(auth, expected)
      )
        return deny();
      try {
        let raw = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 6000) return deny();
        }
        if (!current()) return deny();
        const result = await handle(projectId, deps, input.parse(JSON.parse(raw)));
        if (!current()) return deny();
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
      } catch {
        deny();
      }
    });
    this.server = server;
    server.maxConnections = 6;
    server.setTimeout(15000);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string' || !current()) {
      server.close();
      throw new Error('EXPIRED');
    }
    this.timeout = setTimeout(() => this.stop(), 30 * 60000);
    this.timeout.unref();
    return {
      url: `https://${host}:${address.port}`,
      token,
      expiresAt: new Date(Date.now() + 1800000).toISOString(),
    };
  }
}

async function handle(
  projectId: string,
  { repos, direct, operations }: CoreMethodDeps,
  { action, id, runId, text, previous, language }: z.infer<typeof input>,
) {
  if (action === 'ask' && text) {
    const answer = await answerChatLayer0({
      projectId,
      repos,
      text,
      previous,
      locale: language === 'en' ? 'en' : language === 'es' ? 'es' : 'pt-BR',
      allowFileContext: false,
    });
    return {
      answer: redact(
        [
          answer.title,
          ...answer.blocks.flatMap(({ data }) => {
            const block = data as {
              text?: string;
              items?: Array<string | { label: string }>;
              rows?: string[][];
            };
            return (
              block.text ??
              block.items?.map((item) => (typeof item === 'string' ? item : item.label)) ??
              block.rows?.map((row) => row.join(' · ')) ??
              []
            );
          }),
        ].join('\n'),
      ).slice(0, 8000),
    };
  }
  if (action === 'draft' && text) {
    repos.drafts.create({ projectId, body: redact(text), origin: 'user' });
    return {};
  }
  if ((action === 'decline' || action === 'recommend') && id && runId && operations) {
    if (action === 'decline') return operations.approvals.resolve(projectId, runId, id, false);
    operations.approvals.recommend(projectId, runId, id);
    return {};
  }
  if (action !== 'status') throw new Error('INVALID');
  const history = direct?.history(projectId);
  const runs = operations?.store.list(projectId).slice(0, 20) ?? [];
  return {
    name: repos.projects.getById(projectId)?.name,
    tasks: repos.tasks
      .listByProject(projectId)
      .slice(0, 20)
      .map((task) => redact(`${task.status} · ${task.title}`)),
    chats: (history?.turns ?? [])
      .slice(-10)
      .reverse()
      .map((turn) =>
        redact(
          [turn.status, turn.prompt.slice(0, 320), turn.response.slice(0, 800), turn.activity]
            .filter(Boolean)
            .join('\n'),
        ),
      ),
    activity: runs.map((run) => `${run.provider} · ${run.status} · ${run.taskId}`),
    cards:
      operations?.approvals
        .forProject(projectId)
        .map(({ id, runId, operation, paths, detail }) => ({
          id,
          runId,
          operation,
          paths:
            operation === 'project_command' || operation === 'browser'
              ? []
              : paths.map((path) => redact(path)),
          detail: redact(
            operation === 'project_command'
              ? ((detail ?? '').split('\n')[0] ?? '')
              : (detail ?? ''),
          ).slice(0, 1800),
        })) ?? [],
  };
}
