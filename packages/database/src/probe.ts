/**
 * Minimal structural client contract used by the connectivity probe.
 * A generated PrismaClient satisfies it; unit tests can provide a small fake.
 */
export interface DatabaseProbeClient {
  $queryRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<unknown>;
}

/**
 * Verifies that the database is reachable by running a constant `SELECT 1`.
 * Throws if the query fails; callers map failures to their readiness/error policy.
 */
export async function checkDatabaseConnection(client: DatabaseProbeClient): Promise<void> {
  await client.$queryRaw`SELECT 1`;
}
