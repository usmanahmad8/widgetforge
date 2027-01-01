import { randomUUID } from 'node:crypto';

import { computeIdempotencyFingerprint, IDEMPOTENCY_TTL_MS } from '@widgetforge/shared-types';
import { afterAll, describe, expect, it } from 'vitest';

import {
  cleanupExpiredIdempotencyKeys,
  createDatabaseClient,
  enqueueOutboxEvent,
  executeIdempotently,
  IdempotencyConflictError,
  lookupIdempotencyRecord,
  type IdempotencyScope,
  type SqlClient,
} from '../../src/index.js';
import {
  cleanupWorkspace,
  insertWidget,
  insertWorkspace,
  isStillPending,
  TEST_DATABASE_URL,
} from './support.js';

const prisma = createDatabaseClient({ connectionString: TEST_DATABASE_URL });
const T0 = new Date('2027-01-02T10:00:00.000Z');

afterAll(async () => {
  await prisma.$disconnect();
});

function endpointFor(widgetId: string): string {
  return `/widgets/${widgetId}/publish`;
}

function resolvedPathFor(workspaceId: string, widgetId: string): string {
  return `/v1/workspaces/${workspaceId}/widgets/${widgetId}/publish`;
}

function fingerprintFor(workspaceId: string, widgetId: string, body: unknown): string {
  return computeIdempotencyFingerprint({
    method: 'POST',
    path: resolvedPathFor(workspaceId, widgetId),
    body,
  });
}

async function countOutbox(client: SqlClient, workspaceId: string): Promise<number> {
  const rows = await client.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM outbox_events WHERE workspace_id = ${workspaceId}::uuid
  `;
  return rows[0]?.count ?? 0;
}

async function countKeys(client: SqlClient, scope: IdempotencyScope): Promise<number> {
  const rows = await client.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM idempotency_keys
    WHERE workspace_id = ${scope.workspaceId}::uuid
      AND principal_id = ${scope.principalId}::uuid
      AND key = ${scope.key}
  `;
  return rows[0]?.count ?? 0;
}

function makeScope(
  workspaceId: string,
  principalId = randomUUID(),
  key = `idem_${randomUUID()}`,
): IdempotencyScope {
  return { workspaceId, principalId, key };
}

