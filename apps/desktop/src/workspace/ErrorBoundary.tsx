import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useT } from '../i18n';

export type ErrorBoundaryScope = 'root' | 'area';

function Fallback({
  scope,
  error,
  onRetry,
}: {
  scope: ErrorBoundaryScope;
  error: Error;
  onRetry: () => void;
}) {
  const { t } = useT();
  const button =
    'rounded-md border border-line-strong px-3 py-1 text-xs font-medium text-fg hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
  return (
    <div
      role="alert"
      className={`grid place-items-center bg-surface-2 p-6 text-center text-fg ${
        scope === 'root' ? 'h-screen w-screen' : 'h-full w-full'
      }`}
    >
      <div className="max-w-md space-y-3">
        <p className="font-head text-sm font-semibold">{t('error.boundary.title')}</p>
        <p className="font-code text-[11px] break-words text-subtle">{error.message}</p>
        <div className="flex items-center justify-center gap-2">
          <button type="button" onClick={onRetry} className={button}>
            {t('error.boundary.retry')}
          </button>
          {scope === 'root' && (
            <button type="button" onClick={() => window.location.reload()} className={button}>
              {t('error.boundary.reload')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface State {
  error: Error | null;
}

/**
 * Keeps a render failure inside its area. React already logs the error to the console, so it is
 * not logged again here. "Try again" resets the boundary and re-renders the children.
 */
export class ErrorBoundary extends Component<
  { scope?: ErrorBoundaryScope; children: ReactNode },
  State
> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {}

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <Fallback
          scope={this.props.scope ?? 'area'}
          error={error}
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}
