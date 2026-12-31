import { describe, expect, it } from 'vitest';

import { EnvValidationError, parseComposeEnv, parseTestEnv } from '../src/index.js';

const validTestEnv = {
  NODE_ENV: 'test',
  TEST_DATABASE_URL: 'postgresql://tester:test-password@localhost:5432/widgetforge_test',
  TEST_REDIS_URL: 'redis://localhost:6379/1',
};

const validComposeEnv = {
  POSTGRES_USER: 'widgetforge',
  POSTGRES_PASSWORD: 'local-only-password',
  POSTGRES_DB: 'widgetforge_dev',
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

describe('parseTestEnv', () => {
  it('accepts a dedicated test database and non-zero Redis database index', () => {
    expect(parseTestEnv(validTestEnv)).toEqual(validTestEnv);
  });

  it('requires NODE_ENV=test and the test URLs', () => {
    const error = captureError(() => parseTestEnv({}));

    expect(new Set(issueVariables(error))).toEqual(
      new Set(['NODE_ENV', 'TEST_DATABASE_URL', 'TEST_REDIS_URL']),
    );

    const wrongNodeEnv = captureError(() =>
      parseTestEnv({ ...validTestEnv, NODE_ENV: 'development' }),
    );
    expect(issueVariables(wrongNodeEnv)).toEqual(['NODE_ENV']);
  });

  it.each(['widgetforge_dev', 'widgetforge_testing_prod', 'contest'])(
    'rejects non-test database name %s without leaking its credentials',
    (databaseName) => {
      const secret = 'test-secret-password';
      const error = captureError(() =>
        parseTestEnv({
          ...validTestEnv,
          TEST_DATABASE_URL: `postgresql://tester:${secret}@localhost:5432/${databaseName}`,
        }),
      );

      expect(issueVariables(error)).toEqual(['TEST_DATABASE_URL']);
      expect(error.message).not.toContain(secret);
      expect(error.message).not.toContain(databaseName);
    },
  );

  it.each(['redis://localhost:6379', 'redis://localhost:6379/0', 'redis://localhost:6379/16'])(
    'rejects a non-dedicated Redis test database (%s)',
    (redisUrl) => {
      const error = captureError(() => parseTestEnv({ ...validTestEnv, TEST_REDIS_URL: redisUrl }));

      expect(issueVariables(error)).toEqual(['TEST_REDIS_URL']);
    },
  );

  it('accepts a database name with a test segment and rejects wrong URL protocols', () => {
    expect(
      parseTestEnv({
        ...validTestEnv,
        TEST_DATABASE_URL: 'postgres://tester:secret@db:5432/widgetforge_test_ci',
        TEST_REDIS_URL: 'rediss://cache:6380/15',
      }),
    ).toMatchObject({
      TEST_DATABASE_URL: 'postgres://tester:secret@db:5432/widgetforge_test_ci',
      TEST_REDIS_URL: 'rediss://cache:6380/15',
    });

    const error = captureError(() =>
      parseTestEnv({
        ...validTestEnv,
        TEST_DATABASE_URL: 'mysql://tester:secret@localhost:3306/widgetforge_test',
        TEST_REDIS_URL: 'http://localhost:6379/1',
      }),
    );
    expect(new Set(issueVariables(error))).toEqual(
      new Set(['TEST_DATABASE_URL', 'TEST_REDIS_URL']),
    );
  });
});

describe('parseComposeEnv', () => {
  it('applies local PostgreSQL and Redis port defaults', () => {
    expect(parseComposeEnv(validComposeEnv)).toEqual({
      ...validComposeEnv,
      POSTGRES_PORT: 5432,
      REDIS_PORT: 6379,
    });
  });

  it('accepts explicit ports and does not trim passwords', () => {
    const env = parseComposeEnv({
      ...validComposeEnv,
      POSTGRES_PASSWORD: ' pass with spaces ',
      POSTGRES_PORT: '55432',
      REDIS_PORT: '56379',
    });

    expect(env.POSTGRES_PASSWORD).toBe(' pass with spaces ');
    expect(env.POSTGRES_PORT).toBe(55432);
    expect(env.REDIS_PORT).toBe(56379);
  });

  it('reports missing credentials and invalid ports without echoing values', () => {
    const error = captureError(() =>
      parseComposeEnv({ POSTGRES_USER: '   ', POSTGRES_PORT: '0', REDIS_PORT: 'not-a-port' }),
    );

    expect(issueVariables(error)).toEqual(
      expect.arrayContaining([
        'POSTGRES_USER',
        'POSTGRES_PASSWORD',
        'POSTGRES_DB',
        'POSTGRES_PORT',
        'REDIS_PORT',
      ]),
    );
    expect(error.message).not.toContain('not-a-port');
  });
});
