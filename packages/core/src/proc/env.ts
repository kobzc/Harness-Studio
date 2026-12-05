export const CHILD_ENV_ALLOWLIST = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'ComSpec',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CommonProgramFiles',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'LANG',
  'LC_ALL',
  'TERM',
  'NO_COLOR',
  'FORCE_COLOR',
] as const;

export const CHILD_ENV_DENIED_EXACT = [
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'OPENAI_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_GENAI_USE_VERTEXAI',
] as const;

const ALLOWLIST_EXACT = new Set<string>(CHILD_ENV_ALLOWLIST);
const ALLOWLIST_LOWER = new Set<string>(CHILD_ENV_ALLOWLIST.map((key) => key.toLowerCase()));
const DENIED_EXACT_UPPER = new Set<string>(CHILD_ENV_DENIED_EXACT);

/** Returns true when an environment variable name is blocked by the billing/credential denylist. */
export function isDeniedEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  return upper.endsWith('_API_KEY') || DENIED_EXACT_UPPER.has(upper);
}

/** Reads an environment variable by exact name first, falling back to case-insensitive lookup. */
export function getEnvValue(
  env: Readonly<Record<string, string | undefined>>,
  targetKey: string,
): string | undefined {
  if (Object.hasOwn(env, targetKey) && env[targetKey] !== undefined) {
    return env[targetKey];
  }
  const targetLower = targetKey.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && key.toLowerCase() === targetLower) {
      return value;
    }
  }
  return undefined;
}

function assignEnvKey(
  target: Record<string, string>,
  key: string,
  value: string,
  caseInsensitive: boolean,
): void {
  if (caseInsensitive) {
    const keyLower = key.toLowerCase();
    for (const existingKey of Object.keys(target)) {
      if (existingKey.toLowerCase() === keyLower && existingKey !== key) {
        delete target[existingKey];
      }
    }
  }
  target[key] = value;
}

/**
 * Builds a sanitized child environment using an explicit allowlist on `base`
 * and enforcing the billing/credential denylist on both `base` and `extra`.
 */
export function buildChildEnv(
  base: NodeJS.ProcessEnv,
  extra?: Record<string, string>,
): Record<string, string> {
  const caseInsensitive = process.platform === 'win32';
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || isDeniedEnvKey(key)) {
      continue;
    }
    const allowed = caseInsensitive
      ? ALLOWLIST_LOWER.has(key.toLowerCase())
      : ALLOWLIST_EXACT.has(key);
    if (allowed) {
      assignEnvKey(result, key, value, caseInsensitive);
    }
  }

  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value === undefined || isDeniedEnvKey(key)) {
        continue;
      }
      assignEnvKey(result, key, value, caseInsensitive);
    }
  }

  return result;
}
