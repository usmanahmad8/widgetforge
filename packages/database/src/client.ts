import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/prisma/client.js';

export interface DatabaseClientOptions {
  /** PostgreSQL connection string (normally supplied by validated API configuration). */
  readonly connectionString: string;
}

/** Configuration problem detected before a database connection is attempted. */
export class DatabaseConfigurationError extends Error {
  readonly code = 'DATABASE_CONFIGURATION_INVALID';

  constructor(message: string) {
    super(message);
    this.name = 'DatabaseConfigurationError';
  }
}

function assertPostgresConnectionString(connectionString: string): string {
  const trimmed = connectionString.trim();
  if (trimmed.length === 0) {
    throw new DatabaseConfigurationError('A PostgreSQL connection string is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DatabaseConfigurationError(
      'The database connection string must be a valid absolute URL.',
    );
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new DatabaseConfigurationError(
      'The database connection string must use the postgres or postgresql protocol.',
    );
  }

  return trimmed;
}

/**
 * Creates a Prisma client backed by the PostgreSQL driver adapter.
 * The connection is lazy; no network connection is made until the first query.
 */
export function createDatabaseClient(options: DatabaseClientOptions): PrismaClient {
  const connectionString = assertPostgresConnectionString(options.connectionString);
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

/** Disconnects a client during graceful shutdown. Safe to await once per client. */
export async function closeDatabaseClient(
  client: Pick<PrismaClient, '$disconnect'>,
): Promise<void> {
  await client.$disconnect();
}
