import type { ProviderId } from '@hs/protocol';
import { HARNESS_COLOR } from '../../indicators/QuotaOrb';

/**
 * Chart series color (ADR-0023 §7). The harness identity does not change, but Claude's pink is
 * mixed with the surface (about 66%) so it does not dominate stacked bars.
 */
export function seriesColor(provider: ProviderId): string {
  return provider === 'claude'
    ? 'color-mix(in srgb, var(--claude) 66%, var(--surface-2))'
    : HARNESS_COLOR[provider];
}
