import '@xterm/xterm/css/xterm.css';
import { PROVIDER_IDS, type ProviderId } from '@hs/protocol';
import { useQuery } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { formatProviderName } from '../indicators/formatQuota';
import { coreCall, isTauriRuntime } from '../lib/core';
import { useActiveProject } from '../lib/projects';
import { runButton } from '../views/runs/RunDetails';

type TerminalOutput = { bytes: number[]; truncated: boolean; ended: boolean };
type Action =
  | { type: 'read' | 'close' }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'write'; bytes: number[] };

function control(token: string, action: Action) {
  return invoke<TerminalOutput | null>('terminal_control', { token, action });
}

export default function TerminalPanel({ projectId }: { projectId: string }) {
  const { t } = useT();
  const project = useActiveProject();
  const host = useRef<HTMLElement>(null);
  const [showAgents, toggleAgents] = useState(false);
  const [opening, setOpening] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<ProviderId | ''>('');
  const [statusline, setStatusline] = useState(false);
  const labels = useRef(t);
  labels.current = t;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const connect = async () => {
    setOpening(true);
    setError(null);
    try {
      const id = await invoke<string>('terminal_open', {
        projectId,
        cols: 80,
        rows: 24,
        ...(provider ? { provider, statusline: provider === 'claude' && statusline } : {}),
      });
      if (mounted.current) setToken(id);
      else await control(id, { type: 'close' });
    } catch (cause) {
      if (mounted.current && cause !== 'TERMINAL_CANCELLED') setError(String(cause));
    } finally {
      if (mounted.current) setOpening(false);
    }
  };

  useEffect(() => {
    if (!token || !host.current) return;
    const terminalId = token;
    const element = host.current;
    const colors = getComputedStyle(element);
    const terminal = new Terminal({
      fontFamily: 'JetBrains Mono Variable, monospace',
      fontSize: 13,
      scrollback: 2000,
      cursorBlink: false,
      theme: {
        background: colors.backgroundColor,
        foreground: colors.color,
        cursor: colors.color,
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    terminal.focus();
    const send = (action: Action) => {
      void control(terminalId, action).catch((cause) => {
        if (!disposed) setError(String(cause));
      });
    };
    let disposed = false;
    let next: ReturnType<typeof setTimeout>;
    let writes = Promise.resolve();
    const encoder = new TextEncoder();
    const input = terminal.onData((data) => {
      const bytes = Array.from(encoder.encode(data));
      writes = writes
        .then(async () => {
          if (!disposed) await control(terminalId, { type: 'write', bytes });
        })
        .catch((cause) => {
          if (!disposed) setError(String(cause));
        });
    });
    const size = terminal.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
    const resize = new ResizeObserver(() => fit.fit());
    resize.observe(element);
    fit.fit();
    const poll = async () => {
      try {
        const output = await control(terminalId, { type: 'read' });
        if (disposed || !output) return;
        if (output.truncated) terminal.writeln(labels.current('terminal.truncated'));
        if (output.bytes.length) terminal.write(Uint8Array.from(output.bytes));
        if (output.ended) {
          terminal.writeln(labels.current('terminal.ended'));
          terminal.options.disableStdin = true;
          return;
        }
        next = setTimeout(poll, 75);
      } catch (cause) {
        if (!disposed) setError(String(cause));
      }
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(next);
      resize.disconnect();
      size.dispose();
      input.dispose();
      terminal.dispose();
      void control(terminalId, { type: 'close' }).catch(() => undefined);
    };
  }, [token]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <details
        className="max-h-[70%] overflow-auto border-b border-line px-3 py-2 text-xs"
        onToggle={(event) => toggleAgents(event.currentTarget.open)}
      >
        <summary className="cursor-pointer font-semibold">{t('terminal.agents')}</summary>
        {showAgents && <AgentCommands projectId={projectId} />}
      </details>
      {token ? (
        <section
          ref={host}
          aria-label={t('terminal.title')}
          className="min-h-0 flex-1 bg-surface px-2 py-1 text-fg"
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2">
          <select
            aria-label={t('terminal.kind')}
            value={provider}
            className="rounded border border-line bg-ground px-2 py-1 text-xs"
            disabled={opening}
            onChange={(event) => setProvider(event.target.value as typeof provider)}
          >
            <option value="">{t('terminal.manualShell')}</option>
            {PROVIDER_IDS.filter((item) => project?.allowedProviders.includes(item)).map((item) => (
              <option key={item} value={item}>
                {formatProviderName(item)}
              </option>
            ))}
          </select>
          {provider === 'claude' && (
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={statusline}
                disabled={opening}
                onChange={(event) => setStatusline(event.target.checked)}
              />
              {t('terminal.statusLine')}
            </label>
          )}
          <button
            type="button"
            className={runButton}
            disabled={opening || !isTauriRuntime()}
            onClick={() => void connect()}
          >
            {t('terminal.start')}
          </button>
          <span className="text-xs text-muted">{t('terminal.manual')}</span>
        </div>
      )}
      {error && (
        <p role="alert" className="px-3 pb-2 text-xs text-crit">
          {error}
        </p>
      )}
    </div>
  );
}

function AgentCommands({ projectId }: { projectId: string }) {
  const { t } = useT();
  const logs = useQuery({
    queryKey: ['agent-terminal', projectId],
    queryFn: () => coreCall('direct.terminal', { projectId }),
    refetchInterval: 2000,
    gcTime: 0,
    retry: false,
  });
  if (logs.error)
    return (
      <p role="alert" className="text-crit">
        {logs.error.message}
      </p>
    );
  if (!logs.data) return <progress />;
  return (
    <div className="space-y-2 py-2">
      <p className="text-muted">{t('terminal.agentsHint')}</p>
      {logs.data.map((row) => (
        <article key={row.id} className="rounded-lg border border-line bg-ground p-2">
          <strong className="break-words font-code">
            {row.provider} · $ {row.command}
          </strong>
          <span className="ml-2 text-muted">
            {row.exit === undefined ? '…' : `exit ${row.exit ?? '—'}`}
          </span>
          {row.truncated && <p>{t('terminal.truncated')}</p>}
          <pre className="whitespace-pre-wrap break-all">{row.output}</pre>
        </article>
      ))}
    </div>
  );
}
