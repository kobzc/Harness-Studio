import {
  type DirectPermission,
  type DirectSend,
  PROVIDER_IDS,
  type ProviderId,
} from '@hs/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { coreCall, coreErrorInfo } from '../../lib/core';
import type { DispatcherMode } from '../../store/layout';
import { useUiStore } from '../../store/ui';
import { ApprovalCards } from '../runs/OperationalRuns';
import { ProviderLogin } from '../runs/ProviderLogin';
import { openRunInDock } from '../runs/queries';
import { runButton } from '../runs/RunDetails';
import { useDirectHistory } from './DirectActivity';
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
  const [provider, setProvider] = useState<ProviderId>('codex');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [permission, setPermission] = useState<DirectPermission | undefined>();
  const openTerminal = useUiStore((state) => state.setTerminalOpen);
  const [conversationId, setConversationId] = useState('');
  const visited = useRef(new Set<ProviderId>());
  const scope = { projectId };
  const providers = useQuery({
    queryKey: ['direct', 'providers'],
    queryFn: () => coreCall('direct.providers', {}),
  });
  const historyKey = ['direct', 'history', projectId];
  const history = useDirectHistory(projectId);
  const discovery = useMutation({
    mutationFn: (id: ProviderId) => coreCall('providers.discover', { provider: id }),
    onSettled: () => client.invalidateQueries({ queryKey: ['direct', 'providers'] }),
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
  const turns = history.data?.turns ?? [];
  const chat = conversations.find(({ id }) => id === conversationId);
  const thread = turns.filter((turn) => turn.conversationId === conversationId);
  const running = thread.find(({ status }) => status === 'running');
  const selectedPermission =
    permission ?? chat?.permission ?? (chat?.files === 'write' ? 'write' : 'read');
  const models = [...new Set((connection?.targets ?? []).map((target) => target.model))];
  const activeModel = chat?.target.model ?? (models.includes(model) ? model : (models[0] ?? ''));
  const choices = connection?.targets.filter(({ model }) => model === activeModel) ?? [];
  const target = chat?.target ?? choices.find((target) => target.effort === effort) ?? choices[0];
  const send = useMutation({
    mutationFn: (request: DirectSend) => coreCall('direct.send', request),
    onSuccess: async (reply, request) => {
      if (reply.kind === 'started') {
        setConversationId(reply.conversationId);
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
    onSettled: () => client.invalidateQueries({ queryKey: historyKey }),
  });
  const stop = useMutation({
    mutationFn: (turnId: string) => coreCall('direct.stop', { ...scope, turnId }),
    onSuccess: () => client.invalidateQueries({ queryKey: historyKey }),
  });
  const busy = send.isPending || Boolean(running);
  const canSend = !busy && !!target && draft.trim().length > 0;
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend || !target) return;
    send.mutate({
      ...scope,
      target,
      files: selectedPermission === 'write' ? 'write' : 'none',
      ...(permission === undefined ? {} : { permission }),
      prompt: draft,
      ...(chat ? { conversationId: chat.id } : {}),
    });
  };
  const selectConversation = (id: string) => {
    send.reset();
    setPermission(undefined);
    const selected = conversations.find((item) => item.id === id);
    if (selected) setProvider(selected.target.provider);
    setConversationId(id);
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
            value={conversationId}
            className={selectClass}
            onChange={(event) => selectConversation(event.target.value)}
          >
            <option value="">{t('ops.newConversation')}</option>
            {conversations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        )}
      </div>
      <section
        className="min-h-8 flex-1 space-y-3 overflow-y-auto"
        aria-label={t('direct.history')}
      >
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
                  : (turn.activity ?? t(`ops.status.${turn.status}`))}
              </p>
            )}
          </article>
        ))}
      </section>
      <form onSubmit={submit} className="space-y-2 rounded-xl border border-line bg-panel/80 p-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <label className="flex items-center gap-1.5">
            {t('dispatcher.target.harness')}
            <select
              value={provider}
              disabled={send.isPending}
              className={selectClass}
              onChange={(event) => {
                selectConversation('');
                setProvider(event.target.value as ProviderId);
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
          <label className="flex items-center gap-1.5">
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
          <label className="flex items-center gap-1.5">
            {t('dispatcher.target.effort')}
            <select
              value={target?.effort ?? ''}
              disabled={chat !== undefined || choices.length === 0}
              className={selectClass}
              onChange={(event) => setEffort(event.target.value)}
            >
              {choices.length === 0 && (
                <option value={target?.effort ?? ''}>
                  {target?.effort ?? t('ops.unavailable')}
                </option>
              )}
              {choices.map(({ effort }) => (
                <option key={effort} value={effort ?? ''}>
                  {effort}
                </option>
              ))}
            </select>
          </label>
          {projectId !== null && (
            <label className="flex items-center gap-1.5" title={t('direct.files.context')}>
              {t('direct.files')}
              <select
                value={selectedPermission === 'read' ? 'none' : selectedPermission}
                disabled={send.isPending}
                className={selectClass}
                onChange={(event) => {
                  const value =
                    event.target.value === 'none'
                      ? 'read'
                      : (event.target.value as DirectPermission);
                  setPermission(value);
                  if (chat && value !== 'write') changePermission.mutate({ id: chat.id, value });
                }}
              >
                {(['none', 'ask', 'write', 'off'] as const).map((access) => (
                  <option key={access} value={access}>
                    {t(`direct.files.${access}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {projectId && (
            <button type="button" className={runButton} onClick={() => openTerminal(true)}>
              {t('terminal.title')}
            </button>
          )}
        </div>
        {projectId && running && <ApprovalCards projectId={projectId} runId={running.id} active />}
        {((!target && state !== 'unchecked') ||
          needsLogin ||
          providers.isError ||
          (issue && issue !== 'cancelled')) && (
          <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted">
            {needsLogin ? (
              <ProviderLogin provider={provider} ready={!busy} />
            ) : (
              <span>
                {target || providers.isError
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
        {(send.error || stop.error || changePermission.error || history.isError) && (
          <p role="alert" className="px-1 text-xs text-crit">
            {history.isError
              ? t('direct.historyError')
              : coreErrorInfo(send.error ?? stop.error ?? changePermission.error).message}
          </p>
        )}
        <textarea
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
        <div className="flex justify-end">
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
