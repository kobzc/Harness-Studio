import { describe, expect, test } from 'vitest';
import { buildChildEnv } from './env.js';

describe('buildChildEnv', () => {
  test('keeps allowlisted variables and strips non-allowlisted base variables', () => {
    const base: NodeJS.ProcessEnv = {
      Path: 'C:\\Windows\\System32',
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
      SystemRoot: 'C:\\Windows',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      TEMP: 'C:\\Temp',
      TMP: 'C:\\Temp',
      USERPROFILE: 'C:\\Users\\dev',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      NUMBER_OF_PROCESSORS: '8',
      OS: 'Windows_NT',
      LANG: 'en_US.UTF-8',
      NO_COLOR: '1',
      UNRELATED_SECRET: 'do-not-leak',
      AWS_SECRET_ACCESS_KEY: 'super-secret',
      HOME: '/home/ignored-by-allowlist',
    };

    const env = buildChildEnv(base);

    expect(env.Path).toBe('C:\\Windows\\System32');
    expect(env.PATHEXT).toBe('.COM;.EXE;.BAT;.CMD');
    expect(env.SystemRoot).toBe('C:\\Windows');
    expect(env.ComSpec).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(env['ProgramFiles(x86)']).toBe('C:\\Program Files (x86)');
    expect(env.NO_COLOR).toBe('1');
    expect(env).not.toHaveProperty('UNRELATED_SECRET');
    expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
    expect(env).not.toHaveProperty('HOME');
  });

  test('strips denied keys from both base and extra (case-insensitively)', () => {
    const base: NodeJS.ProcessEnv = {
      PATH: 'C:\\Windows\\System32',
      ANTHROPIC_API_KEY: 'sk-ant-base',
      OPENAI_API_KEY: 'sk-proj-base',
      GEMINI_API_KEY: 'AIza-base',
      ANTHROPIC_BASE_URL: 'https://proxy.example.com',
      ANTHROPIC_AUTH_TOKEN: 'tok-base',
      OPENAI_BASE_URL: 'https://openai-proxy.example.com',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_USE_VERTEX: '1',
      GOOGLE_APPLICATION_CREDENTIALS: 'C:\\creds.json',
      GOOGLE_GENAI_USE_VERTEXAI: 'true',
      CUSTOM_PROVIDER_API_KEY: 'secret-custom',
    };

    const extra: Record<string, string> = {
      ANTHROPIC_API_KEY: 'sk-ant-extra',
      OPENAI_API_KEY: 'sk-proj-extra',
      GEMINI_API_KEY: 'AIza-extra',
      ANTHROPIC_BASE_URL: 'https://override.example.com',
      anthropic_auth_token: 'tok-lower',
      OpenAI_Base_Url: 'https://override2.example.com',
      claude_code_use_bedrock: '1',
      CLAUDE_CODE_USE_VERTEX: '1',
      google_application_credentials: 'C:\\extra-creds.json',
      GOOGLE_GENAI_USE_VERTEXAI: '1',
      MY_CUSTOM_API_KEY: 'should-strip',
      CODEX_HOME: 'C:\\hs-poc\\codex-home',
    };

    const env = buildChildEnv(base, extra);

    for (const key of Object.keys(env)) {
      const upper = key.toUpperCase();
      expect(upper.endsWith('_API_KEY')).toBe(false);
      expect(upper).not.toBe('ANTHROPIC_AUTH_TOKEN');
      expect(upper).not.toBe('ANTHROPIC_BASE_URL');
      expect(upper).not.toBe('OPENAI_BASE_URL');
      expect(upper).not.toBe('CLAUDE_CODE_USE_BEDROCK');
      expect(upper).not.toBe('CLAUDE_CODE_USE_VERTEX');
      expect(upper).not.toBe('GOOGLE_APPLICATION_CREDENTIALS');
      expect(upper).not.toBe('GOOGLE_GENAI_USE_VERTEXAI');
    }

    expect(env.PATH).toBe('C:\\Windows\\System32');
    expect(env.CODEX_HOME).toBe('C:\\hs-poc\\codex-home');
  });

  test('allows non-denied extra variables to override base without case duplicates on Windows', () => {
    const base: NodeJS.ProcessEnv = {
      Path: 'C:\\Windows\\System32',
      NO_COLOR: '0',
      UNDEFINED_VAR: undefined,
    };

    const env = buildChildEnv(base, {
      PATH: 'C:\\CustomBin',
      NO_COLOR: '1',
    });

    expect(env.PATH).toBe('C:\\CustomBin');
    if (process.platform === 'win32') {
      expect(Object.keys(env).filter((k) => k.toLowerCase() === 'path')).toEqual(['PATH']);
    }
    expect(env.NO_COLOR).toBe('1');
    expect(env).not.toHaveProperty('UNDEFINED_VAR');
  });
});
