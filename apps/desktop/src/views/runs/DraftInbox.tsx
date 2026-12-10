import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useId, useState } from 'react';
import { useT } from '../../i18n';
import { coreCall, coreErrorInfo, isTauriRuntime } from '../../lib/core';
import { useUiStore } from '../../store/ui';
import { runButton } from './RunDetails';

export function DraftInbox({
  projectId,
  onUse,
}: {
  projectId: string;
  onUse: (body: string) => void;
}) {
  const { t } = useT();
  const client = useQueryClient();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const key = ['drafts', projectId];
  const inbox = useQuery({
    queryKey: key,
    enabled: open,
    queryFn: () => coreCall('drafts.inbox', { projectId }),
  });
  const save = useMutation({
    mutationFn: (text: string) => coreCall('drafts.import', { projectId, text }),
    onSuccess: () => {
      setBody('');
      void client.invalidateQueries({ queryKey: key });
    },
  });
  const adopt = useMutation({
    mutationFn: (id: string) => coreCall('drafts.use', { projectId, id }),
    onSuccess: ({ body }) => {
      onUse(body);
      void client.invalidateQueries({ queryKey: key });
    },
  });
  useEffect(() => {
    const subscription = isTauriRuntime()
      ? listen<string>('draft://captured', (event) => {
          if (event.payload !== projectId) return;
          setOpen(true);
          void client.invalidateQueries({ queryKey: ['drafts', projectId] });
        })
      : null;
    const capture = (event: KeyboardEvent) => {
      if (
        !event.ctrlKey ||
        !event.altKey ||
        event.shiftKey ||
        event.repeat ||
        event.key.toLowerCase() !== 'h' ||
        useUiStore.getState().globalCapture
      )
        return;
      event.preventDefault();
      setOpen(true);
      // Read only after the user's shortcut, then show the text before storing it.
      void navigator.clipboard
        ?.readText()
        .then((text) => setBody(text.slice(0, 204801)))
        .catch(() => undefined);
    };
    window.addEventListener('keydown', capture);
    return () => {
      window.removeEventListener('keydown', capture);
      void subscription?.then((remove) => remove()).catch(() => undefined);
    };
  }, [client, projectId]);
  const error = inbox.error ?? save.error ?? adopt.error;
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded-lg border border-line px-3 py-2 text-xs"
    >
      <summary className="cursor-pointer font-medium">{t('next.inbox')}</summary>
      {open && (
        <div className="mt-2 space-y-2">
          <label htmlFor={id} className="block">
            {t('next.inboxPaste')}
          </label>
          <textarea
            id={id}
            className="w-full rounded border border-line bg-ground p-2"
            rows={2}
            value={body}
            maxLength={204800}
            onChange={(event) => setBody(event.currentTarget.value)}
          />
          <button
            className={runButton}
            type="button"
            disabled={!body.trim() || save.isPending}
            onClick={() => save.mutate(body)}
          >
            {t('next.inboxSave')}
          </button>
          <ul className="space-y-1">
            {inbox.data?.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2">
                <span className="line-clamp-1 flex-1 break-words">{item.body}</span>
                <button
                  className={runButton}
                  type="button"
                  disabled={adopt.isPending}
                  onClick={() => adopt.mutate(item.id)}
                >
                  {t('next.inboxUse')}
                </button>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-crit">
              {coreErrorInfo(error).message}
            </p>
          )}
        </div>
      )}
    </details>
  );
}
