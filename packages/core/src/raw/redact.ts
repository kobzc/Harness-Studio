const REDACTED = '[REDACTED]';

const JSON_TOKEN_FIELD_RE =
  /"(access_token|refresh_token|id_token)"(\s*:\s*)"([^"\\]*(?:\\.[^"\\]*)*)"/gi;
const ESCAPED_JSON_TOKEN_FIELD_RE =
  /\\"(access_token|refresh_token|id_token)\\"(\s*:\s*)\\"([^"\\]*(?:\\\\.[^"\\]*)*)\\"/gi;
const ANTHROPIC_KEY_RE = /\bsk-ant-[A-Za-z0-9_-]+/g;
const OPENAI_PROJ_KEY_RE = /\bsk-proj-[A-Za-z0-9_-]+/g;
const OPENAI_GENERIC_KEY_RE = /\bsk-[A-Za-z0-9_-]{20,}\b/g;
const GITHUB_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g;
const AWS_KEY_RE = /\b(?:AKIA|ASIA)[0-9A-Z]{6,}\b/g;
const GOOGLE_API_KEY_RE = /\bAIza[0-9A-Za-z_-]{6,}\b/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const ENV_SECRET_RE =
  /^(\s*(?:export )?[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY)[A-Z0-9_]*\s*=)[^\r\n]*/gim;

/**
 * Redacts API keys, OAuth/JWT bearer tokens, JSON `access_token` fields, and email
 * addresses from raw log/stream lines while preserving valid JSON structure.
 */
export function redact(line: string): string {
  return line
    .replace(ENV_SECRET_RE, `$1${REDACTED}`)
    .replace(JSON_TOKEN_FIELD_RE, `"$1"$2"${REDACTED}"`)
    .replace(ESCAPED_JSON_TOKEN_FIELD_RE, `\\"$1\\"$2\\"${REDACTED}\\"`)
    .replace(ANTHROPIC_KEY_RE, REDACTED)
    .replace(OPENAI_PROJ_KEY_RE, REDACTED)
    .replace(OPENAI_GENERIC_KEY_RE, REDACTED)
    .replace(GITHUB_TOKEN_RE, REDACTED)
    .replace(AWS_KEY_RE, REDACTED)
    .replace(GOOGLE_API_KEY_RE, REDACTED)
    .replace(BEARER_TOKEN_RE, `Bearer ${REDACTED}`)
    .replace(EMAIL_RE, REDACTED);
}
