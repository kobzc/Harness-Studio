import {
  DIRECT_RESERVES,
  type DirectPermission,
  type DirectSend,
  PROVIDER_IDS,
  type ProviderId,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { Send } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { StudioDialog } from '../../components/StudioDialog';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import type { DispatcherMode } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { ApprovalCards } from '../runs/OperationalRuns';
import { ProviderLogin } from '../runs/ProviderLogin';
import { openRunInDock } from '../runs/queries';
import { runButton } from '../runs/RunDetails';
import {
  activityLabel,
  useDirectHistory,
  useDirectSelection,
  useDirectThread,
} from './DirectActivity';
import { ModeSwitch } from './ModeSwitch';

const selectClass =
  'min-w-0 rounded-md border border-line-strong bg-panel px-2 py-1 text-xs text-fg disabled:opacity-60';

export function DirectConversation({
  projectId,
  draft,
  onDraft,
  onModeChange,
}: {
  projectId: string | null;
  draft: string;
  onDraft: (text: string) => void;
  onModeChange: (mode: DispatcherMode) => void;
}) {
  const { t } = useT();
  const client = useQueryClient();
  const selected = useDirectSelection((s) =>
    s.current?.projectId === projectId ? s.current : null,
  );
  const provider = selected?.provider ?? 'codex';
  const conversationId = selected?.id ?? '';
  const choose = (id: string, provider: ProviderId) =>
    useDirectSelection.setState({ current: { projectId, id, provider } });
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [permission, setPermission] = useState<DirectPermission | undefined>();
  const openTerminal = useUiStore((state) => state.setTerminalOpen);
  const [browser, setBrowser] = useState<DirectSend['browser']>();
  const [preview, setPreview] = useState(false);
  const [url, setUrl] = useState('http://127.0.0.1:3000/');
  const openPage = useMutation({
    mutationFn: () => invoke('preview_open', { url }),
    onSuccess: () => setPreview(false),
  });
  const [confirmCommands, setConfirmCommands] = useState(false);
  const scroll = useRef<HTMLElement>(null);
  const follow = useRef(true);
  const visited = useRef(new Set<ProviderId>());
  const scope = { projectId };
  const providers = useQuery({
    queryKey: ['direct', 'providers'],
    queryFn: () => coreCall('direct.providers', {}),
  });
  const historyKey = ['direct', 'history', projectId];
  const reserve = useMutation({
    mutationFn: (value: number) => coreCall('settings.set', { key: 'direct_quota_floor', value }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['direct', 'providers'] }),
  });
  const history = useDirectHistory(projectId);
  const messages = useDirectThread(projectId, conversationId);
  const discovery = useMutation({
    mutationFn: (id: ProviderId) => coreCall('providers.discover', { provider: id }),
    onSettled: async () => {
      await Promise.all(
        [
          ['direct', 'providers'],
          ['provider-connections'],
          ['catalog-status'],
          ['dispatch'],
          ['quota'],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
  const connection = Array.isArray(providers.data)
    ? providers.data.find((item) => item.connection.provider === provider)
    : undefined;
  const discovered = discovery.mutate;
  useEffect(() => {
    if (connection?.connection.state === 'unchecked' && !visited.current.has(provider)) {
      visited.current.add(provider);
      discovered(provider);
    }
  }, [provider, connection?.connection.state, discovered]);

  const conversations = history.data?.conversations ?? [];
  const turns =
    messages.data?.pages
      .slice()
      .reverse()
      .flatMap((page) => page.turns) ?? [];
  const chat = (messages.data?.pages[0]?.conversations ?? conversations).find(
    ({ id }) => id === conversationId,
  );
  const thread = turns.filter((turn) => turn.conversationId === conversationId);
  const running = thread.find(({ status }) => status === 'running');
  const last = thread.at(-1);
  const previousId = useRef(conversationId);
  useEffect(() => {
    if (previousId.current !== conversationId) {
      previousId.current = conversationId;
      follow.current = true;
      setPermission(undefined);
      setConfirmCommands(false);
      setBrowser(undefined);
    }
    const box = scroll.current;
    if (box && follow.current && last) box.scrollTop = box.scrollHeight;
  }, [conversationId, last]);
  const selectedPermission =
    permission ?? chat?.permission ?? (chat?.files === 'write' ? 'write' : 'read');
  const models = [...new Set((connection?.targets ?? []).map((target) => target.model))];
  const activeModel = chat?.target.model ?? (model || models[0] || '');
  const choices = connection?.targets.filter(({ model }) => model === activeModel) ?? [];
  const desiredEffort = chat?.target.effort ?? effort;
  const target = desiredEffort
    ? choices.find((target) => target.effort === desiredEffort)
    : choices[0];
  const send = useMutation({
    mutationFn: (request: DirectSend) => coreCall('direct.send', request),
    onSuccess: async (reply, request) => {
      if (reply.kind === 'started') {
        choose(reply.conversationId, request.target.provider);
        follow.current = true;
        setConfirmCommands(false);
        setBrowser(undefined);
        setPermission(undefined);
        onDraft('');
        openRunInDock({
          projectId,
          id: `direct_${reply.conversationId}`,
          provider: request.target.provider,
        });
        await client.invalidateQueries({ queryKey: historyKey });
      }
      void client.invalidateQueries({ queryKey: ['direct', 'providers'] });
    },
  });
  const changePermission = useMutation({
    mutationFn: ({ id, value }: { id: string; value: Exclude<DirectPermission, 'write'> }) =>
      coreCall('direct.permissions', { projectId, conversationId: id, permission: value }),
    onError: () => setPermission(undefined),
    onSettled: () => client.invalidateQueries({ queryKey: historyKey }),
  });
  const stop = useMutation({
    mutationFn: (turnId: string) => coreCall('direct.stop', { ...scope, turnId }),
    onSuccess: () => client.invalidateQueries({ queryKey: historyKey }),
  });
  const busy = send.isPending || changePermission.isPending || Boolean(running);
  const canSend =
    !busy &&
    !reserve.isPending &&
    !discovery.isPending &&
    !!target &&
    draft.trim().length > 0 &&
    (!conversationId || (!!chat && !!messages.data && !messages.isError));
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend || !target) return;
    send.mutate({
      ...scope,
      target,
      files: selectedPermission === 'write' ? 'write' : 'none',
      ...(browser && projectId && selectedPermission !== 'off' ? { browser } : {}),
      ...(confirmCommands && projectId && selectedPermission !== 'off'
        ? { confirmCommands: true as const }
        : {}),
      ...(permission === undefined ? {} : { permission }),
      prompt: draft,
      ...(chat ? { conversationId: chat.id } : {}),
    });
  };
  const selectConversation = (id: string) => {
    send.reset();
    setPermission(undefined);
    const selected = conversations.find((item) => item.id === id);
    setModel('');
    setEffort('');
    setConfirmCommands(false);
    setBrowser(undefined);
    choose(id, selected?.target.provider ?? provider);
  };
  const state = connection?.connection.state ?? 'unchecked';
  const needsLogin = state === 'sign_in_required' || connection?.connection.auth === 'api_key';
  const issue = send.data?.kind === 'blocked' ? send.data.reason : null;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" data-dispatcher-mode="direct">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <ModeSwitch value="direct" onChange={onModeChange} />
        {conversations.length > 0 && (
          <select
            aria-label={t('ops.conversation')}
            disabled={send.isPending}
            value={conversationId}
            className={selectClass}
            onChange={(event) => selectConversation(event.target.value)}
          >
            <option value="">{t('ops.newConversation')}</option>
            {conversations.map((item) => (
              <option key={item.id} value={item.id}>
                {formatProviderName(item.target.provider)} · {item.title}
              </option>
            ))}
          </select>
        )}
      </div>
      <section
        className="min-h-10 flex-1 space-y-4 overflow-y-auto px-1 leading-relaxed"
        ref={scroll}
        onScroll={(event) => {
          const box = event.currentTarget;
          follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
        }}
        aria-label={t('direct.history')}
      >
        {conversationId && messages.isPending && (
          <p role="status" className="text-xs text-muted">
            {t('direct.loading')}
          </p>
        )}
        {messages.hasNextPage && (
          <button
            type="button"
            className={runButton}
            disabled={messages.isFetching}
            onClick={() => {
              follow.current = false;
              void messages.fetchNextPage();
            }}
          >
            {t('direct.older')}
          </button>
        )}
        {!thread.length && !conversationId && (
          <p className="px-2 pt-2 text-sm text-muted">{t('direct.help')}</p>
        )}
        {thread.map((turn) => (
          <article key={turn.id} className="space-y-2 text-sm" aria-label={t('direct.turn')}>
            <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-lg bg-accent-soft px-3 py-2 text-fg">
              {turn.prompt}
            </p>
            {turn.response && (
              <p className="whitespace-pre-wrap break-words px-2 text-fg">{turn.response}</p>
            )}
            {turn.status !== 'done' && (
              <p className="px-2 text-xs text-muted" role="status">
                {turn.error
                  ? t(`direct.reason.${turn.error}`)
                  : turn.activity
                    ? activityLabel(turn.activity, t)
                    : t(`ops.status.${turn.status}`)}
              </p>
            )}
          </article>
        ))}
      </section>
      <form
        onSubmit={submit}
        className="max-h-[78%] shrink-0 space-y-2 overflow-y-auto rounded-xl border border-line bg-panel/80 p-2 focus-within:border-line-strong"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <label className="flex max-w-full items-center gap-1.5">
            {t('dispatcher.target.harness')}
            <select
              value={provider}
              disabled={send.isPending}
              className={selectClass}
              onChange={(event) => {
                selectConversation('');
                choose('', event.target.value as ProviderId);
                setModel('');
                setEffort('');
              }}
            >
              {PROVIDER_IDS.map((id) => (
                <option key={id} value={id}>
                  {formatProviderName(id)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex max-w-full items-center gap-1.5">
            {t('dispatcher.target.model')}
            <select
              value={activeModel}
              disabled={chat !== undefined || models.length === 0}
              className={selectClass}
              onChange={(event) => {
                setModel(event.target.value);
                setEffort('');
              }}
            >
              {models.length === 0 && !activeModel && (
                <option value="">{t('ops.unavailable')}</option>
              )}
              {[...new Set([...(activeModel ? [activeModel] : []), ...models])].map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
          <label className="flex max-w-full items-center gap-1.5">
            {t('dispatcher.target.effort')}
            <select
              value={target?.effort ?? desiredEffort}
              disabled={chat !== undefined || choices.length === 0}
              className={selectClass}
              onChange={(event) => setEffort(event.target.value)}
            >
              {!target && (
                <option value={desiredEffort}>{desiredEffort || t('ops.unavailable')}</option>
              )}
              {choices.map(({ effort }) => (
                <option key={effort} value={effort ?? ''}>
                  {effort}
                </option>
              ))}
            </select>
          </label>
          {projectId !== null && (
            <label className="flex max-w-full items-center gap-1.5" title={t('direct.folderHint')}>
              {t('direct.files')}
              <select
                value={selectedPermission === 'read' ? 'none' : selectedPermission}
                disabled={send.isPending || changePermission.isPending}
                className={selectClass}
                onChange={(event) => {
                  const value =
                    event.target.value === 'none'
                      ? 'read'
                      : (event.target.value as DirectPermission);
                  setPermission(value);
                  if (value === 'off') {
                    setConfirmCommands(false);
                    setBrowser(undefined);
                  }
                  if (chat && value !== 'write') changePermission.mutate({ id: chat.id, value });
                }}
              >
                {(['none', 'ask', 'write', 'off'] as const).map((access) => (
                  <option key={access} value={access} disabled={!!running && access === 'write'}>
                    {access === 'none' ? t('direct.files.read') : t(`direct.files.${access}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {projectId && (
            <button type="button" className={runButton} onClick={() => setPreview(true)}>
              {t('browser.name')}
              {browser ? ` · ${t('studio.enabled')}` : ''}
            </button>
          )}
          {preview && (
            <StudioDialog title={t('browser.name')} onClose={() => setPreview(false)}>
              <div className="grid gap-3 text-xs">
                <input
                  aria-label={t('browser.name')}
                  className="rounded border border-line bg-ground p-2"
                  value={url}
                  onChange={(e) => setUrl(e.currentTarget.value)}
                />
                <button
                  type="button"
                  className={runButton}
                  disabled={openPage.isPending}
                  onClick={() => openPage.mutate()}
                >
                  {t('browser.open')}
                </button>
                {openPage.error && (
                  <p role="alert" className="text-crit">
                    {t('browser.error')}
                  </p>
                )}
                <label className="grid gap-2">
                  {t('browser.control')}
                  <select
                    disabled={busy || selectedPermission === 'off'}
                    className="rounded border border-line bg-ground p-2"
                    value={browser ?? ''}
                    onChange={(e) =>
                      setBrowser((e.currentTarget.value || undefined) as DirectSend['browser'])
                    }
                  >
                    <option value="">{t('studio.inactive')}</option>
                    <option value="read">{t('browser.read')}</option>
                    <option value="interact">{t('browser.interact')}</option>
                  </select>
                </label>
              </div>
            </StudioDialog>
          )}
          {projectId && (
            <button type="button" className={runButton} onClick={() => openTerminal(true)}>
              {t('terminal.title')}
            </button>
          )}
        </div>
        {!running && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-xs text-muted">
            <label className="flex items-center gap-1.5" title={t('direct.reserveHint')}>
              {t('direct.reserve')}
              <select
                className={selectClass}
                disabled={busy || reserve.isPending || !connection}
                value={connection?.quotaFloor ?? 0}
                onChange={(event) => reserve.mutate(Number(event.target.value))}
              >
                {DIRECT_RESERVES.map((value) => (
                  <option key={value} value={value}>
                    {value ? `${value}%` : t('direct.noReserve')}
                  </option>
                ))}
              </select>
            </label>
            {reserve.isError && <span role="alert">{t('direct.reserveError')}</span>}
            {projectId && selectedPermission !== 'off' && (
              <label className="flex items-center gap-2 px-1 text-xs text-muted">
                <input
                  type="checkbox"
                  className="accent-accent"
                  disabled={busy}
                  checked={confirmCommands}
                  onChange={(event) => setConfirmCommands(event.target.checked)}
                />
                {t('direct.commands')}
              </label>
            )}
          </div>
        )}
        {projectId && running && <ApprovalCards projectId={projectId} runId={running.id} active />}
        {((!target && !discovery.isPending) ||
          needsLogin ||
          providers.isError ||
          (issue && issue !== 'cancelled')) && (
          <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted">
            {needsLogin ? (
              <ProviderLogin provider={provider} ready={!busy} />
            ) : (
              <span>
                {providers.isError || discovery.isError
                  ? t('direct.reason.provider_unavailable')
                  : target
                    ? null
                    : state === 'not_installed'
                      ? t('intel.installCli')
                      : state === 'connected' || state === 'unsupported'
                        ? t('direct.reason.profile_unavailable')
                        : t(`ops.connection.${state}`)}
              </span>
            )}
            <button
              type="button"
              className={runButton}
              disabled={discovery.isPending || busy}
              onClick={() => discovery.mutate(provider)}
            >
              {t('direct.refresh')}
            </button>
          </div>
        )}
        {discovery.isPending && (
          <p role="status" className="px-1 text-xs text-muted">
            {t('direct.discovering')}
          </p>
        )}
        {issue && (
          <p role="alert" className="px-1 text-xs text-crit">
            {t(`direct.reason.${issue}`)}
          </p>
        )}
        {(send.error ||
          stop.error ||
          changePermission.error ||
          history.isError ||
          messages.isError) && (
          <p role="alert" className="px-1 text-xs text-crit">
            {history.isError || messages.isError
              ? t('direct.historyError')
              : coreErrorInfo(send.error ?? stop.error ?? changePermission.error).message}
          </p>
        )}
        <textarea
          readOnly={send.isPending}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={2}
          maxLength={10_000}
          aria-label={t('dispatcher.composer.label')}
          placeholder={t('direct.placeholder')}
          className="block max-h-52 min-h-14 w-full resize-y rounded-md bg-transparent px-2 py-1.5 text-sm text-fg placeholder:text-subtle focus-visible:outline focus-visible:outline-accent"
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {connection?.connection.plan && (
            <span className="mr-auto px-1 text-xs text-muted">
              {formatProviderName(provider)} · {connection.connection.plan}
            </span>
          )}
          {conversationId && !busy && (
            <button type="button" className={runButton} onClick={() => selectConversation('')}>
              {t('direct.new')}
            </button>
          )}
          {running ? (
            <button
              type="button"
              className={runButton}
              disabled={stop.isPending}
              onClick={() => stop.mutate(running.id)}
            >
              {t('ops.stop')}
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-fg disabled:opacity-50"
            >
              <Send size={14} aria-hidden="true" />
              {t(send.isPending ? 'chat.submitting' : 'direct.send')}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
