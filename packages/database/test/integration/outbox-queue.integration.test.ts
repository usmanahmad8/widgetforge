import { randomUUID } from 'node:crypto';

import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { afterAll, describe, expect, it } from 'vitest';

import {
  createDatabaseClient,
  enqueueOutboxEvent,
  markOutboxEventProcessed,
  toOutboxEventEnvelope,
  type OutboxEventEnvelope,
} from '../../src/index.js';
import {
  OUTBOX_QUEUE_NAME,
  enqueueOutboxEvent as enqueueOutboxJob,
  outboxQueueJobOptions,
  sweepOutboxToQueue,
  toOutboxQueueJob,
} from '../../src/outbox-queue.js';
import {
  cleanupWorkspace,
  insertWorkspace,
  requireRedisUrl,
  TEST_DATABASE_URL,
} from './support.js';

const prisma = createDatabaseClient({ connectionString: TEST_DATABASE_URL });
const T0 = new Date('2027-01-02T10:00:00.000Z');
const SECONDS = 1000;

afterAll(async () => {
  await prisma.$disconnect();
});

function connectionFromRedisUrl(raw: string): ConnectionOptions {
  const url = new URL(raw);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use redis:// or rediss://.');
  }
  const dbPath = url.pathname.replace(/^\//, '');
  const connection: Record<string, unknown> = {
    host: url.hostname,
    port: url.port.length > 0 ? Number(url.port) : 6379,
    db: dbPath.length > 0 ? Number(dbPath) : 0,
    maxRetriesPerRequest: null,
  };
  if (url.username.length > 0) {
    connection.username = decodeURIComponent(url.username);
  }
  if (url.password.length > 0) {
    connection.password = decodeURIComponent(url.password);
  }
  if (url.protocol === 'rediss:') {
    connection.tls = {};
  }
  return connection as ConnectionOptions;
}

const redisConnection = connectionFromRedisUrl(requireRedisUrl());

async function activeQueueJobs(queue: Queue): Promise<Job[]> {
  return queue.getJobs(['waiting', 'prioritized', 'delayed', 'active']);
}

