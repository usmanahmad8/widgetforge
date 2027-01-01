import type { JobsOptions, Queue } from 'bullmq';

import {
  claimDueOutboxEvents,
  toOutboxEventEnvelope,
  type OutboxEventEnvelope,
  type OutboxEventRow,
} from './outbox.js';
import { assertValidDate, type DatabaseClient } from './sql.js';

/** BullMQ queue name for outbox effects (apps/worker will consume it in a later phase). */
export const OUTBOX_QUEUE_NAME = 'widgetforge-outbox';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OutboxQueueJob {
  readonly name: string;
  readonly data: OutboxEventEnvelope;
  readonly opts: JobsOptions;
}

/**
 * BullMQ job options for an outbox event. `jobId` is exactly the outbox row ID so a direct
 * enqueue and a sweeper enqueue for the same event deduplicate in Redis while the job is
 * pending. BullMQ performs one delivery attempt; retries are scheduled by the outbox row's
 * `next_attempt_at` (the job is removed after completion/failure so the ID can be reused on
 * the next scheduled attempt).
 */
export function outboxQueueJobOptions(eventId: string): JobsOptions {
  if (!UUID_PATTERN.test(eventId)) {
    throw new RangeError('Outbox event id must be a UUID to be used as the BullMQ jobId.');
  }
  return {
    jobId: eventId,
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
  };
}

/** Builds the BullMQ `add(name, data, opts)` arguments for an outbox row. */
export function toOutboxQueueJob(row: OutboxEventRow): OutboxQueueJob {
  return {
    name: row.eventType,
    data: toOutboxEventEnvelope(row),
    opts: outboxQueueJobOptions(row.id),
  };
}

/**
 * Enqueues one outbox row on the BullMQ queue using `jobId = row.id`. Adding the same
 * event again while its job is still pending is ignored by BullMQ (dedupe).
 */
export async function enqueueOutboxEvent(queue: Queue, row: OutboxEventRow): Promise<void> {
  const job = toOutboxQueueJob(row);
  await queue.add(job.name, job.data, job.opts);
}

export interface SweepOutboxToQueueInput {
  readonly client: DatabaseClient;
  readonly queue: Queue;
  readonly now?: Date;
  readonly limit?: number;
  readonly leaseMs?: number;
}

/**
 * Claims due outbox rows in PostgreSQL (lease via `next_attempt_at`) and enqueues each on
 * the BullMQ queue with `jobId = row.id`. Concurrent sweeps partition rows through
 * `FOR UPDATE SKIP LOCKED`; a row enqueued twice deduplicates by `jobId`. If enqueueing
 * fails after claiming, the row stays leased until the lease expires and is retried then.
 */
export async function sweepOutboxToQueue(
  input: SweepOutboxToQueueInput,
): Promise<OutboxEventRow[]> {
  const now = input.now ?? new Date();
  assertValidDate(now, 'now');
  const claimed = await claimDueOutboxEvents(input.client, {
    now,
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.leaseMs !== undefined ? { leaseMs: input.leaseMs } : {}),
  });
  for (const row of claimed) {
    await enqueueOutboxEvent(input.queue, row);
  }
  return claimed;
}
