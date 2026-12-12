import { randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type DirectBlock,
  type DirectConversation,
  type DirectPermission,
  type DirectProvider,
  type DirectSend,
  type DirectSendResult,
  type DirectTurn,
  DispatchTargetSchema,
} from '@hs/protocol';
import type {
  PreparedProfile,
  ProviderTransport,
  TurnEvent,
} from '../adapters/operational/contracts.js';
import { approvedReadOnlyTargets } from '../adapters/operational/profiles.js';
import { ATTESTATION_TTL_MS, REQUIRED_ATTESTATIONS } from '../billing/attestations.js';
import { evaluateReadOnlyAdmission, type ProviderContext } from '../billing/provider-context.js';
import { openMcpBridge } from '../bridge/mcp.js';
import { projectFileTools } from '../bridge/project-files.js';
import { sameFilesystemPath } from '../git/git.js';
import { ACTIVE_PROJECT_SETTING_KEY } from '../projects/service.js';
import { redact } from '../raw/redact.js';
import { antigravityCreditPreview, type OperationalService } from './operational.js';

const billingScope = 'direct-chat';
const quotaFloor = 15;
const confirmationTTL = 300_000;
const idleLimit = 10 * 60_000;

type ConversationRow = {
  id: string;
  title: string;
  files: DirectConversation['files'];
  project_root: string | null;
  target_json: string;
  identity_epoch: string;
  cli_version: string;
  native_session: string | null;
};
type TurnRow = Omit<DirectTurn, 'conversationId'> & { conversation_id: string };
type Approval = {
  key: string;
  epoch: string;
  folder: string | null;
  billing: boolean;
  zero: boolean;
  expires: number;
};

class DirectBlocked extends Error {
  readonly reason: DirectBlock;
  constructor(reason: DirectBlock) {
    super(reason);
    this.reason = reason;
  }
}

const blocked = (reason: DirectBlock): never => {
  throw new DirectBlocked(reason);
};
const sameTarget = (a: DirectSend['target'], b: DirectSend['target']) =>
  a.provider === b.provider &&
  a.model === b.model &&
  a.effort === b.effort &&
  a.speed === b.speed &&
  a.serviceTier === b.serviceTier;
const permissionKey = (id: string) => `direct.permission:${id}`;

export class DirectChatService {
  private readonly workers = new Map<string, AbortController>();
  private readonly confirmations = new Map<string, Approval>();
  private preparing = false;
  private closed = false;
  private readonly operations: OperationalService;
  private readonly dataDir: string;
  private readonly assertWritable?: () => void;

  constructor(operations: OperationalService, dataDir: string, assertWritable?: () => void) {
    this.operations = operations;
    this.dataDir = dataDir;
    this.assertWritable = assertWritable;
    this.db
      .prepare("UPDATE direct_turns SET status='interrupted',activity=NULL WHERE status='running'")
      .run();
  }

  private get db() {
    return this.operations.store.db.db;
  }
  private get repos() {
    return this.operations.store.repos;
  }

  providers(): DirectProvider[] {
    return this.operations.connections().map((connection) => ({
      connection,
      targets: approvedReadOnlyTargets.filter(
        (target) =>
          target.provider === connection.provider &&
          this.operations.hasReadOnlyProfile(target) &&
          connection.models.some(
            (model) =>
              model.id === target.model &&
              target.effort !== null &&
              model.efforts.includes(target.effort),
          ),
      ),
    }));
  }

  private active(projectId: string | null) {
    if ((this.repos.settings.get<string>(ACTIVE_PROJECT_SETTING_KEY) ?? null) !== projectId) {
      blocked('folder_unavailable');
    }
    const project = projectId === null ? null : this.repos.projects.getById(projectId);
    if (projectId !== null && !project) blocked('folder_unavailable');
    return project;
  }

