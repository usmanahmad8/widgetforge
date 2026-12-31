import { describe, expect, it } from 'vitest';

import { EnvValidationError } from '@widgetforge/validation';

import { getPublicEnv, getServerEnv } from '@/lib/env';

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

describe('getServerEnv', () => {
  it('parses server settings and drops unknown or public variables', () => {
    const env = getServerEnv({
      ...developmentEnv,
      DATABASE_URL: 'postgresql://secret-user:secret-pass@localhost:5432/widgetforge_dev',
    });

    expect(env).toEqual({
      NODE_ENV: 'development',
      WEB_PORT: 3000,
      API_BASE_URL: 'http://localhost:3001',
    });
    expect(env).not.toHaveProperty('DATABASE_URL');
    expect(env).not.toHaveProperty('NEXT_PUBLIC_API_BASE_URL');
  });

  it('rejects a loopback or placeholder production API URL without echoing its value', () => {
    const error = captureError(() =>
      getServerEnv({
        ...developmentEnv,
        NODE_ENV: 'production',
        API_BASE_URL: 'http://localhost:3001/super-secret-path',
      }),
    );

    expect(error.issues.map((issue) => issue.variable)).toEqual(['API_BASE_URL']);
    expect(error.message).not.toContain('super-secret-path');
  });
});

describe('getPublicEnv', () => {
  it('returns only the explicit NEXT_PUBLIC_* allowlist', () => {
    const env = getPublicEnv({
      ...developmentEnv,
      DATABASE_URL: 'postgresql://secret-user:secret-pass@localhost:5432/widgetforge_dev',
      API_TOKEN: 'server-secret-token',
    });

    expect(env).toEqual({ NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001' });
    expect(Object.keys(env)).toEqual(['NEXT_PUBLIC_API_BASE_URL']);
    expect(JSON.stringify(env)).not.toContain('secret');
  });

  it('remains strict by default in production', () => {
    const error = captureError(() =>
      getPublicEnv({
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001',
      }),
    );

    expect(error.issues.map((issue) => issue.variable)).toEqual(['NEXT_PUBLIC_API_BASE_URL']);
    expect(error.message).not.toContain('http://localhost:3001');
  });

  it('accepts the local placeholder when production checks are explicitly relaxed for foundation builds', () => {
    const env = getPublicEnv(
      {
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001',
      },
      { production: false },
    );

    expect(env).toEqual({ NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001' });
  });

  it('reports a missing public API URL', () => {
    const error = captureError(() => getPublicEnv({ NODE_ENV: 'development' }));

    expect(error.issues.map((issue) => issue.variable)).toEqual(['NEXT_PUBLIC_API_BASE_URL']);
  });
});
