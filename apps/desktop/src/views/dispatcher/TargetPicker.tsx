import { type CapabilityKey, PROVIDER_IDS, type ProviderId } from '@hs/protocol';
import { type MessageKey, useT } from '../../i18n';
import { formatProviderName } from '../../indicators/formatQuota';
import { HARNESS_COLOR } from '../../indicators/QuotaOrb';
import { type CapabilitySummary, summarizeCapability, useCapabilities } from './capabilities';

const STATE_DOT: Record<CapabilitySummary['state'], string> = {
  supported: 'bg-ok',
  temporarily_unavailable: 'bg-warn',
  unsupported: 'bg-crit',
  unknown: 'bg-subtle',
  no_data: 'bg-subtle',
};

const DEFAULT_OPTION = 'default';

function CapabilityPicker({
  label,
  capabilityLabel,
  summary,
}: {
  label: string;
  capabilityLabel: string;
  summary: CapabilitySummary;
}) {
  const { t } = useT();
  const enabled = summary.state === 'supported';
  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-muted">
      {label}
      <select
        aria-label={label}
        disabled={!enabled}
        value={DEFAULT_OPTION}
        onChange={() => {}}
        title={`${capabilityLabel}: ${t(`dispatcher.capability.${summary.state}` as MessageKey)}`}
        className="rounded-md border border-line-strong bg-panel px-2 py-1 text-xs text-fg disabled:cursor-not-allowed disabled:opacity-60"
      >
        {/* The core has no model or effort list yet: the only honest option is the default. */}
        <option value={DEFAULT_OPTION}>{t('dispatcher.target.default')}</option>
      </select>
    </label>
  );
}

function CapabilityLine({ what, summary }: { what: string; summary: CapabilitySummary }) {
  const { t } = useT();
  return (
    <li className="flex min-w-0 items-center gap-1.5">
      <span
        className={`size-1.5 shrink-0 rounded-full ${STATE_DOT[summary.state]}`}
        aria-hidden="true"
      />
      <span className="shrink-0">
        {t('dispatcher.target.capabilityLine', {
          what,
          state: t(`dispatcher.capability.${summary.state}` as MessageKey),
        })}
      </span>
      {summary.note !== undefined && (
        <span className="min-w-0 truncate text-subtle" title={summary.note}>
          {summary.note}
        </span>
      )}
    </li>
  );
}

export interface TargetPickerProps {
  provider: ProviderId;
  onProviderChange: (provider: ProviderId) => void;
}

/**
 * Direct mode target: harness, model and effort. Availability and its reason come from
 * `capabilities.list`; the core carries no model or effort list yet, so none is invented.
 */
export function TargetPicker({ provider, onProviderChange }: TargetPickerProps) {
  const { t } = useT();
  const { data } = useCapabilities();
  const modelSelection = summarizeCapability(data, provider, 'modelSelection' as CapabilityKey);
  const reasoningEffort = summarizeCapability(data, provider, 'reasoningEffort' as CapabilityKey);

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="radiogroup"
          aria-label={t('dispatcher.target.harness')}
          className="flex flex-wrap items-center gap-1"
        >
          {PROVIDER_IDS.map((id) => {
            const selected = id === provider;
            return (
              <label
                key={id}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium text-fg focus-within:ring-2 focus-within:ring-accent ${
                  selected ? 'border-accent/45 bg-accent-soft' : 'border-line hover:bg-hover'
                }`}
              >
                <input
                  type="radio"
                  name="dispatcher-direct-harness"
                  value={id}
                  checked={selected}
                  onChange={() => onProviderChange(id)}
                  className="sr-only"
                />
                <span
                  className="size-2 rounded-full"
                  style={{ background: HARNESS_COLOR[id] }}
                  aria-hidden="true"
                />
                {formatProviderName(id)}
              </label>
            );
          })}
        </div>
        <CapabilityPicker
          label={t('dispatcher.target.model')}
          capabilityLabel={t('dispatcher.target.modelSelection')}
          summary={modelSelection}
        />
        <CapabilityPicker
          label={t('dispatcher.target.effort')}
          capabilityLabel={t('dispatcher.target.reasoningEffort')}
          summary={reasoningEffort}
        />
      </div>
      <ul className="space-y-0.5 text-[11px] text-muted" aria-label={t('dispatcher.target.group')}>
        <CapabilityLine what={t('dispatcher.target.modelSelection')} summary={modelSelection} />
        <CapabilityLine what={t('dispatcher.target.reasoningEffort')} summary={reasoningEffort} />
        <li className="text-subtle">{t('dispatcher.target.listPending')}</li>
      </ul>
    </div>
  );
}
