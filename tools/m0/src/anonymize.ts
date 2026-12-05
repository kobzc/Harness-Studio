import { hostname as osHostname, userInfo } from 'node:os';
import { redact } from '@hs/core';

export interface AnonymizerOptions {
  username?: string;
  hostname?: string;
  workspaceNames?: readonly string[];
  sensitiveMcpNames?: readonly string[];
  extraReplacements?: ReadonlyArray<readonly [string, string]>;
}

const DEFAULT_WORKSPACES = ['Zzz Games'] as const;
const DEFAULT_SENSITIVE_MCPS = ['hostinger'] as const;

const RESERVED_PROTOCOL_WORDS = new Set([
  'user',
  'system',
  'assistant',
  'tool',
  'node',
  'local',
  'default',
  'plan',
  'auto',
  'error',
  'success',
  'in',
  'out',
  'err',
  'line',
]);

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ANON_UUID_RE = /^00000000-0000-4000-8000-\d{12}$/;
const PROVIDER_UNDERSCORE_ID_RE =
  /(?<![A-Za-z0-9_])(msg|req|toolu|call)_([A-Za-z0-9]{6,})(?![A-Za-z0-9_-])/g;
const PROVIDER_USER_ID_RE = /(?<![A-Za-z0-9_-])user-([A-Za-z0-9]{6,})(?![A-Za-z0-9_-])/g;

