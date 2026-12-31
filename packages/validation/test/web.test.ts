import { describe, expect, it } from 'vitest';

import { EnvValidationError, parseWebPublicEnv, parseWebServerEnv } from '../src/index.js';

const developmentEnv = {
  NODE_ENV: 'development',
  API_BASE_URL: 'http://localhost:3001',
  NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001',
};

function captureError(run: () => unknown): EnvValidationError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(EnvValidationError);
    return error as EnvValidationError;
  }
  throw new Error('Expected parse to throw EnvValidationError');
}

function issueVariables(error: EnvValidationError): string[] {
  return error.issues.map((issue) => issue.variable);
}

describe('parseWebServerEnv', () => {
  it('parses development settings and applies the default web port', () => {
    const env = parseWebServerEnv(developmentEnv);

    expect(env).toEqual({
      NODE_ENV: 'development',
      WEB_PORT: 3000,
      API_BASE_URL: 'http://localhost:3001',
    });
  });

  it('accepts https production API URLs and strips unknown variables', () => {
    const env = parseWebServerEnv({
      ...developmentEnv,
      NODE_ENV: 'production',
      API_BASE_URL: 'https://api.widgetforge.test',
      WEB_PORT: '3100',
      DATABASE_URL: 'postgresql://should-not-leak',
    });

    expect(env).toEqual({
      NODE_ENV: 'production',
      WEB_PORT: 3100,
      API_BASE_URL: 'https://api.widgetforge.test',
    });
    expect(env).not.toHaveProperty('DATABASE_URL');
  });

  it.each([
    'http://api.widgetforge.test',
    'https://localhost:3001',
    'https://api.example.com',
    'not-a-url',
  ])('rejects non-https, loopback, placeholder, or malformed production API URLs (%s)', (url) => {
    const error = captureError(() =>
      parseWebServerEnv({ ...developmentEnv, NODE_ENV: 'production', API_BASE_URL: url }),
    );

    expect(issueVariables(error)).toEqual(['API_BASE_URL']);
    expect(error.message).not.toContain(url);
  });

  it('reports missing NODE_ENV and API_BASE_URL', () => {
    const error = captureError(() => parseWebServerEnv({}));

    expect(new Set(issueVariables(error))).toEqual(new Set(['NODE_ENV', 'API_BASE_URL']));
  });
});

describe('parseWebPublicEnv', () => {
  it('returns only the explicit public allowlist and drops server values', () => {
    const env = parseWebPublicEnv({
      ...developmentEnv,
      DATABASE_URL: 'postgresql://secret-value@localhost:5432/widgetforge_dev',
      API_TOKEN: 'server-secret-token',
    });

    expect(env).toEqual({ NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001' });
    expect(Object.keys(env)).toEqual(['NEXT_PUBLIC_API_BASE_URL']);
    expect(JSON.stringify(env)).not.toContain('secret-value');
    expect(JSON.stringify(env)).not.toContain('server-secret-token');
  });

  it('accepts an https public URL in production', () => {
    const env = parseWebPublicEnv({
      NODE_ENV: 'production',
      NEXT_PUBLIC_API_BASE_URL: 'https://api.widgetforge.test',
    });

    expect(env).toEqual({ NEXT_PUBLIC_API_BASE_URL: 'https://api.widgetforge.test' });
  });

  it.each([
    'http://localhost:3001',
    'http://api.widgetforge.test',
    'https://api.example.com',
    'ws://api.widgetforge.test',
  ])('rejects unsafe production public API URLs (%s)', (url) => {
    const error = captureError(() =>
      parseWebPublicEnv({
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: url,
      }),
    );

    expect(issueVariables(error)).toEqual(['NEXT_PUBLIC_API_BASE_URL']);
    expect(error.message).not.toContain(url);
  });

  it('requires NODE_ENV when production mode is not supplied explicitly', () => {
    const error = captureError(() =>
      parseWebPublicEnv({ NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001' }),
    );

    expect(issueVariables(error)).toEqual(['NODE_ENV']);
  });

  it('allows an explicit production override and reports a missing public URL', () => {
    const devEnv = parseWebPublicEnv(
      { NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001' },
      { production: false },
    );
    expect(devEnv.NEXT_PUBLIC_API_BASE_URL).toBe('http://localhost:3001');

    const error = captureError(() => parseWebPublicEnv({ NODE_ENV: 'development' }));
    expect(issueVariables(error)).toEqual(['NEXT_PUBLIC_API_BASE_URL']);
  });
});
