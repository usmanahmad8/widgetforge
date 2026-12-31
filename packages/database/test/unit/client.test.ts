import { describe, expect, it, vi } from 'vitest';

import {
  checkDatabaseConnection,
  createDatabaseClient,
  DatabaseConfigurationError,
  type DatabaseProbeClient,
} from '../../src/index.js';

function expectConfigurationError(run: () => unknown, message: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(DatabaseConfigurationError);
    expect((error as Error).message).toBe(message);
    return;
  }
  throw new Error('Expected DatabaseConfigurationError');
}

describe('createDatabaseClient', () => {
  it.each([
    ['', 'A PostgreSQL connection string is required.'],
    ['   ', 'A PostgreSQL connection string is required.'],
    ['not-a-url', 'The database connection string must be a valid absolute URL.'],
    [
      'mysql://user:super-secret-password@localhost:3306/app',
      'The database connection string must use the postgres or postgresql protocol.',
    ],
    [
      'http://user:super-secret-password@localhost:5432/app',
      'The database connection string must use the postgres or postgresql protocol.',
    ],
  ])('rejects invalid connection strings safely (%s)', (connectionString, message) => {
    expectConfigurationError(() => createDatabaseClient({ connectionString }), message);
  });

  it.each([
    'postgresql://app:secret@db.internal:5432/widgetforge',
    'postgres://app:secret@db.internal:5432/widgetforge',
    '  postgresql://app:secret@db.internal:5432/widgetforge  ',
  ])('constructs a lazy client for valid PostgreSQL URLs', (connectionString) => {
    const client = createDatabaseClient({ connectionString });

    expect(typeof client.$queryRaw).toBe('function');
    expect(typeof client.$disconnect).toBe('function');
  });
});

describe('checkDatabaseConnection', () => {
  it('executes SELECT 1 through the supplied client and propagates failures', async () => {
    const queryRaw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => [
      { '?column?': 1 },
    ]);
    const client: DatabaseProbeClient = { $queryRaw: queryRaw };

    await checkDatabaseConnection(client);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.calls[0]?.[0]).toEqual(['SELECT 1']);

    const failingClient: DatabaseProbeClient = {
      $queryRaw: vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => {
        throw new Error('connection refused');
      }),
    };
    await expect(checkDatabaseConnection(failingClient)).rejects.toThrow('connection refused');
  });
});