  history(projectId: string | null) {
    this.active(projectId);
    const rows = this.db
      .prepare(`SELECT * FROM direct_conversations WHERE project_id IS ?
      ORDER BY updated_at DESC, id DESC LIMIT 50`)
      .all(projectId) as unknown as ConversationRow[];
    const conversations: DirectConversation[] = rows.map((row) => ({
      id: row.id,
      title: row.title,
      files: row.files,
      permission: this.permission(row),
      target: DispatchTargetSchema.parse(JSON.parse(row.target_json)),
    }));
    const turns = (
      this.db
        .prepare(`SELECT t.* FROM direct_turns t JOIN direct_conversations c
      ON t.conversation_id=c.id WHERE c.project_id IS ? ORDER BY t.rowid DESC LIMIT 200`)
        .all(projectId) as unknown as TurnRow[]
    )
      .reverse()
      .map(({ conversation_id, ...turn }) => ({
        ...turn,
        conversationId: conversation_id,
        tools: (
          this.db
            .prepare(
              'SELECT id,name,state,at FROM direct_activity WHERE turn_id=? ORDER BY id DESC LIMIT 30',
            )
            .all(turn.id) as NonNullable<DirectTurn['tools']>
        ).reverse(),
      }));
    return { conversations, turns };
  }

  storeSummary(projectId: string | null) {
    this.active(projectId);
    const total = this.db
      .prepare('SELECT count(*) AS count FROM direct_conversations WHERE project_id IS ?')
      .get(projectId);
    const active = this.db
      .prepare(`SELECT count(DISTINCT c.id) AS count FROM direct_conversations c
      JOIN direct_turns t ON t.conversation_id=c.id WHERE c.project_id IS ? AND t.status='running'`)
      .get(projectId);
    return { total: Number(total?.count ?? 0), active: Number(active?.count ?? 0) };
  }

  private permission(row: ConversationRow): DirectPermission {
    return (
      this.repos.settings.get<DirectPermission>(permissionKey(row.id)) ??
      (row.files === 'write' ? 'write' : 'read')
    );
  }

  setPermission(
    projectId: string | null,
    id: string,
    permission: Exclude<DirectPermission, 'write'>,
  ) {
    this.active(projectId);
    const row = this.db
      .prepare('SELECT 1 FROM direct_conversations WHERE id=? AND project_id IS ?')
      .get(id, projectId);
    if (!row) blocked('conversation_unavailable');
    for (const turn of this.db
      .prepare("SELECT id FROM direct_turns WHERE conversation_id=? AND status='running'")
      .all(id)) {
      this.workers.get(String(turn.id))?.abort();
    }
    this.repos.settings.set(permissionKey(id), permission);
    this.confirmations.clear();
  }

  private async folder(request: DirectSend) {
    const project = this.active(request.projectId);
    if (!project) return null;
    const root = await realpath(project.rootPath).catch(() => blocked('folder_unavailable'));
    if (!sameFilesystemPath(project.rootPath, root) || !(await lstat(root)).isDirectory()) {
      return blocked('folder_unavailable');
    }
    return root;
  }

  private async privateWorkspace(id?: string) {
    const expected = join(await realpath(this.dataDir), billingScope);
    await mkdir(expected, { recursive: true });
    if (!sameFilesystemPath(expected, await realpath(expected)))
      return blocked('folder_unavailable');
    if (!id) return expected;
    const workspace = join(expected, id);
    await mkdir(workspace, { recursive: true });
    if (!sameFilesystemPath(workspace, await realpath(workspace)))
      return blocked('folder_unavailable');
    return workspace;
  }

  private assertProvider(context: ProviderContext | null, target: DirectSend['target']) {
    if (!context?.identityEpoch || !context.cliVersion) return blocked('coverage_unverified');
    if (!this.operations.hasReadOnlyProfile(target)) return blocked('profile_unavailable');
    if (
      this.db
        .prepare(`SELECT 1 FROM operational_model_blocks
      WHERE provider=? AND cli_version=? AND target_json=?`)
        .get(target.provider, context.cliVersion, JSON.stringify(target))
    ) {
      return blocked('profile_unavailable');
    }
    return { ...context, identityEpoch: context.identityEpoch, cliVersion: context.cliVersion };
  }

  private attestedAt(context: ReturnType<DirectChatService['assertProvider']>) {
    const row = this.db
      .prepare(`SELECT attested_at FROM direct_billing_attestations
      WHERE provider=? AND identity_epoch=? AND cli_version=?`)
      .get(context.provider, context.identityEpoch, context.cliVersion);
    const at = typeof row?.attested_at === 'string' ? Date.parse(row.attested_at) : NaN;
    return at <= Date.now() && Date.now() - at < ATTESTATION_TTL_MS
      ? String(row?.attested_at)
      : null;
  }

