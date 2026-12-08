import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

export const CORE_PROTOCOL_VERSION = 1 as const;
export const AUTH_TOKEN_BYTE_LENGTH = 32;

export const CoreHelloParamsSchema = z.object({
  token: z.string(),
  client: z.string().min(1),
  protocolVersion: z.number().int(),
});

export type CoreHelloParams = z.infer<typeof CoreHelloParamsSchema>;

/** Generates a cryptographically random 32-byte hex authentication token (64 hex chars). */
export function generateAuthToken(): string {
  return randomBytes(AUTH_TOKEN_BYTE_LENGTH).toString('hex');
}

/** Writes the core authentication token atomically via sibling temp file + rename. */
export function writeTokenFile(tokenPath: string, token: string): void {
  mkdirSync(dirname(tokenPath), { recursive: true });
  const tmpPath = `${tokenPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmpPath, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmpPath, tokenPath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

/** Reads and trims the core authentication token from disk. */
export function readTokenFile(tokenPath: string): string {
  return readFileSync(tokenPath, 'utf8').trim();
}

/** Best-effort removal of the authentication token file on clean shutdown. */
export function removeTokenFile(tokenPath: string): void {
  rmSync(tokenPath, { force: true });
}

/**
 * Removes the token file only while it still holds `token`. A core shutting down late (e.g. an
 * orphan stopped by its parent watchdog, QA-A) must not delete the token of the core that
 * replaced it.
 */
export function removeTokenFileIfOwned(tokenPath: string, token: string): void {
  let current: string;
  try {
    current = readTokenFile(tokenPath);
  } catch {
    return;
  }
  if (current === token) {
    removeTokenFile(tokenPath);
  }
}

/** Constant-time UTF-8 token verification using `crypto.timingSafeEqual`. */
export function verifyAuthToken(candidate: string, expected: string): boolean {
  const candidateBuf = Buffer.from(candidate, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');

  if (expectedBuf.length === 0) {
    return false;
  }

  if (candidateBuf.length !== expectedBuf.length) {
    // Perform a dummy equal-length comparison to keep timing uniform before returning false.
    timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }

  return timingSafeEqual(candidateBuf, expectedBuf);
}
