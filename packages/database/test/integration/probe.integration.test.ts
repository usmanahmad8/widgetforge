import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  checkDatabaseConnection,
  closeDatabaseClient,
  createDatabaseClient,
  type PrismaClient,
} from '../../src/index.js';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    'DATABASE_URL is required for database integration tests (set it to a local PostgreSQL URL).',
  );
}

let client: PrismaClient;

beforeAll(() => {
  client = createDatabaseClient({ connectionString });
});

afterAll(async () => {
  await closeDatabaseClient(client);
});

describe('database connectivity probe', () => {
  it('connects to PostgreSQL and executes SELECT 1', async () => {
    await expect(checkDatabaseConnection(client)).resolves.toBeUndefined();

    const rows = await client.$queryRaw<Array<{ result: number }>>`SELECT 1::int AS result`;
    expect(rows).toEqual([{ result: 1 }]);
  });
});