  private checkBilling(
    context: ProviderContext,
    request: DirectSend,
    root: string,
    at: string | null,
  ) {
    const projectId = billingScope;
    const { target } = request;
    const attestations = at
      ? REQUIRED_ATTESTATIONS[target.provider].map(({ name }) => ({
          projectId,
          projectRoot: root,
          action: 'read_only_session' as const,
          name,
          value: true,
          attestedAt: at,
          source: 'native_user_confirmation' as const,
        }))
      : [];
    const decision = evaluateReadOnlyAdmission(
      { ...context, evidence: { ...context.evidence, attestations } },
      { id: projectId, rootPath: root, allowedProviders: [target.provider] },
      target,
      quotaFloor,
      Date.now(),
    );
    if (!decision.allowed) {
      const { reason } = decision;
      blocked(
        reason === 'attestation_required' || reason === 'tier_requires_confirmation'
          ? 'billing_blocked'
          : reason === 'capability_unverified'
            ? 'profile_unavailable'
            : reason,
      );
    }
  }

  async send(request: DirectSend, ticket?: string): Promise<DirectSendResult> {
    if (this.closed || this.preparing || this.workers.size)
      return { kind: 'blocked', reason: 'busy' };
    this.preparing = true;
    let transport: ProviderTransport | undefined;
    try {
      this.assertWritable?.();
      const folder = await this.folder(request);
      const { target } = request;
      const root = await this.privateWorkspace();
      const row = request.conversationId
        ? (this.db
            .prepare(`SELECT * FROM direct_conversations
        WHERE id=? AND project_id IS ?`)
            .get(request.conversationId, request.projectId) as ConversationRow | undefined)
        : undefined;
      if (
        request.conversationId &&
        (!row ||
          (row.project_root !== folder && !(row.files === 'none' && row.project_root === null)) ||
          !sameTarget(DispatchTargetSchema.parse(JSON.parse(row.target_json)), target))
      ) {
        return blocked('conversation_unavailable');
      }
      const previousPermission = row ? this.permission(row) : 'read';
      const permission =
        request.permission ??
        (request.files === 'write' ? 'write' : row ? previousPermission : 'read');
      const key = JSON.stringify(request);
      const approval = ticket ? this.confirmations.get(ticket) : undefined;
      if (ticket) this.confirmations.delete(ticket);
      if (
        ticket &&
        (!approval ||
          approval.key !== key ||
          approval.folder !== folder ||
          approval.expires <= Date.now())
      ) {
        return blocked('coverage_unverified');
      }
      const declared = approval?.zero ? Date.now() : undefined;
      const scope = {
        projectId: billingScope,
        projectRoot: root,
        target,
        antigravityCreditConfirmedAt: declared,
      };
      transport = await this.operations.openDirectTransport(target.provider, root);
      const current = this.assertProvider(
        await this.operations.observeDirectTransport(transport, scope),
        target,
      );
      if (
        (row &&
          (current.identityEpoch !== row.identity_epoch ||
            current.cliVersion !== row.cli_version)) ||
        (approval && approval.epoch !== current.identityEpoch)
      )
        return blocked('account_changed');
      const obligation = REQUIRED_ATTESTATIONS[target.provider].length > 0;
      const billing = obligation && !this.attestedAt(current);
      const creditPreview = antigravityCreditPreview(current);
      const zero = creditPreview !== null;
      const needsFolder =
        folder !== null && permission === 'write' && previousPermission !== 'write';
      if ((permission === 'write' || permission === 'ask') && folder === null)
        return blocked('folder_unavailable');
      this.checkBilling(
        creditPreview ?? current,
        request,
        root,
        this.attestedAt(current) ?? (billing ? new Date().toISOString() : null),
      );
      if ((billing && !approval?.billing) || zero || (needsFolder && !approval?.folder)) {
        for (const [id, previous] of this.confirmations)
          if (previous.expires <= Date.now()) this.confirmations.delete(id);
        if (this.confirmations.size >= 32) return blocked('busy');
        const next = randomUUID();
        this.confirmations.set(next, {
          key,
          epoch: current.identityEpoch,
          folder,
          billing,
          zero,
          expires: Date.now() + confirmationTTL,
        });
        return {
          kind: 'confirmation',
          ticket: next,
          provider: target.provider,
          billing,
          zeroCredits: zero,
          folder: needsFolder ? folder : null,
          files: needsFolder ? 'write' : request.files,
        };
      }
      const conversationId = row?.id ?? randomUUID();
      const turnId = randomUUID();
      const workspace = await this.privateWorkspace(conversationId);
      await this.folder(request);
      if (row && this.permission(row) !== previousPermission)
        return blocked('conversation_unavailable');
      this.db
        .prepare(`INSERT INTO direct_conversations
        (id,project_id,project_root,files,target_json,identity_epoch,cli_version,title,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        updated_at=excluded.updated_at, project_root=excluded.project_root, files=excluded.files`)
        .run(
          conversationId,
          request.projectId,
          folder,
          permission === 'write' ? 'write' : 'none',
          JSON.stringify(target),
          current.identityEpoch,
          current.cliVersion,
          redact(request.prompt).slice(0, 100),
          new Date().toISOString(),
        );
      this.repos.settings.set(permissionKey(conversationId), permission);
      if (billing && approval?.billing) {
        this.db
          .prepare(`INSERT OR REPLACE INTO direct_billing_attestations VALUES (?,?,?,?)`)
          .run(
            target.provider,
            current.identityEpoch,
            current.cliVersion,
            new Date().toISOString(),
          );
      }
      this.db
        .prepare(
          `INSERT INTO direct_turns (id,conversation_id,prompt,status) VALUES (?,?,?,'running')`,
        )
        .run(turnId, conversationId, redact(request.prompt));
      const controller = new AbortController();
      this.workers.set(turnId, controller);
      void this.run(
        request,
        conversationId,
        turnId,
        workspace,
        folder,
        permission,
        row?.native_session,
        current,
        scope,
        controller,
      );
      return { kind: 'started', conversationId, turnId };
    } catch (error) {
      return {
        kind: 'blocked',
        reason: error instanceof DirectBlocked ? error.reason : 'provider_unavailable',
      };
    } finally {
      await transport?.close().catch(() => undefined);
      this.preparing = false;
    }
  }