describe('outbox BullMQ queue bridge (real Redis)', () => {
  it('uses jobId = outbox.id, deduplicates pending enqueues, and a worker marks rows processed', async () => {
    expect(OUTBOX_QUEUE_NAME).toBe('widgetforge-outbox');
    const workspaceId = await insertWorkspace(prisma);
    const queueName = `wf-outbox-test-${randomUUID()}`;
    const queue = new Queue(queueName, { connection: redisConnection });
    let worker: Worker | undefined;

    try {
      const published = await enqueueOutboxEvent(prisma, {
        workspaceId,
        aggregateType: 'widget',
        aggregateId: randomUUID(),
        eventType: 'widget.published',
        payload: { version: 1, publicId: 'wf_AAAAAAAAAAAAAAAAAAAAAAAAAA' },
        now: T0,
      });
      const unpublished = await enqueueOutboxEvent(prisma, {
        workspaceId,
        aggregateType: 'widget',
        aggregateId: randomUUID(),
        eventType: 'widget.unpublished',
        payload: { version: 1 },
        now: T0,
      });

      expect(outboxQueueJobOptions(published.id).jobId).toBe(published.id);
      expect(toOutboxQueueJob(published).opts.jobId).toBe(published.id);

      const claimed = await sweepOutboxToQueue({
        client: prisma,
        queue,
        now: T0,
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(claimed.map((row) => row.id).sort()).toEqual([published.id, unpublished.id].sort());

      const jobA = await queue.getJob(published.id);
      expect(jobA?.id).toBe(published.id);
      expect(jobA?.name).toBe('widget.published');
      expect(jobA?.data).toEqual(toOutboxEventEnvelope(published));
      const jobB = await queue.getJob(unpublished.id);
      expect(jobB?.id).toBe(unpublished.id);
      expect(jobB?.name).toBe('widget.unpublished');

      // A duplicate enqueue (direct enqueue + sweeper race) is deduplicated by jobId.
      await enqueueOutboxJob(queue, published);
      const pending = await activeQueueJobs(queue);
      expect(pending).toHaveLength(2);
      expect(pending.filter((job) => job.id === published.id)).toHaveLength(1);

      // Rows are leased, so a second sweep at the same time claims nothing and adds no jobs.
      const secondSweep = await sweepOutboxToQueue({
        client: prisma,
        queue,
        now: T0,
        limit: 10,
        leaseMs: 30 * SECONDS,
      });
      expect(secondSweep).toEqual([]);
      expect(await activeQueueJobs(queue)).toHaveLength(2);

      const received: OutboxEventEnvelope[] = [];
      let resolveProcessed!: () => void;
      let rejectProcessed!: (error: unknown) => void;
      const bothProcessed = new Promise<void>((resolve, reject) => {
        resolveProcessed = resolve;
        rejectProcessed = reject;
      });

      worker = new Worker(
        queueName,
        async (job: Job<OutboxEventEnvelope>) => {
          received.push(job.data);
          const marked = await markOutboxEventProcessed(prisma, {
            id: job.data.id,
            now: new Date(T0.getTime() + 60 * SECONDS),
          });
          if (marked === null) {
            throw new Error('outbox row was not claimable when the worker completed it');
          }
          if (received.length === 2) {
            resolveProcessed();
          }
          return { processedId: job.data.id };
        },
        { connection: redisConnection, concurrency: 1 },
      );
      worker.on('failed', (_job, error) => {
        rejectProcessed(error);
      });

      await bothProcessed;
      expect(received.map((event) => event.id).sort()).toEqual(
        [published.id, unpublished.id].sort(),
      );
      for (const event of received) {
        expect(event.version).toBe(1);
        expect(event.workspaceId).toBe(workspaceId);
        expect(event.occurredAt).toBe(T0.toISOString());
      }

      const rows = await prisma.$queryRaw<{ id: string; processedAt: Date | null }[]>`
        SELECT id, processed_at AS "processedAt"
        FROM outbox_events
        WHERE workspace_id = ${workspaceId}::uuid
      `;
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.processedAt).not.toBeNull();
      }

      // Processed rows are never swept again.
      expect(
        await sweepOutboxToQueue({
          client: prisma,
          queue,
          now: new Date(T0.getTime() + 120 * SECONDS),
          limit: 10,
        }),
      ).toEqual([]);
    } finally {
      if (worker !== undefined) {
        await worker.close();
      }
      await queue.obliterate({ force: true }).catch(() => undefined);
      await queue.close();
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('partitions due rows across concurrent sweeps and reuses jobId after lease expiry', async () => {
    const workspaceId = await insertWorkspace(prisma);
    const queueName = `wf-outbox-test-${randomUUID()}`;
    const queue = new Queue(queueName, { connection: redisConnection });

    try {
      const rows = [];
      for (let index = 0; index < 12; index += 1) {
        rows.push(
          await enqueueOutboxEvent(prisma, {
            workspaceId,
            aggregateType: 'widget',
            aggregateId: randomUUID(),
            eventType: 'widget.published',
            payload: { version: index + 1 },
            now: T0,
          }),
        );
      }

      const sweeps = await Promise.all([
        sweepOutboxToQueue({ client: prisma, queue, now: T0, limit: 5, leaseMs: 30 * SECONDS }),
        sweepOutboxToQueue({ client: prisma, queue, now: T0, limit: 5, leaseMs: 30 * SECONDS }),
        sweepOutboxToQueue({ client: prisma, queue, now: T0, limit: 5, leaseMs: 30 * SECONDS }),
      ]);
      const claimedIds = sweeps.flat().map((row) => row.id);
      expect(claimedIds).toHaveLength(12);
      expect(new Set(claimedIds).size).toBe(12);
      expect(claimedIds.sort()).toEqual(rows.map((row) => row.id).sort());

      const jobs = await activeQueueJobs(queue);
      expect(jobs).toHaveLength(12);
      expect(jobs.map((job) => job.id).sort()).toEqual(rows.map((row) => row.id).sort());

      const leased = await prisma.$queryRaw<{ id: string; nextAttemptAt: Date }[]>`
        SELECT id, next_attempt_at AS "nextAttemptAt"
        FROM outbox_events
        WHERE workspace_id = ${workspaceId}::uuid
      `;
      expect(leased).toHaveLength(12);
      for (const row of leased) {
        expect(row.nextAttemptAt).toEqual(new Date(T0.getTime() + 30 * SECONDS));
      }

      // No row is due while the lease is active.
      expect(
        await sweepOutboxToQueue({
          client: prisma,
          queue,
          now: new Date(T0.getTime() + 30 * SECONDS - 1),
          limit: 100,
        }),
      ).toEqual([]);

      // After the lease expires the still-pending rows are claimed and re-enqueued with
      // the same jobIds; BullMQ keeps one pending job per outbox event.
      const afterLease = await sweepOutboxToQueue({
        client: prisma,
        queue,
        now: new Date(T0.getTime() + 30 * SECONDS + 1),
        limit: 100,
        leaseMs: 30 * SECONDS,
      });
      expect(afterLease).toHaveLength(12);
      expect((await activeQueueJobs(queue)).length).toBe(12);
    } finally {
      await queue.obliterate({ force: true }).catch(() => undefined);
      await queue.close();
      await cleanupWorkspace(prisma, workspaceId);
    }
  });
});
