import { randomUUID } from 'node:crypto';

import { afterAll, describe, expect, it } from 'vitest';

import {
  claimDueOutboxEvents,
  cleanupOutboxEvents,
  computeOutboxBackoffDelayMs,
  createDatabaseClient,
  enqueueOutboxEvent,
  markOutboxEventProcessed,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_RETENTION_MS,
  recordOutboxFailure,
  retryDeadLetteredOutboxEvent,
  toOutboxEventEnvelope,
  type DatabaseClient,
  type OutboxEventRow,
  type OutboxEventType,
  type SqlClient,
} from '../../src/index.js';
import {
  cleanupWorkspace,
  insertWidget,
  insertWorkspace,
  randomPrefixedId,
  TEST_DATABASE_URL,
} from './support.js';

const prisma = createDatabaseClient({ connectionString: TEST_DATABASE_URL });
const T0 = new Date('2027-01-02T10:00:00.000Z');
const SECONDS = 1000;
const MINUTES = 60 * SECONDS;
const HOURS = 60 * MINUTES;
const DAYS = 24 * HOURS;
const NEAR_ONE = 0.999999999;

afterAll(async () => {
  await prisma.$disconnect();
});

async function getOutboxRow(client: SqlClient, id: string): Promise<OutboxEventRow | null> {
  const rows = await client.$queryRaw<OutboxEventRow[]>`
    SELECT id, workspace_id AS "workspaceId", aggregate_type AS "aggregateType",
           aggregate_id AS "aggregateId", event_type AS "eventType", payload,
           created_at AS "createdAt", next_attempt_at AS "nextAttemptAt",
           processed_at AS "processedAt", dead_lettered_at AS "deadLetteredAt",
           attempts, last_error AS "lastError"
    FROM outbox_events
    WHERE id = ${id}::uuid
  `;
  return rows[0] ?? null;
}

function ids(rows: readonly OutboxEventRow[]): string[] {
  return rows.map((row) => row.id).sort();
}

async function enqueue(
  workspaceId: string,
  now: Date,
  eventType: OutboxEventType = 'widget.published',
  payload: Record<string, unknown> = { version: 1 },
): Promise<OutboxEventRow> {
  return enqueueOutboxEvent(prisma, {
    workspaceId,
    aggregateType: 'widget',
    aggregateId: randomUUID(),
    eventType,
    payload,
    now,
  });
}

/** Drives a row through claim + 10 recorded failures with deterministic minimum jitter. */
async function deadLetter(
  client: DatabaseClient,
  id: string,
  start: Date,
): Promise<OutboxEventRow> {
  let due = start;
  let row: OutboxEventRow | null = null;
  for (let attempt = 1; attempt <= OUTBOX_MAX_ATTEMPTS; attempt += 1) {
    const claimed = await claimDueOutboxEvents(client, { now: due, limit: 100 });
    expect(claimed.some((item) => item.id === id)).toBe(true);
    const outcome = await recordOutboxFailure(client, {
      id,
      errorMessage: `failure ${attempt}`,
      now: due,
      random: () => 0,
    });
    if (outcome.status === 'retry_scheduled') {
      due = outcome.event.nextAttemptAt;
      row = outcome.event;
    } else if (outcome.status === 'dead_lettered') {
      row = outcome.event;
    } else {
      throw new Error(`Unexpected failure outcome: ${outcome.status}`);
    }
  }
  if (row === null) {
    throw new Error('deadLetter did not produce a row');
  }
  return row;
}