const WIN_GENERIC_USER_PATH_RE =
  /([A-Za-z]:)(\\{1,4}|\/)Users(\\{1,4}|\/)([^\\/"'\s\r\n,;}\])]+)/gi;
const POSIX_USER_PATH_RE = /(^|[\s"'(=:,/])(\/(?:Users|home)\/)([^\\/"'\s\r\n,;}\])]+)/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeOsUsername(): string {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
}

function safeOsHostname(): string {
  try {
    return osHostname();
  } catch {
    return '';
  }
}

/**
 * Deterministic stateful stream anonymizer.
 * Reuses `redact()` from `@hs/core`, normalizes home directory paths, hostnames, usernames,
 * workspace names, and sensitive MCP names, and maintains stable per-instance placeholder
 * correlation for UUIDs (`00000000-0000-4000-8000-00000000000N`) and provider IDs
 * (`msg_...`, `req_...`, `toolu_...`, `call_...`, `user-...`) while preserving JSON validity.
 */
export class Anonymizer {
  private readonly username: string;
  private readonly hostname: string;
  private readonly winExplicitUserPathRe: RegExp | null;
  private readonly hostnameRe: RegExp | null;
  private readonly usernameRe: RegExp | null;
  private readonly literalReplacements: ReadonlyArray<readonly [RegExp, string]>;
  private readonly uuidMap = new Map<string, string>();
  private readonly providerIdMap = new Map<string, string>();
  private readonly providerPrefixCounters = new Map<string, number>();

  constructor(options: AnonymizerOptions = {}) {
    this.username = (options.username ?? safeOsUsername()).trim();
    this.hostname = (options.hostname ?? safeOsHostname()).trim();

    this.winExplicitUserPathRe =
      this.username.length > 0
        ? new RegExp(
            `([A-Za-z]:)(\\\\{1,4}|\\/)Users(\\\\{1,4}|\\/)${escapeRegExp(this.username)}(?=[\\\\/"'\\s\\r\\n,;}\\])]|$)`,
            'gi',
          )
        : null;

    this.hostnameRe =
      this.hostname.length >= 3 && this.hostname.toLowerCase() !== 'localhost'
        ? new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(this.hostname)}(?![A-Za-z0-9_])`, 'gi')
        : null;

    this.usernameRe =
      this.username.length >= 3 && !RESERVED_PROTOCOL_WORDS.has(this.username.toLowerCase())
        ? new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(this.username)}(?![A-Za-z0-9_])`, 'gi')
        : null;

    const workspaces = new Set([...DEFAULT_WORKSPACES, ...(options.workspaceNames ?? [])]);
    const mcps = [...new Set([...DEFAULT_SENSITIVE_MCPS, ...(options.sensitiveMcpNames ?? [])])];

    const pairs: Array<[string, string, boolean]> = [];
    for (const ws of workspaces) {
      if (ws.trim().length > 0) {
        pairs.push([ws, 'hs-workspace', true]);
      }
    }
    mcps.forEach((mcp, idx) => {
      if (mcp.trim().length > 0) {
        pairs.push([mcp, `hs-mcp-${idx + 1}`, true]);
      }
    });
    for (const [search, replacement] of options.extraReplacements ?? []) {
      if (search.length > 0) {
        pairs.push([search, replacement, false]);
      }
    }

    pairs.sort((a, b) => b[0].length - a[0].length);
    this.literalReplacements = pairs.map(([search, replacement, wordBoundary]) => {
      const escaped = escapeRegExp(search);
      const pattern = wordBoundary ? `(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])` : escaped;
      return [new RegExp(pattern, 'gi'), replacement] as const;
    });
  }

  /** Anonymizes a single raw line or string while keeping JSON escaping valid. */
  anonymize(line: string): string {
    let out = redact(line);

    if (this.winExplicitUserPathRe) {
      out = out.replace(this.winExplicitUserPathRe, '$1$2Users$3hs-user');
    }
    out = out.replace(WIN_GENERIC_USER_PATH_RE, '$1$2Users$3hs-user');
    out = out.replace(POSIX_USER_PATH_RE, '$1$2hs-user');

    for (const [pattern, replacement] of this.literalReplacements) {
      out = out.replace(pattern, replacement);
    }

    if (this.hostnameRe) {
      out = out.replace(this.hostnameRe, 'hs-host');
    }

    if (this.usernameRe) {
      out = out.replace(this.usernameRe, 'hs-user');
    }

    out = out.replace(UUID_RE, (rawUuid) => this.mapUuid(rawUuid));

    out = out.replace(PROVIDER_UNDERSCORE_ID_RE, (full, prefix: string) =>
      this.mapProviderId(prefix, '_', full),
    );
    out = out.replace(PROVIDER_USER_ID_RE, (full) => this.mapProviderId('user', '-', full));

    return out;
  }

  /** Anonymizes every string in a list (e.g., CLI `argv` arrays). */
  anonymizeList(items: readonly string[]): string[] {
    return items.map((item) => this.anonymize(item));
  }

  /** Returns the anonymized placeholder assigned to a previously seen UUID, if any. */
  lookupUuid(originalUuid: string): string | undefined {
    return this.uuidMap.get(originalUuid.toLowerCase());
  }

  /** Returns the anonymized placeholder assigned to a previously seen provider ID, if any. */
  lookupProviderId(originalId: string): string | undefined {
    return this.providerIdMap.get(originalId);
  }

  private mapUuid(rawUuid: string): string {
    const lower = rawUuid.toLowerCase();
    if (ANON_UUID_RE.test(lower)) {
      return lower;
    }
    const existing = this.uuidMap.get(lower);
    if (existing) {
      return existing;
    }
    const nextNum = this.uuidMap.size + 1;
    const placeholder = `00000000-0000-4000-8000-${String(nextNum).padStart(12, '0')}`;
    this.uuidMap.set(lower, placeholder);
    return placeholder;
  }

  private mapProviderId(prefix: string, sep: '_' | '-', rawId: string): string {
    const existing = this.providerIdMap.get(rawId);
    if (existing) {
      return existing;
    }
    const nextNum = (this.providerPrefixCounters.get(prefix) ?? 0) + 1;
    this.providerPrefixCounters.set(prefix, nextNum);
    const placeholder = `${prefix}${sep}anon${sep}${String(nextNum).padStart(4, '0')}`;
    this.providerIdMap.set(rawId, placeholder);
    return placeholder;
  }
}

/** Convenience helper to anonymize a standalone text block with a fresh `Anonymizer`. */
export function anonymizeText(text: string, options?: AnonymizerOptions): string {
  return new Anonymizer(options).anonymize(text);
}
