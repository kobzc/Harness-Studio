import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { useT } from '../i18n';

export function StudioDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const { t } = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal?.();
    return () => dialog?.close?.();
  }, []);
  return (
    <dialog
      open={!HTMLDialogElement.prototype.showModal || undefined}
      ref={ref}
      aria-labelledby={id}
      onCancel={onClose}
      className="m-auto max-h-[85vh] w-[min(540px,94vw)] overflow-auto rounded-2xl border border-line-strong bg-surface p-5 text-fg shadow-xl backdrop:bg-ground/80"
    >
      <header className="mb-4 flex items-center gap-3">
        <span className="hs-brand-mark" aria-hidden="true">
          {'HS'}
        </span>
        <h2 id={id} className="mr-auto font-head text-lg font-semibold">
          {title}
        </h2>
        <button
          type="button"
          aria-label={t('workspace.window.close')}
          className="rounded-md p-2 hover:bg-hover"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