  private async run(
    request: DirectSend,
    conversationId: string,
    turnId: string,
    workspace: string,
    folder: string | null,
    permission: DirectPermission,
    nativeSession: string | null | undefined,
    expected: ReturnType<DirectChatService['assertProvider']>,
    scope: Parameters<OperationalService['observeDirectTransport']>[1],
    controller: AbortController,
  ) {
    const { target } = request;
    const { signal } = controller;
    let bridge: Awaited<ReturnType<typeof openMcpBridge>> | undefined;
    let transport: ProviderTransport | undefined;
    let status: DirectTurn['status'] = 'failed';
    let error: DirectBlock | null = 'turn_failed';
    let response = '';
    let lastWrite = 0;
    let violation: DirectBlock | null = null;
    let activityCount = 0;
    let admitted = false;
    const idle = setTimeout(() => controller.abort(), idleLimit);
    const active = async () => {
      signal.throwIfAborted();
      if ((await this.folder(request)) !== folder) blocked('folder_unavailable');
    };
    const recordTool = (name: string, state: 'started' | 'finished' | 'file') => {
      if (this.closed || ++activityCount > 2000) return;
      idle.refresh();
      this.db
        .prepare('INSERT INTO direct_activity(turn_id,name,state,at) VALUES (?,?,?,?)')
        .run(turnId, redact(name).slice(0, 512), state, new Date().toISOString());
      this.db
        .prepare('UPDATE direct_turns SET activity=? WHERE id=?')
        .run(state === 'started' ? redact(name).slice(0, 80) : null, turnId);
    };
    const onEvent = (event: TurnEvent) => {
      if (this.closed) return;
      idle.refresh();
      if (event.type === 'message') {
        response = (response + event.text).slice(0, 1_000_000);
        if (Date.now() - lastWrite < 100) return;
        lastWrite = Date.now();
        this.db
          .prepare('UPDATE direct_turns SET response=? WHERE id=?')
          .run(redact(response), turnId);
      } else if (event.type === 'tool_started' || event.type === 'tool_finished') {
        recordTool(event.tool ?? 'tool', event.type === 'tool_started' ? 'started' : 'finished');
      }
    };
    try {
      await active();
      transport = await this.operations.openDirectTransport(target.provider, workspace);
      const runningTransport = transport;
      if (folder && permission !== 'off')
        bridge = await openMcpBridge(
          projectFileTools(
            folder,
            permission === 'write' || permission === 'ask',
            signal,
            async () => {
              if (!admitted) blocked('coverage_unverified');
              await active();
            },
            undefined,
            permission === 'ask' && request.projectId
              ? (path, detail) =>
                  this.operations.approvals.ask({
                    projectId: request.projectId as string,
                    runId: turnId,
                    worktree: folder,
                    operation: 'project_patch',
                    paths: [path],
                    detail,
                    signal,
                    check: () =>
                      admitted &&
                      !this.closed &&
                      !signal.aborted &&
                      this.repos.settings.get(ACTIVE_PROJECT_SETTING_KEY) === request.projectId &&
                      this.repos.settings.get(permissionKey(conversationId)) === permission,
                    notify: () => undefined,
                  })
              : undefined,
          ),
          signal,
          (name, state, result) => {
            recordTool(name, state);
            if (
              name === 'save_project_text' &&
              typeof result === 'object' &&
              result !== null &&
              'saved' in result &&
              typeof result.saved === 'string'
            )
              recordTool(result.saved, 'file');
          },
        );
      const result = await transport.run({
        target,
        worktree: workspace,
        access: 'read_only',
        directChat: true,
        signal,
        prompt: bridge
          ? `The selected project is available through the Harness Studio MCP tools. Use list_project_files and read_project_text for the live local files, including untracked and uncommitted files. ${permission === 'ask' || permission === 'write' ? 'Use save_project_text for edits and new files. ' : ''}The native working directory is scratch space.\n\n${request.prompt}`
          : request.prompt,
        ...(nativeSession ? { resumeSession: nativeSession } : {}),
        bridgeUrl: bridge?.url,
        waitForBridge: bridge?.waitForTools,
        beforeSend: async (profile?: PreparedProfile) => {
          const current = this.assertProvider(
            await this.operations.observeDirectTransport(runningTransport, scope, profile),
            target,
          );
          if (
            current.identityEpoch !== expected.identityEpoch ||
            current.cliVersion !== expected.cliVersion
          )
            blocked('account_changed');
          this.checkBilling(current, request, scope.projectRoot, this.attestedAt(current));
          await active();
          signal.throwIfAborted();
          admitted = true;
        },
        onSession: (ref) => {
          if (!this.closed)
            this.db
              .prepare('UPDATE direct_conversations SET native_session=? WHERE id=?')
              .run(ref, conversationId);
        },
        onEvent,
        onPolicyViolation: (kind) => {
          violation = kind === 'billing' ? 'billing_blocked' : 'profile_unavailable';
          controller.abort();
        },
      });
      status = violation ? 'failed' : result.status;
      error =
        violation ??
        (status === 'waiting_quota'
          ? 'quota_exhausted'
          : status === 'failed'
            ? 'turn_failed'
            : null);
      if (!violation) response = result.text ?? response;
      if (
        status === 'done' &&
        (!result.effectiveTarget || !sameTarget(result.effectiveTarget, target))
      ) {
        status = 'failed';
        error = 'profile_unavailable';
      }
      if (error === 'profile_unavailable') {
        this.db
          .prepare(`INSERT OR IGNORE INTO operational_model_blocks VALUES (?,?,?,?,?)`)
          .run(
            target.provider,
            expected.cliVersion,
            JSON.stringify(target),
            'direct_profile_mismatch',
            new Date().toISOString(),
          );
      }
    } catch (failure) {
      status = signal.aborted && !violation ? 'interrupted' : 'failed';
      error =
        violation ??
        (failure instanceof DirectBlocked
          ? failure.reason
          : status === 'failed'
            ? 'turn_failed'
            : null);
    } finally {
      clearTimeout(idle);
      bridge?.close();
      await transport?.close().catch(() => undefined);
      this.workers.delete(turnId);
      if (!this.closed)
        this.db
          .prepare('UPDATE direct_turns SET status=?,error=?,response=?,activity=NULL WHERE id=?')
          .run(status, error, redact(response), turnId);
    }
  }

  stop(projectId: string | null, turnId: string) {
    this.active(projectId);
    if (
      this.db
        .prepare(`SELECT 1 FROM direct_turns t JOIN direct_conversations c ON c.id=t.conversation_id
      WHERE t.id=? AND c.project_id IS ?`)
        .get(turnId, projectId)
    )
      this.workers.get(turnId)?.abort();
  }

  stopAll() {
    for (const worker of this.workers.values()) worker.abort();
  }
  close() {
    this.closed = true;
    this.confirmations.clear();
    this.stopAll();
  }
}
