import { describe, expect, test } from 'vitest';
import { redact } from './redact.js';

describe('redact', () => {
  test('masks Anthropic, OpenAI, GitHub, AWS, and Google API keys', () => {
    const input = [
      'anthropic=sk-ant-api03-abcdef1234567890',
      'openai=sk-proj-xyz9876543210',
      'github=ghp_1234567890abcdefABCDEF',
      'aws=AKIAIOSFODNN7EXAMPLE',
      'google=AIzaSyDummyKey1234567890',
    ].join(' ');

    const out = redact(input);

    expect(out).not.toContain('sk-ant-api03-abcdef1234567890');
    expect(out).not.toContain('sk-proj-xyz9876543210');
    expect(out).not.toContain('ghp_1234567890abcdefABCDEF');
    expect(out).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(out).not.toContain('AIzaSyDummyKey1234567890');
    expect(out).toContain('anthropic=[REDACTED]');
    expect(out).toContain('openai=[REDACTED]');
    expect(out).toContain('github=[REDACTED]');
    expect(out).toContain('aws=[REDACTED]');
    expect(out).toContain('google=[REDACTED]');
  });

  test('masks Bearer JWT tokens and JSON access_token while preserving JSON structure', () => {
    const bearer =
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig_123';
    const redactedBearer = redact(bearer);
    expect(redactedBearer).not.toContain('eyJhbGci');
    expect(redactedBearer).toBe('Authorization: Bearer [REDACTED]');

    const jsonLine = JSON.stringify({
      type: 'auth',
      access_token: 'ya29.a0AfH6SMD_very_secret_token',
      expires_in: 3600,
    });
    const redactedJson = redact(jsonLine);
    const parsed = JSON.parse(redactedJson);
    expect(parsed).toEqual({
      type: 'auth',
      access_token: '[REDACTED]',
      expires_in: 3600,
    });
  });

  test('masks email addresses without breaking scoped package names or normal text', () => {
    const input = '{"user":"alice.bob+work@example.com","pkg":"@hs/protocol","msg":"ok"}';
    const out = redact(input);
    const parsed = JSON.parse(out);

    expect(parsed.user).toBe('[REDACTED]');
    expect(parsed.pkg).toBe('@hs/protocol');
    expect(parsed.msg).toBe('ok');
  });
});