describe('idempotency persistence primitive', () => {
  it('executes once, stores the committed response, and replays it for the same fingerprint', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const fingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 1 });
      let calls = 0;

      const first = await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: fingerprint,
        now: T0,
        execute: async (tx) => {
          calls += 1;
          await enqueueOutboxEvent(tx, {
            workspaceId,
            aggregateType: 'widget',
            aggregateId: widgetId,
            eventType: 'widget.published',
            payload: { version: 1 },
            now: T0,
          });
          return {
            statusCode: 201,
            responseBody: { changed: true, draftRevision: 2, liveVersion: 1, version: 1 },
            result: { allocatedVersion: 1 },
          };
        },
      });

      expect(first.outcome).toBe('executed');
      expect(first.statusCode).toBe(201);
      expect(first.responseBody).toEqual({
        changed: true,
        draftRevision: 2,
        liveVersion: 1,
        version: 1,
      });
      expect(first.outcome === 'executed' ? first.result : null).toEqual({ allocatedVersion: 1 });
      expect(first.completedAt).toEqual(T0);
      expect(first.expiresAt).toEqual(new Date(T0.getTime() + IDEMPOTENCY_TTL_MS));
      expect(calls).toBe(1);
      expect(await countOutbox(prisma, workspaceId)).toBe(1);

      const lookup = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: fingerprint,
        now: T0,
      });
      expect(lookup.classification).toBe('replay');
      expect(lookup.record).toMatchObject({
        workspaceId,
        principalId: scope.principalId,
        key: scope.key,
        endpoint,
        resolvedPath,
        requestFingerprint: fingerprint,
        statusCode: 201,
        responseBody: { changed: true, draftRevision: 2, liveVersion: 1, version: 1 },
        createdAt: T0,
        completedAt: T0,
        expiresAt: new Date(T0.getTime() + IDEMPOTENCY_TTL_MS),
      });

      const replay = await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: fingerprint,
        now: new Date(T0.getTime() + 60_000),
        execute: async () => {
          throw new Error('mutation must not execute on replay');
        },
      });
      expect(replay.outcome).toBe('replay');
      expect(replay.statusCode).toBe(201);
      expect(replay.responseBody).toEqual(first.responseBody);
      expect(replay.completedAt).toEqual(T0);
      expect(replay.expiresAt).toEqual(new Date(T0.getTime() + IDEMPOTENCY_TTL_MS));
      expect(await countOutbox(prisma, workspaceId)).toBe(1);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('rejects the same key with a different fingerprint as IDEMPOTENCY_CONFLICT without executing', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const firstFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 1 });
      const otherFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 2 });

      await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: firstFingerprint,
        now: T0,
        execute: async () => ({ statusCode: 201, responseBody: { changed: true } }),
      });

      const conflictLookup = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: otherFingerprint,
        now: new Date(T0.getTime() + 1_000),
      });
      expect(conflictLookup.classification).toBe('conflict');

      let executed = 0;
      const error = await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: otherFingerprint,
        now: new Date(T0.getTime() + 1_000),
        execute: async () => {
          executed += 1;
          return { statusCode: 201, responseBody: { changed: true, wrong: true } };
        },
      }).then(
        () => null,
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(IdempotencyConflictError);
      const conflict = error as IdempotencyConflictError;
      expect(conflict.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(conflict.httpStatus).toBe(409);
      expect(executed).toBe(0);
      expect(await countOutbox(prisma, workspaceId)).toBe(0);

      const stored = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: firstFingerprint,
        now: new Date(T0.getTime() + 1_000),
      });
      expect(stored.classification).toBe('replay');
      expect(stored.record?.responseBody).toEqual({ changed: true });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('keeps keys independent across principals and workspaces', async () => {
    const workspaceA = await insertWorkspace(prisma, randomUUID(), 'Workspace A');
    const workspaceB = await insertWorkspace(prisma, randomUUID(), 'Workspace B');
    try {
      const widgetA = await insertWidget(prisma, { workspaceId: workspaceA });
      const widgetB = await insertWidget(prisma, { workspaceId: workspaceB });
      const key = `idem_${randomUUID()}`;
      const principalOne = randomUUID();
      const principalTwo = randomUUID();

      const run = (workspaceId: string, widgetId: string, principalId: string, who: string) =>
        executeIdempotently(prisma, {
          scope: { workspaceId, principalId, key },
          endpoint: endpointFor(widgetId),
          resolvedPath: resolvedPathFor(workspaceId, widgetId),
          requestFingerprint: fingerprintFor(workspaceId, widgetId, { draftRevision: 1 }),
          now: T0,
          execute: async () => ({ statusCode: 201, responseBody: { who } }),
        });

      const first = await run(workspaceA, widgetA, principalOne, 'A-p1');
      const second = await run(workspaceA, widgetA, principalTwo, 'A-p2');
      const third = await run(workspaceB, widgetB, principalOne, 'B-p1');

      expect([first.outcome, second.outcome, third.outcome]).toEqual([
        'executed',
        'executed',
        'executed',
      ]);
      expect(first.responseBody).toEqual({ who: 'A-p1' });
      expect(second.responseBody).toEqual({ who: 'A-p2' });
      expect(third.responseBody).toEqual({ who: 'B-p1' });
      expect(
        await countKeys(prisma, { workspaceId: workspaceA, principalId: principalOne, key }),
      ).toBe(1);
      expect(
        await countKeys(prisma, { workspaceId: workspaceA, principalId: principalTwo, key }),
      ).toBe(1);
      expect(
        await countKeys(prisma, { workspaceId: workspaceB, principalId: principalOne, key }),
      ).toBe(1);
    } finally {
      await cleanupWorkspace(prisma, workspaceA);
      await cleanupWorkspace(prisma, workspaceB);
    }
  });

  it('serializes concurrent duplicates: one execution, both callers receive the committed result', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const fingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 1 });

      let releaseFirst!: () => void;
      const holdFirst = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let firstReserved!: () => void;
      const reserved = new Promise<void>((resolve) => {
        firstReserved = resolve;
      });
      let firstCalls = 0;
      let secondCalls = 0;

      const firstPromise = executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: fingerprint,
        now: T0,
        execute: async (tx) => {
          firstCalls += 1;
          firstReserved();
          await holdFirst;
          await enqueueOutboxEvent(tx, {
            workspaceId,
            aggregateType: 'widget',
            aggregateId: widgetId,
            eventType: 'widget.published',
            payload: { version: 1 },
            now: T0,
          });
          return {
            statusCode: 201,
            responseBody: { changed: true, who: 'first' },
            result: 'first-result',
          };
        },
      });
      await reserved;

      const secondPromise = executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: fingerprint,
        now: new Date(T0.getTime() + 1_000),
        execute: async () => {
          secondCalls += 1;
          return { statusCode: 201, responseBody: { changed: true, who: 'second' } };
        },
      });

      // The duplicate blocks on the uncommitted reservation instead of running the mutation.
      expect(await isStillPending(secondPromise, 300)).toBe(true);
      expect(secondCalls).toBe(0);
      expect(firstCalls).toBe(1);

      releaseFirst();
      const [first, second] = await Promise.all([firstPromise, secondPromise]);
      expect(first.outcome).toBe('executed');
      expect(second.outcome).toBe('replay');
      expect(second.statusCode).toBe(201);
      expect(second.responseBody).toEqual({ changed: true, who: 'first' });
      expect(second.completedAt).toEqual(T0);
      expect(firstCalls).toBe(1);
      expect(secondCalls).toBe(0);
      expect(await countOutbox(prisma, workspaceId)).toBe(1);
      expect(await countKeys(prisma, scope)).toBe(1);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('rejects a concurrent duplicate with a different fingerprint after the winner commits', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const winnerFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 1 });
      const loserFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 2 });

      let releaseFirst!: () => void;
      const holdFirst = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let firstReserved!: () => void;
      const reserved = new Promise<void>((resolve) => {
        firstReserved = resolve;
      });
      let loserCalls = 0;

      const winnerPromise = executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: winnerFingerprint,
        now: T0,
        execute: async () => {
          firstReserved();
          await holdFirst;
          return { statusCode: 201, responseBody: { changed: true, winner: true } };
        },
      });
      await reserved;

      const loserOutcome = executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: loserFingerprint,
        now: new Date(T0.getTime() + 1_000),
        execute: async () => {
          loserCalls += 1;
          return { statusCode: 201, responseBody: { changed: true, loser: true } };
        },
      }).then(
        () => ({ ok: true as const, error: null }),
        (error: unknown) => ({ ok: false as const, error }),
      );

      expect(await isStillPending(loserOutcome, 300)).toBe(true);
      releaseFirst();

      const [winner, loser] = await Promise.all([winnerPromise, loserOutcome]);
      expect(winner.outcome).toBe('executed');
      expect(loser.ok).toBe(false);
      expect(loser.error).toBeInstanceOf(IdempotencyConflictError);
      expect(loserCalls).toBe(0);

      const stored = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: winnerFingerprint,
        now: new Date(T0.getTime() + 1_000),
      });
      expect(stored.classification).toBe('replay');
      expect(stored.record?.responseBody).toEqual({ changed: true, winner: true });
      expect(await countKeys(prisma, scope)).toBe(1);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('rolls back the reservation and mutation when the transaction fails; retry re-evaluates safely', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const firstFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 1 });
      const retryFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 2 });

      const failure = await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: firstFingerprint,
        now: T0,
        execute: async (tx) => {
          await enqueueOutboxEvent(tx, {
            workspaceId,
            aggregateType: 'widget',
            aggregateId: widgetId,
            eventType: 'widget.published',
            payload: { version: 1 },
            now: T0,
          });
          throw new Error('simulated mutation failure');
        },
      }).then(
        () => null,
        (error: unknown) => error,
      );

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toContain('simulated mutation failure');
      expect(await countKeys(prisma, scope)).toBe(0);
      expect(await countOutbox(prisma, workspaceId)).toBe(0);
      const lookup = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: firstFingerprint,
        now: T0,
      });
      expect(lookup.classification).toBe('absent');

      // No failed outcome was stored, so a retry (even with a changed body/fingerprint) runs.
      const retry = await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: retryFingerprint,
        now: new Date(T0.getTime() + 5_000),
        execute: async (tx) => {
          await enqueueOutboxEvent(tx, {
            workspaceId,
            aggregateType: 'widget',
            aggregateId: widgetId,
            eventType: 'widget.published',
            payload: { version: 1 },
            now: new Date(T0.getTime() + 5_000),
          });
          return { statusCode: 201, responseBody: { changed: true, retried: true } };
        },
      });
      expect(retry.outcome).toBe('executed');
      expect(retry.responseBody).toEqual({ changed: true, retried: true });
      expect(await countOutbox(prisma, workspaceId)).toBe(1);
      expect(await countKeys(prisma, scope)).toBe(1);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('treats expiresAt <= now as expired, replays before the boundary, and atomically replaces expired keys', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const firstFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 1 });
      const secondFingerprint = fingerprintFor(workspaceId, widgetId, { draftRevision: 2 });
      const expiresAt = new Date(T0.getTime() + IDEMPOTENCY_TTL_MS);

      await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: firstFingerprint,
        now: T0,
        execute: async () => ({ statusCode: 201, responseBody: { changed: true, generation: 1 } }),
      });

      const justBefore = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: firstFingerprint,
        now: new Date(expiresAt.getTime() - 1),
      });
      expect(justBefore.classification).toBe('replay');

      const atBoundary = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: firstFingerprint,
        now: expiresAt,
      });
      expect(atBoundary.classification).toBe('expired');

      const otherAtBoundary = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: secondFingerprint,
        now: expiresAt,
      });
      expect(otherAtBoundary.classification).toBe('expired');

      const replaced = await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: secondFingerprint,
        now: expiresAt,
        execute: async () => ({
          statusCode: 201,
          responseBody: { changed: true, generation: 2 },
        }),
      });
      expect(replaced.outcome).toBe('executed');
      expect(replaced.responseBody).toEqual({ changed: true, generation: 2 });
      expect(replaced.completedAt).toEqual(expiresAt);
      expect(replaced.expiresAt).toEqual(new Date(expiresAt.getTime() + IDEMPOTENCY_TTL_MS));

      expect(await countKeys(prisma, scope)).toBe(1);
      const stored = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: secondFingerprint,
        now: new Date(expiresAt.getTime() + 60_000),
      });
      expect(stored.classification).toBe('replay');
      expect(stored.record).toMatchObject({
        requestFingerprint: secondFingerprint,
        completedAt: expiresAt,
        expiresAt: new Date(expiresAt.getTime() + IDEMPOTENCY_TTL_MS),
      });

      const oldLookup = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: firstFingerprint,
        now: new Date(expiresAt.getTime() + 60_000),
      });
      expect(oldLookup.classification).toBe('conflict');
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('cleanup deletes only expired keys in bounded batches', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const now = new Date('2027-01-02T12:00:00.000Z');
      const hours = (count: number) => count * 60 * 60 * 1000;

      const createKey = async (suffix: string, completedAt: Date) => {
        const scope = makeScope(workspaceId, randomUUID(), `idem_${suffix}_${randomUUID()}`);
        const fingerprint = fingerprintFor(workspaceId, widgetId, { suffix });
        await executeIdempotently(prisma, {
          scope,
          endpoint,
          resolvedPath,
          requestFingerprint: fingerprint,
          now: completedAt,
          execute: async () => ({ statusCode: 200, responseBody: { suffix } }),
        });
        return scope;
      };

      const oldKey = await createKey('old', new Date(now.getTime() - hours(48)));
      const midKey = await createKey('mid', new Date(now.getTime() - hours(25)));
      const freshKey = await createKey('fresh', new Date(now.getTime() - hours(23)));

      const deleted = await cleanupExpiredIdempotencyKeys(prisma, {
        now,
        batchSize: 1,
        maxBatches: 10,
      });
      expect(deleted).toBe(2);
      expect(await countKeys(prisma, oldKey)).toBe(0);
      expect(await countKeys(prisma, midKey)).toBe(0);
      expect(await countKeys(prisma, freshKey)).toBe(1);
      expect(
        await cleanupExpiredIdempotencyKeys(prisma, { now, batchSize: 1, maxBatches: 10 }),
      ).toBe(0);

      // Bounded batches: two expired rows, one batch of one row per invocation.
      const batchOne = await createKey('b1', new Date(now.getTime() - hours(30)));
      const batchTwo = await createKey('b2', new Date(now.getTime() - hours(30)));
      expect(
        await cleanupExpiredIdempotencyKeys(prisma, { now, batchSize: 1, maxBatches: 1 }),
      ).toBe(1);
      expect(
        await cleanupExpiredIdempotencyKeys(prisma, { now, batchSize: 1, maxBatches: 1 }),
      ).toBe(1);
      expect(
        await cleanupExpiredIdempotencyKeys(prisma, { now, batchSize: 1, maxBatches: 1 }),
      ).toBe(0);
      expect(await countKeys(prisma, batchOne)).toBe(0);
      expect(await countKeys(prisma, batchTwo)).toBe(0);
      expect(await countKeys(prisma, freshKey)).toBe(1);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('cleanup skips an expired row locked by an in-flight replacement and never removes the new reservation', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const oldFingerprint = fingerprintFor(workspaceId, widgetId, { generation: 1 });
      const newFingerprint = fingerprintFor(workspaceId, widgetId, { generation: 2 });
      const now = new Date('2027-01-02T12:00:00.000Z');

      await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: oldFingerprint,
        now: new Date(now.getTime() - 48 * 60 * 60 * 1000),
        execute: async () => ({ statusCode: 201, responseBody: { generation: 1 } }),
      });

      let releaseReplacement!: () => void;
      const holdReplacement = new Promise<void>((resolve) => {
        releaseReplacement = resolve;
      });
      let replacementReserved!: () => void;
      const reserved = new Promise<void>((resolve) => {
        replacementReserved = resolve;
      });

      const replacement = executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: newFingerprint,
        now,
        execute: async () => {
          replacementReserved();
          await holdReplacement;
          return { statusCode: 201, responseBody: { generation: 2 } };
        },
      });
      await reserved;

      // The expired row is locked by the replacement's DELETE; SKIP LOCKED skips it.
      const cleaned = await cleanupExpiredIdempotencyKeys(prisma, { now });
      expect(cleaned).toBe(0);

      releaseReplacement();
      const result = await replacement;
      expect(result.outcome).toBe('executed');
      expect(await countKeys(prisma, scope)).toBe(1);
      const stored = await lookupIdempotencyRecord(prisma, {
        scope,
        requestFingerprint: newFingerprint,
        now: new Date(now.getTime() + 1_000),
      });
      expect(stored.classification).toBe('replay');
      expect(stored.record?.responseBody).toEqual({ generation: 2 });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('replacement proceeds when a concurrent cleanup deletes the expired row first', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const scope = makeScope(workspaceId);
      const endpoint = endpointFor(widgetId);
      const resolvedPath = resolvedPathFor(workspaceId, widgetId);
      const oldFingerprint = fingerprintFor(workspaceId, widgetId, { generation: 1 });
      const newFingerprint = fingerprintFor(workspaceId, widgetId, { generation: 2 });
      const now = new Date('2027-01-02T12:00:00.000Z');

      await executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: oldFingerprint,
        now: new Date(now.getTime() - 48 * 60 * 60 * 1000),
        execute: async () => ({ statusCode: 201, responseBody: { generation: 1 } }),
      });

      let releaseCleanup!: () => void;
      const holdCleanup = new Promise<void>((resolve) => {
        releaseCleanup = resolve;
      });
      let cleanupLocked!: () => void;
      const locked = new Promise<void>((resolve) => {
        cleanupLocked = resolve;
      });

      const cleanupTx = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          DELETE FROM idempotency_keys
          WHERE workspace_id = ${workspaceId}::uuid
            AND principal_id = ${scope.principalId}::uuid
            AND key = ${scope.key}
        `;
        cleanupLocked();
        await holdCleanup;
      });
      await locked;

      const replacement = executeIdempotently(prisma, {
        scope,
        endpoint,
        resolvedPath,
        requestFingerprint: newFingerprint,
        now,
        execute: async () => ({ statusCode: 201, responseBody: { generation: 2 } }),
      });
      expect(await isStillPending(replacement, 250)).toBe(true);

      releaseCleanup();
      await cleanupTx;
      const result = await replacement;
      expect(result.outcome).toBe('executed');
      expect(result.responseBody).toEqual({ generation: 2 });
      expect(await countKeys(prisma, scope)).toBe(1);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });
});
