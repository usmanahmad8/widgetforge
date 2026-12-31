import { describe, expect, it } from 'vitest';

import { EnvValidationError, parseApiEnv } from '../src/index.js';

const developmentEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://widgetforge:dev-password@localhost:5432/widgetforge_dev',
  REDIS_URL: 'redis://localhost:6379',
  CORS_ALLOWED_ORIGINS: 'http://localhost:3000',
};

const productionEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://app:strong-password@db.internal:5432/widgetforge',
  REDIS_URL: 'rediss://redis.internal:6380',
  CORS_ALLOWED_ORIGINS: 'https://app.widgetforge.test,https://admin.widgetforge.test',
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

describe('parseApiEnv', () => {
  it('parses a minimal development environment and applies safe defaults', () => {
    const env = parseApiEnv(developmentEnv);

    expect(env).toEqual({
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
      API_PORT: 3001,
      DATABASE_URL: developmentEnv.DATABASE_URL,
      REDIS_URL: developmentEnv.REDIS_URL,
      CORS_ALLOWED_ORIGINS: ['http://localhost:3000'],
    });
  });

  it('parses explicit values, normalizes origins, and strips unknown variables', () => {
    const env = parseApiEnv({
      ...developmentEnv,
      NODE_ENV: 'production',
      API_PORT: '8443',
      LOG_LEVEL: 'debug',
      DATABASE_URL: productionEnv.DATABASE_URL,
      REDIS_URL: productionEnv.REDIS_URL,
      CORS_ALLOWED_ORIGINS: ' https://app.widgetforge.test , https://admin.widgetforge.test ',
      UNRELATED_SECRET: 'must-not-be-returned',
    });

    expect(env.API_PORT).toBe(8443);
    expect(env.LOG_LEVEL).toBe('debug');
    expect(env.CORS_ALLOWED_ORIGINS).toEqual([
      'https://app.widgetforge.test',
      'https://admin.widgetforge.test',
    ]);
    expect(env).not.toHaveProperty('UNRELATED_SECRET');
    expect(JSON.stringify(env)).not.toContain('must-not-be-returned');
  });

  it('reports every missing required variable with safe messages', () => {
    const error = captureError(() => parseApiEnv({}));

    expect(new Set(issueVariables(error))).toEqual(
      new Set(['NODE_ENV', 'DATABASE_URL', 'REDIS_URL', 'CORS_ALLOWED_ORIGINS']),
    );
    expect(error.code).toBe('ENV_VALIDATION_FAILED');
    expect(error.message).toContain('Invalid environment configuration:');
    expect(error.issues.every((issue) => issue.message.length > 0)).toBe(true);
  });

  it('rejects invalid protocols and out-of-range ports without leaking values', () => {
    const error = captureError(() =>
      parseApiEnv({
        ...developmentEnv,
        API_PORT: '99999',
        DATABASE_URL: 'mysql://user:super-secret-password@db.internal:3306/app',
        REDIS_URL: 'http://cache.internal:6379',
      }),
    );

    expect(issueVariables(error)).toEqual(
      expect.arrayContaining(['API_PORT', 'DATABASE_URL', 'REDIS_URL']),
    );
    expect(error.message).not.toContain('super-secret-password');
    expect(error.message).not.toContain('mysql://');
    expect(JSON.stringify(error.issues)).not.toContain('super-secret-password');
  });

  it.each([
    ['wildcard', '*'],
    ['wildcard in list', 'https://app.widgetforge.test,*'],
    ['path in origin', 'https://app.widgetforge.test/path'],
    ['trailing slash', 'https://app.widgetforge.test/'],
    ['non-http protocol', 'ftp://app.widgetforge.test'],
    ['empty list', ' , '],
  ])('rejects an invalid CORS origin list in development (%s)', (_label, origins) => {
    const error = captureError(() =>
      parseApiEnv({ ...developmentEnv, CORS_ALLOWED_ORIGINS: origins }),
    );

    expect(issueVariables(error)).toContain('CORS_ALLOWED_ORIGINS');
  });

  it('rejects localhost, placeholders, and non-https CORS origins in production', () => {
    const error = captureError(() => parseApiEnv({ ...developmentEnv, NODE_ENV: 'production' }));

    expect(new Set(issueVariables(error))).toEqual(
      new Set(['DATABASE_URL', 'REDIS_URL', 'CORS_ALLOWED_ORIGINS']),
    );
    expect(error.message).not.toContain('dev-password');
    expect(error.message).not.toContain('postgresql://');
    expect(error.message).not.toContain('redis://');

    const placeholderError = captureError(() =>
      parseApiEnv({
        ...productionEnv,
        DATABASE_URL: 'postgresql://widgetforge:change-me-local-only@db.internal:5432/widgetforge',
      }),
    );
    expect(issueVariables(placeholderError)).toEqual(['DATABASE_URL']);

    const httpsError = captureError(() =>
      parseApiEnv({ ...productionEnv, CORS_ALLOWED_ORIGINS: 'http://app.widgetforge.test' }),
    );
    expect(issueVariables(httpsError)).toEqual(['CORS_ALLOWED_ORIGINS']);
  });

  it('accepts a fully explicit production configuration', () => {
    const env = parseApiEnv(productionEnv);

    expect(env.NODE_ENV).toBe('production');
    expect(env.DATABASE_URL).toBe(productionEnv.DATABASE_URL);
    expect(env.REDIS_URL).toBe(productionEnv.REDIS_URL);
    expect(env.CORS_ALLOWED_ORIGINS).toEqual([
      'https://app.widgetforge.test',
      'https://admin.widgetforge.test',
    ]);
  });
});