describe('outbox writer and claim/lease primitive', () => {
  it('enqueues a due row with defaults and builds the §9.5 envelope', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const aggregateId = randomUUID();
      const row = await enqueueOutboxEvent(prisma, {
        workspaceId,
        aggregateType: 'widget',
        aggregateId,
        eventType: 'widget.published',
        payload: { version: 2, publicId: randomPrefixedId('wf_'), manifestHash: 'a'.repeat(64) },
        now: T0,
      });

      expect(row).toMatchObject({
        workspaceId,
        aggregateType: 'widget',
        aggregateId,
        eventType: 'widget.published',
        createdAt: T0,
        nextAttemptAt: T0,
        processedAt: null,
        deadLetteredAt: null,
        attempts: 0,
        lastError: null,
      });
      expect(row.payload).toEqual({
        version: 2,
        publicId: expect.any(String),
        manifestHash: 'a'.repeat(64),
      });

      const envelope = toOutboxEventEnvelope(row);
      expect(envelope).toEqual({
        id: row.id,
        type: 'widget.published',
        version: 1,
        occurredAt: T0.toISOString(),
        workspaceId,
        aggregateType: 'widget',
        aggregateId,
        payload: row.payload,
      });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('claims due rows in due order with a lease, excluding future/processed/dead-lettered rows', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const future = await enqueue(workspaceId, new Date(T0.getTime() + 30 * SECONDS));
      const processed = await enqueue(workspaceId, new Date(T0.getTime() - 20 * SECONDS));
      const dead = await enqueue(workspaceId, new Date(T0.getTime() - 25 * SECONDS));
      await markOutboxEventProcessed(prisma, {
        id: processed.id,
        now: new Date(T0.getTime() - 15 * SECONDS),
      });
      await prisma.$executeRaw`
        UPDATE outbox_events SET dead_lettered_at = ${new Date(T0.getTime() - 14 * SECONDS)}
        WHERE id = ${dead.id}::uuid
      `;
      const dueLast = await enqueue(workspaceId, new Date(T0.getTime() - 1 * SECONDS));
      const dueFirst = await enqueue(workspaceId, new Date(T0.getTime() - 10 * SECONDS));
      const dueSecond = await enqueue(workspaceId, new Date(T0.getTime() - 5 * SECONDS));

      const firstClaim = await claimDueOutboxEvents(prisma, {
        now: T0,
        limit: 2,
        leaseMs: 30 * SECONDS,
      });
      // Due order: dueFirst (-10s), dueSecond (-5s), dueLast (-1s). The limit picks the first two.
      expect(ids(firstClaim)).toEqual([dueFirst.id, dueSecond.id].sort());
      for (const row of firstClaim) {
        expect(row.nextAttemptAt).toEqual(new Date(T0.getTime() + 30 * SECONDS));
        expect(row.attempts).toBe(0);
        expect(row.processedAt).toBeNull();
        expect(row.deadLetteredAt).toBeNull();
      }

      const secondClaim = await claimDueOutboxEvents(prisma, {
        now: T0,
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(ids(secondClaim)).toEqual([dueLast.id]);

      const duringLease = await claimDueOutboxEvents(prisma, {
        now: new Date(T0.getTime() + 30 * SECONDS - 1),
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(duringLease).toEqual([]);

      const afterLease = await claimDueOutboxEvents(prisma, {
        now: new Date(T0.getTime() + 30 * SECONDS),
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      const allDue = [dueFirst.id, dueSecond.id, dueLast.id, future.id].sort();
      expect(ids(afterLease)).toEqual(allDue);

      // After that second lease expires every due row is claimable again, and the
      // processed / dead-lettered rows are still excluded.
      const laterClaim = await claimDueOutboxEvents(prisma, {
        now: new Date(T0.getTime() + 60 * SECONDS + 1),
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(ids(laterClaim)).toEqual(allDue);
      expect(ids(laterClaim)).not.toContain(processed.id);
      expect(ids(laterClaim)).not.toContain(dead.id);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('skips rows locked by another transaction (FOR UPDATE SKIP LOCKED) without blocking', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const locked = await enqueue(workspaceId, new Date(T0.getTime() - 30 * SECONDS));
      const freeA = await enqueue(workspaceId, new Date(T0.getTime() - 20 * SECONDS));
      const freeB = await enqueue(workspaceId, new Date(T0.getTime() - 10 * SECONDS));

      let releaseHolder!: () => void;
      const hold = new Promise<void>((resolve) => {
        releaseHolder = resolve;
      });
      let holderLocked!: () => void;
      const lockedSignal = new Promise<void>((resolve) => {
        holderLocked = resolve;
      });
      const holder = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM outbox_events WHERE id = ${locked.id}::uuid FOR UPDATE`;
        holderLocked();
        await hold;
      });
      await lockedSignal;

      const claimed = await claimDueOutboxEvents(prisma, {
        now: T0,
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(ids(claimed)).toEqual([freeA.id, freeB.id].sort());

      releaseHolder();
      await holder;

      const afterRelease = await claimDueOutboxEvents(prisma, {
        now: T0,
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(ids(afterRelease)).toEqual([locked.id]);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('marks a claimed event processed once and excludes it from later claims', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const row = await enqueue(workspaceId, T0);
      const [claimed] = await claimDueOutboxEvents(prisma, {
        now: T0,
        limit: 1,
        leaseMs: 30 * SECONDS,
      });
      expect(claimed?.id).toBe(row.id);

      const processedAt = new Date(T0.getTime() + 2 * SECONDS);
      const marked = await markOutboxEventProcessed(prisma, { id: row.id, now: processedAt });
      expect(marked?.processedAt).toEqual(processedAt);
      expect(marked?.attempts).toBe(0);
      expect(marked?.deadLetteredAt).toBeNull();

      expect(
        await markOutboxEventProcessed(prisma, {
          id: row.id,
          now: new Date(T0.getTime() + 3 * SECONDS),
        }),
      ).toBeNull();

      const future = await claimDueOutboxEvents(prisma, {
        now: new Date(T0.getTime() + 24 * HOURS),
        limit: 10,
      });
      expect(future).toEqual([]);

      const failureOnProcessed = await recordOutboxFailure(prisma, {
        id: row.id,
        errorMessage: 'late failure',
        now: T0,
      });
      expect(failureOnProcessed.status).toBe('not_claimable');
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });
});

describe('outbox retry, dead-letter, manual retry, and cleanup', () => {
  it('schedules jittered exponential backoff on failures and dead-letters at the 10th attempt', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const row = await enqueue(workspaceId, T0);
      let due = T0;

      for (let attempt = 1; attempt < OUTBOX_MAX_ATTEMPTS; attempt += 1) {
        const claimed = await claimDueOutboxEvents(prisma, { now: due, limit: 1 });
        expect(claimed.map((item) => item.id)).toEqual([row.id]);

        const outcome = await recordOutboxFailure(prisma, {
          id: row.id,
          errorMessage: `  failure ${attempt}  `,
          now: due,
          random: () => 0,
        });
        expect(outcome.status).toBe('retry_scheduled');
        if (outcome.status !== 'retry_scheduled') {
          throw new Error('expected retry_scheduled');
        }
        const expectedDelay = computeOutboxBackoffDelayMs(attempt, () => 0);
        expect(outcome.delayMs).toBe(expectedDelay);
        expect(outcome.event.attempts).toBe(attempt);
        expect(outcome.event.lastError).toBe(`failure ${attempt}`);
        expect(outcome.event.deadLetteredAt).toBeNull();
        expect(outcome.event.nextAttemptAt).toEqual(new Date(due.getTime() + expectedDelay));

        const notYet = await claimDueOutboxEvents(prisma, {
          now: new Date(outcome.event.nextAttemptAt.getTime() - 1),
          limit: 1,
        });
        expect(notYet).toEqual([]);

        due = outcome.event.nextAttemptAt;
      }

      const dueForTenth = await claimDueOutboxEvents(prisma, { now: due, limit: 1 });
      expect(dueForTenth.map((item) => item.id)).toEqual([row.id]);

      const tenth = await recordOutboxFailure(prisma, {
        id: row.id,
        errorMessage: 'final failure',
        now: due,
        random: () => 0,
      });
      expect(tenth.status).toBe('dead_lettered');
      if (tenth.status !== 'dead_lettered') {
        throw new Error('expected dead_lettered');
      }
      expect(tenth.event.attempts).toBe(10);
      expect(tenth.event.lastError).toBe('final failure');
      expect(tenth.event.deadLetteredAt).toEqual(due);
      expect(tenth.event.processedAt).toBeNull();

      const afterDeadLetter = await claimDueOutboxEvents(prisma, {
        now: new Date(due.getTime() + 365 * DAYS),
        limit: 10,
      });
      expect(afterDeadLetter).toEqual([]);

      const again = await recordOutboxFailure(prisma, {
        id: row.id,
        errorMessage: 'after dead letter',
        now: due,
      });
      expect(again.status).toBe('not_claimable');
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('uses the configured jitter and sanitizes failure messages', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const jittered = await enqueue(workspaceId, T0);
      await claimDueOutboxEvents(prisma, { now: T0, limit: 10 });
      const upper = await recordOutboxFailure(prisma, {
        id: jittered.id,
        errorMessage: 'x'.repeat(3000),
        now: T0,
        random: () => NEAR_ONE,
      });
      expect(upper.status).toBe('retry_scheduled');
      if (upper.status === 'retry_scheduled') {
        expect(upper.delayMs).toBe(computeOutboxBackoffDelayMs(1, () => NEAR_ONE));
        expect(upper.delayMs).toBe(5_000);
        expect(upper.event.lastError).toHaveLength(2000);
        expect(upper.event.lastError?.endsWith('...')).toBe(true);
      }

      const blank = await enqueue(workspaceId, T0);
      await claimDueOutboxEvents(prisma, { now: T0, limit: 10 });
      const blankOutcome = await recordOutboxFailure(prisma, {
        id: blank.id,
        errorMessage: '   ',
        now: T0,
        random: () => 0,
      });
      expect(blankOutcome.status).toBe('retry_scheduled');
      if (blankOutcome.status === 'retry_scheduled') {
        expect(blankOutcome.event.lastError).toBe('Unknown outbox processing error');
      }

      const missing = await recordOutboxFailure(prisma, {
        id: randomUUID(),
        errorMessage: 'no such row',
        now: T0,
      });
      expect(missing).toEqual({ status: 'not_found', event: null });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('manual retry clears dead-letter state, resets attempts, and makes the row due again', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const row = await enqueue(workspaceId, T0);
      const dead = await deadLetter(prisma, row.id, T0);
      expect(dead.deadLetteredAt).not.toBeNull();
      expect(dead.attempts).toBe(10);

      const retryAt = new Date(T0.getTime() + 2 * HOURS);
      const retried = await retryDeadLetteredOutboxEvent(prisma, { id: row.id, now: retryAt });
      expect(retried).toMatchObject({
        id: row.id,
        attempts: 0,
        deadLetteredAt: null,
        lastError: null,
        processedAt: null,
        nextAttemptAt: retryAt,
      });

      // Not dead-lettered anymore: a second manual retry is a no-op.
      expect(
        await retryDeadLetteredOutboxEvent(prisma, {
          id: row.id,
          now: new Date(retryAt.getTime() + 1_000),
        }),
      ).toBeNull();

      const claimed = await claimDueOutboxEvents(prisma, { now: retryAt, limit: 10 });
      expect(claimed.map((item) => item.id)).toEqual([row.id]);
      const processed = await markOutboxEventProcessed(prisma, {
        id: row.id,
        now: new Date(retryAt.getTime() + 500),
      });
      expect(processed?.processedAt).not.toBeNull();

      // A processed row cannot be manually retried; an unknown id returns null.
      expect(
        await retryDeadLetteredOutboxEvent(prisma, {
          id: row.id,
          now: new Date(retryAt.getTime() + 1_000),
        }),
      ).toBeNull();
      expect(
        await retryDeadLetteredOutboxEvent(prisma, { id: randomUUID(), now: retryAt }),
      ).toBeNull();
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('cleanup removes only processed/dead-lettered rows older than 30 days in bounded batches', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      expect(OUTBOX_RETENTION_MS).toBe(30 * DAYS);
      const oldTerminal = new Date(T0.getTime() - 31 * DAYS);
      const recentTerminal = new Date(T0.getTime() - 29 * DAYS);

      const processedOld = await enqueue(workspaceId, new Date(oldTerminal.getTime() - HOURS));
      await claimDueOutboxEvents(prisma, {
        now: new Date(oldTerminal.getTime() - HOURS),
        limit: 100,
      });
      await markOutboxEventProcessed(prisma, { id: processedOld.id, now: oldTerminal });

      const processedRecent = await enqueue(
        workspaceId,
        new Date(recentTerminal.getTime() - HOURS),
      );
      await claimDueOutboxEvents(prisma, {
        now: new Date(recentTerminal.getTime() - HOURS),
        limit: 100,
      });
      await markOutboxEventProcessed(prisma, { id: processedRecent.id, now: recentTerminal });

      const deadOld = await enqueue(workspaceId, new Date(oldTerminal.getTime() - 3 * HOURS));
      await deadLetter(prisma, deadOld.id, new Date(oldTerminal.getTime() - 3 * HOURS));

      const deadRecent = await enqueue(workspaceId, new Date(recentTerminal.getTime() - 3 * HOURS));
      await deadLetter(prisma, deadRecent.id, new Date(recentTerminal.getTime() - 3 * HOURS));

      // Very old but still unprocessed: never deleted by retention cleanup.
      const unprocessedOld = await enqueue(workspaceId, new Date(T0.getTime() - 40 * DAYS));

      // One batch of one row per invocation bounds the work.
      expect(await cleanupOutboxEvents(prisma, { now: T0, batchSize: 1, maxBatches: 1 })).toBe(1);
      expect(await cleanupOutboxEvents(prisma, { now: T0, batchSize: 1, maxBatches: 10 })).toBe(1);
      expect(await cleanupOutboxEvents(prisma, { now: T0, batchSize: 1, maxBatches: 10 })).toBe(0);

      expect(await getOutboxRow(prisma, processedOld.id)).toBeNull();
      expect(await getOutboxRow(prisma, deadOld.id)).toBeNull();
      expect(await getOutboxRow(prisma, processedRecent.id)).not.toBeNull();
      expect(await getOutboxRow(prisma, deadRecent.id)).not.toBeNull();
      expect(await getOutboxRow(prisma, unprocessedOld.id)).not.toBeNull();
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });
});

describe('outbox duplicate delivery and order-insensitivity contract', () => {
  it('delivers the same current-state invalidation regardless of order or duplicate delivery', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const firstPublicId = randomPrefixedId('wf_');
      const rotatedPublicId = randomPrefixedId('wf_');
      const widgetId = await insertWidget(prisma, {
        workspaceId,
        publicId: firstPublicId,
      });

      // Simulated rotation: update the current row and emit the outbox hint atomically.
      const rotatedEvent = await enqueueOutboxEvent(prisma, {
        workspaceId,
        aggregateType: 'widget',
        aggregateId: widgetId,
        eventType: 'widget.public_id_rotated',
        payload: { oldPublicId: firstPublicId, newPublicId: rotatedPublicId },
        now: new Date(T0.getTime() - 2 * SECONDS),
      });
      await prisma.$executeRaw`
        UPDATE widgets SET public_id = ${rotatedPublicId} WHERE id = ${widgetId}::uuid
      `;
      const publishedEvent = await enqueueOutboxEvent(prisma, {
        workspaceId,
        aggregateType: 'widget',
        aggregateId: widgetId,
        eventType: 'widget.published',
        payload: { version: 1, publicId: rotatedPublicId },
        now: new Date(T0.getTime() - 1 * SECONDS),
      });

      const claimed = await claimDueOutboxEvents(prisma, {
        now: T0,
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(ids(claimed)).toEqual([publishedEvent.id, rotatedEvent.id].sort());

      type SimulatedConsumerResult = {
        readonly purgeTags: string[];
        readonly effectivePointerPublicId: string;
      };

      // Consumers treat events as order-insensitive invalidation hints: they read the
      // current widget state (never apply deltas) and deduplicate by event.id.
      const runConsumer = async (
        delivery: readonly OutboxEventRow[],
      ): Promise<SimulatedConsumerResult> => {
        const purgeTags = new Set<string>();
        const seenEventIds = new Set<string>();
        for (const event of delivery) {
          if (seenEventIds.has(event.id)) {
            continue;
          }
          seenEventIds.add(event.id);
          const widgetRows = await prisma.$queryRaw<{ publicId: string }[]>`
            SELECT public_id AS "publicId" FROM widgets WHERE id = ${widgetId}::uuid
          `;
          const currentPublicId = widgetRows[0]?.publicId;
          if (currentPublicId === undefined) {
            throw new Error('widget missing in consumer test');
          }
          purgeTags.add(`wf-widget:${currentPublicId}`);
          if (event.eventType === 'widget.public_id_rotated') {
            const payload = event.payload as Record<string, unknown>;
            purgeTags.add(`wf-widget:${String(payload.oldPublicId)}`);
            purgeTags.add(`wf-widget:${String(payload.newPublicId)}`);
          }
        }
        const widgetRows = await prisma.$queryRaw<{ publicId: string }[]>`
          SELECT public_id AS "publicId" FROM widgets WHERE id = ${widgetId}::uuid
        `;
        return {
          purgeTags: [...purgeTags].sort(),
          effectivePointerPublicId: widgetRows[0]?.publicId ?? '',
        };
      };

      const rotated = claimed.find((row) => row.eventType === 'widget.public_id_rotated');
      const published = claimed.find((row) => row.eventType === 'widget.published');
      if (rotated === undefined || published === undefined) {
        throw new Error('expected both outbox events');
      }

      expect(rotated.payload).toEqual({
        oldPublicId: firstPublicId,
        newPublicId: rotatedPublicId,
      });

      const forward = await runConsumer([published, rotated]);
      const reverse = await runConsumer([rotated, published]);
      const duplicated = await runConsumer([rotated, published, rotated, published]);

      expect(forward).toEqual(reverse);
      expect(duplicated).toEqual(forward);
      expect(forward.effectivePointerPublicId).toBe(rotatedPublicId);
      expect(forward.purgeTags).toEqual(
        [`wf-widget:${firstPublicId}`, `wf-widget:${rotatedPublicId}`].sort(),
      );

      // Marking processed is idempotent under duplicate delivery attempts.
      for (const event of claimed) {
        const firstMark = await markOutboxEventProcessed(prisma, { id: event.id, now: T0 });
        expect(firstMark?.processedAt).toEqual(T0);
        const duplicateMark = await markOutboxEventProcessed(prisma, {
          id: event.id,
          now: new Date(T0.getTime() + 1_000),
        });
        expect(duplicateMark).toBeNull();
      }
      expect(
        await claimDueOutboxEvents(prisma, {
          now: new Date(T0.getTime() + DAYS),
          limit: 10,
        }),
      ).toEqual([]);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });
});
