import { randomUUID } from 'node:crypto';

import {
  assertNonEmptyTrimmed,
  assertPositiveInteger,
  assertValidDate,
  isPlainObject,
  serializeJsonb,
  type DatabaseClient,
  type SqlClient,
} from './sql.js';

/** Outbox event types allowed by the baseline `outbox_events_event_type_check`. */
export const OUTBOX_EVENT_TYPES = [
  'widget.published',
  'widget.rolled_back',
  'widget.unpublished',
  'widget.deleted',
  'widget.restored',
  'widget.public_id_rotated',
  'widget.embed_domains_updated',
] as const;

export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

/** Envelope contract version carried in queued job data (design §9.5). */
export const OUTBOX_ENVELOPE_VERSION = 1;

/** A row is dead-lettered after this many recorded failed attempts. */
export const OUTBOX_MAX_ATTEMPTS = 10;

/** Default claim lease: matches the 30 s outbox job timeout; next_attempt_at = now + lease. */
export const OUTBOX_LEASE_MS = 30_000;

/** Retry backoff: 5 s base, doubling per failed attempt, capped at 15 min, equal jitter. */
export const OUTBOX_BACKOFF_BASE_MS = 5_000;
export const OUTBOX_BACKOFF_MAX_MS = 15 * 60 * 1000;

/** Processed and dead-lettered rows are retained for 30 days before cleanup. */
export const OUTBOX_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** `last_error` is truncated to this many characters (including ellipsis). */
export const OUTBOX_LAST_ERROR_MAX_LENGTH = 2000;

export interface OutboxEventRow {
  readonly id: string;
  readonly workspaceId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: OutboxEventType;
  readonly payload: unknown;
  readonly createdAt: Date;
  readonly nextAttemptAt: Date;
  readonly processedAt: Date | null;
  readonly deadLetteredAt: Date | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

/** Event envelope delivered to consumers/queues (design §9.5). */
export interface OutboxEventEnvelope {
  readonly id: string;
  readonly type: OutboxEventType;
  readonly version: typeof OUTBOX_ENVELOPE_VERSION;
  readonly occurredAt: string;
  readonly workspaceId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload: unknown;
}

export function isOutboxEventType(value: string): value is OutboxEventType {
  return (OUTBOX_EVENT_TYPES as readonly string[]).includes(value);
}

/**
 * Jittered exponential backoff delay for the given failed-attempt number (1-based):
 * `raw = min(15 min, 5 s * 2^(attempts - 1))`, then equal jitter in `[ceil(raw/2), raw]`.
 * `random` must return a number in `[0, 1)` (defaults to `Math.random`).
 */
export function computeOutboxBackoffDelayMs(
  attempts: number,
  random: () => number = Math.random,
): number {
  assertPositiveInteger(attempts, 'attempts');
  const jitter = random();
  if (typeof jitter !== 'number' || !Number.isFinite(jitter) || jitter < 0 || jitter >= 1) {
    throw new RangeError('random() must return a number in [0, 1).');
  }
  const exponential = OUTBOX_BACKOFF_BASE_MS * 2 ** (attempts - 1);
  const raw = Math.min(OUTBOX_BACKOFF_MAX_MS, exponential);
  const lower = Math.ceil(raw / 2);
  const span = raw - lower;
  return lower + Math.round(jitter * span);
}

export interface EnqueueOutboxEventInput {
  readonly id?: string;
  readonly workspaceId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: OutboxEventType;
  /** Safe IDs/versions/hashes only; never full configs or secrets. */
  readonly payload: Record<string, unknown>;
  readonly now?: Date;
}

/**
 * Inserts a due outbox row inside the caller's transaction (normally the same transaction
 * as the state change and audit log). `eventType` is checked against the allowlist before
 * SQL; the database enforces the same list and a JSON-object payload.
 */
export async function enqueueOutboxEvent(
  client: SqlClient,
  input: EnqueueOutboxEventInput,
): Promise<OutboxEventRow> {
  if (!isOutboxEventType(input.eventType)) {
    throw new RangeError(`Unsupported outbox event type: ${String(input.eventType)}`);
  }
  assertNonEmptyTrimmed(input.workspaceId, 'workspaceId');
  assertNonEmptyTrimmed(input.aggregateType, 'aggregateType', 64);
  assertNonEmptyTrimmed(input.aggregateId, 'aggregateId');
  if (!isPlainObject(input.payload)) {
    throw new TypeError('Outbox event payload must be a JSON object.');
  }
  const now = input.now ?? new Date();
  assertValidDate(now, 'now');
  const id = input.id ?? randomUUID();
  const payloadJson = serializeJsonb(input.payload, 'Outbox event payload');

  const rows = await client.$queryRaw<OutboxEventRow[]>`
    INSERT INTO outbox_events (
      id, workspace_id, aggregate_type, aggregate_id, event_type, payload,
      created_at, next_attempt_at
    )
    VALUES (
      ${id}::uuid,
      ${input.workspaceId}::uuid,
      ${input.aggregateType},
      ${input.aggregateId}::uuid,
      ${input.eventType},
      ${payloadJson}::jsonb,
      ${now},
      ${now}
    )
    RETURNING id, workspace_id AS "workspaceId", aggregate_type AS "aggregateType",
              aggregate_id AS "aggregateId", event_type AS "eventType", payload,
              created_at AS "createdAt", next_attempt_at AS "nextAttemptAt",
              processed_at AS "processedAt", dead_lettered_at AS "deadLetteredAt",
              attempts, last_error AS "lastError"
  `;
  const row = rows[0];
  if (row === undefined) {
    throw new Error('Outbox event insert returned no row.');
  }
  return row;
}

/** Builds the §9.5 event envelope for a claimed/loaded outbox row. */
export function toOutboxEventEnvelope(row: OutboxEventRow): OutboxEventEnvelope {
  if (!isOutboxEventType(row.eventType)) {
    throw new RangeError(`Unsupported outbox event type: ${String(row.eventType)}`);
  }
  return {
    id: row.id,
    type: row.eventType,
    version: OUTBOX_ENVELOPE_VERSION,
    occurredAt: row.createdAt.toISOString(),
    workspaceId: row.workspaceId,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    payload: row.payload,
  };
}

export interface ClaimDueOutboxEventsInput {
  readonly now: Date;
  /** Maximum rows claimed in one call. Defaults to 10, maximum 1000. */
  readonly limit?: number;
  /** Lease duration in milliseconds; claimed rows get next_attempt_at = now + leaseMs. */
  readonly leaseMs?: number;
}

/**
 * Claims due rows (`next_attempt_at <= now`, not processed, not dead-lettered) in batches
 * with `FOR UPDATE SKIP LOCKED` (served by the partial claim index) and leases them by
 * setting `next_attempt_at = now + leaseMs`. A worker crash lets the lease expire and the
 * row becomes claimable again. Returned rows are ordered by `(created_at, id)`.
 */
export async function claimDueOutboxEvents(
  client: SqlClient,
  input: ClaimDueOutboxEventsInput,
): Promise<OutboxEventRow[]> {
  assertValidDate(input.now, 'now');
  const limit = input.limit ?? 10;
  const leaseMs = input.leaseMs ?? OUTBOX_LEASE_MS;
  assertPositiveInteger(limit, 'limit');
  if (limit > 1000) {
    throw new RangeError('limit must be at most 1000.');
  }
  assertPositiveInteger(leaseMs, 'leaseMs');
  const leaseUntil = new Date(input.now.getTime() + leaseMs);

  const rows = await client.$queryRaw<OutboxEventRow[]>`
    WITH due AS (
      SELECT id
      FROM outbox_events
      WHERE processed_at IS NULL
        AND dead_lettered_at IS NULL
        AND next_attempt_at <= ${input.now}
      ORDER BY next_attempt_at ASC, id ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    ),
    updated AS (
      UPDATE outbox_events AS o
      SET next_attempt_at = ${leaseUntil}
      FROM due
      WHERE o.id = due.id
      RETURNING o.id, o.workspace_id AS "workspaceId", o.aggregate_type AS "aggregateType",
                o.aggregate_id AS "aggregateId", o.event_type AS "eventType", o.payload,
                o.created_at AS "createdAt", o.next_attempt_at AS "nextAttemptAt",
                o.processed_at AS "processedAt", o.dead_lettered_at AS "deadLetteredAt",
                o.attempts, o.last_error AS "lastError"
    )
    SELECT * FROM updated
    ORDER BY "createdAt" ASC, id ASC
  `;
  return rows;
}

export interface MarkOutboxEventProcessedInput {
  readonly id: string;
  readonly now: Date;
}

/**
 * Marks a claimed event processed (`processed_at = now`). Returns the updated row, or
 * `null` when the row is unknown, already processed, or dead-lettered. Success does not
 * clear `last_error` (it records the last observed failure for debugging).
 */
export async function markOutboxEventProcessed(
  client: SqlClient,
  input: MarkOutboxEventProcessedInput,
): Promise<OutboxEventRow | null> {
  assertNonEmptyTrimmed(input.id, 'id');
  assertValidDate(input.now, 'now');
  const rows = await client.$queryRaw<OutboxEventRow[]>`
    UPDATE outbox_events
    SET processed_at = ${input.now}
    WHERE id = ${input.id}::uuid
      AND processed_at IS NULL
      AND dead_lettered_at IS NULL
    RETURNING id, workspace_id AS "workspaceId", aggregate_type AS "aggregateType",
              aggregate_id AS "aggregateId", event_type AS "eventType", payload,
              created_at AS "createdAt", next_attempt_at AS "nextAttemptAt",
              processed_at AS "processedAt", dead_lettered_at AS "deadLetteredAt",
              attempts, last_error AS "lastError"
  `;
  return rows[0] ?? null;
}

export interface RecordOutboxFailureInput {
  readonly id: string;
  readonly errorMessage: string;
  readonly now: Date;
  readonly random?: () => number;
}

export type OutboxFailureResult =
  | { readonly status: 'not_found'; readonly event: null }
  | { readonly status: 'not_claimable'; readonly event: OutboxEventRow }
  | {
      readonly status: 'retry_scheduled';
      readonly event: OutboxEventRow;
      readonly delayMs: number;
    }
  | { readonly status: 'dead_lettered'; readonly event: OutboxEventRow };

function sanitizeLastError(message: string): string {
  const normalized = typeof message === 'string' ? message.trim() : '';
  const safe = normalized.length > 0 ? normalized : 'Unknown outbox processing error';
  if (safe.length <= OUTBOX_LAST_ERROR_MAX_LENGTH) {
    return safe;
  }
  return `${safe.slice(0, OUTBOX_LAST_ERROR_MAX_LENGTH - 3)}...`;
}

/**
 * Records one failed delivery attempt for an unprocessed event:
 *
 * - increments `attempts` and stores a trimmed, length-capped `last_error`;
 * - attempts 1..9 schedule `next_attempt_at = now + jittered exponential backoff`;
 * - the 10th failure sets `dead_lettered_at = now` (the row is no longer claimable).
 *
 * Uses a transaction with a row lock so concurrent failure reports cannot lose attempts.
 */
export async function recordOutboxFailure(
  client: DatabaseClient,
  input: RecordOutboxFailureInput,
): Promise<OutboxFailureResult> {
  assertNonEmptyTrimmed(input.id, 'id');
  assertValidDate(input.now, 'now');
  const lastError = sanitizeLastError(input.errorMessage);

  return client.$transaction(async (tx) => {
    const existing = await tx.$queryRaw<OutboxEventRow[]>`
      SELECT id, workspace_id AS "workspaceId", aggregate_type AS "aggregateType",
             aggregate_id AS "aggregateId", event_type AS "eventType", payload,
             created_at AS "createdAt", next_attempt_at AS "nextAttemptAt",
             processed_at AS "processedAt", dead_lettered_at AS "deadLetteredAt",
             attempts, last_error AS "lastError"
      FROM outbox_events
      WHERE id = ${input.id}::uuid
      FOR UPDATE
    `;
    const row = existing[0];
    if (row === undefined) {
      return { status: 'not_found', event: null } as const;
    }
    if (row.processedAt !== null || row.deadLetteredAt !== null) {
      return { status: 'not_claimable', event: row } as const;
    }

    const nextAttempts = row.attempts + 1;
    if (nextAttempts >= OUTBOX_MAX_ATTEMPTS) {
      const dead = await tx.$queryRaw<OutboxEventRow[]>`
        UPDATE outbox_events
        SET attempts = ${nextAttempts},
            last_error = ${lastError},
            dead_lettered_at = ${input.now}
        WHERE id = ${input.id}::uuid
        RETURNING id, workspace_id AS "workspaceId", aggregate_type AS "aggregateType",
                  aggregate_id AS "aggregateId", event_type AS "eventType", payload,
                  created_at AS "createdAt", next_attempt_at AS "nextAttemptAt",
                  processed_at AS "processedAt", dead_lettered_at AS "deadLetteredAt",
                  attempts, last_error AS "lastError"
      `;
      const updated = dead[0];
      if (updated === undefined) {
        throw new Error('Outbox failure update returned no row.');
      }
      return { status: 'dead_lettered', event: updated } as const;
    }

    const delayMs = computeOutboxBackoffDelayMs(nextAttempts, input.random);
    const nextAttemptAt = new Date(input.now.getTime() + delayMs);
    const retried = await tx.$queryRaw<OutboxEventRow[]>`
      UPDATE outbox_events
      SET attempts = ${nextAttempts},
          last_error = ${lastError},
          next_attempt_at = ${nextAttemptAt}
      WHERE id = ${input.id}::uuid
      RETURNING id, workspace_id AS "workspaceId", aggregate_type AS "aggregateType",
                aggregate_id AS "aggregateId", event_type AS "eventType", payload,
                created_at AS "createdAt", next_attempt_at AS "nextAttemptAt",
                processed_at AS "processedAt", dead_lettered_at AS "deadLetteredAt",
                attempts, last_error AS "lastError"
    `;
    const updated = retried[0];
    if (updated === undefined) {
      throw new Error('Outbox failure update returned no row.');
    }
    return { status: 'retry_scheduled', event: updated, delayMs } as const;
  });
}

export interface RetryDeadLetteredOutboxEventInput {
  readonly id: string;
  readonly now: Date;
}

/**
 * Manual retry operation for a dead-lettered event: clears `dead_lettered_at`,
 * `last_error`, and `attempts`, and makes the row due at `now`. Returns the updated row, or
 * `null` when the row is unknown, already processed, or not dead-lettered.
 */
export async function retryDeadLetteredOutboxEvent(
  client: SqlClient,
  input: RetryDeadLetteredOutboxEventInput,
): Promise<OutboxEventRow | null> {
  assertNonEmptyTrimmed(input.id, 'id');
  assertValidDate(input.now, 'now');
  const rows = await client.$queryRaw<OutboxEventRow[]>`
    UPDATE outbox_events
    SET dead_lettered_at = NULL,
        attempts = 0,
        last_error = NULL,
        next_attempt_at = ${input.now}
    WHERE id = ${input.id}::uuid
      AND dead_lettered_at IS NOT NULL
      AND processed_at IS NULL
    RETURNING id, workspace_id AS "workspaceId", aggregate_type AS "aggregateType",
              aggregate_id AS "aggregateId", event_type AS "eventType", payload,
              created_at AS "createdAt", next_attempt_at AS "nextAttemptAt",
              processed_at AS "processedAt", dead_lettered_at AS "deadLetteredAt",
              attempts, last_error AS "lastError"
  `;
  return rows[0] ?? null;
}

export interface CleanupOutboxEventsInput {
  readonly now: Date;
  /** Retention window for processed/dead-lettered rows. Defaults to 30 days. */
  readonly retentionMs?: number;
  /** Rows deleted per statement. Defaults to 500. */
  readonly batchSize?: number;
  /** Maximum batches per invocation. Defaults to 20. */
  readonly maxBatches?: number;
}

/**
 * Deletes processed and dead-lettered rows whose terminal timestamp is older than
 * `now - retentionMs` (default 30 days) in batches with `FOR UPDATE SKIP LOCKED`.
 * Unprocessed rows are never deleted regardless of age. Returns the total rows deleted.
 */
export async function cleanupOutboxEvents(
  client: SqlClient,
  input: CleanupOutboxEventsInput,
): Promise<number> {
  assertValidDate(input.now, 'now');
  const retentionMs = input.retentionMs ?? OUTBOX_RETENTION_MS;
  const batchSize = input.batchSize ?? 500;
  const maxBatches = input.maxBatches ?? 20;
  assertPositiveInteger(retentionMs, 'retentionMs');
  assertPositiveInteger(batchSize, 'batchSize');
  assertPositiveInteger(maxBatches, 'maxBatches');
  const cutoff = new Date(input.now.getTime() - retentionMs);

  let total = 0;
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const deleted = await client.$queryRaw<{ id: string }[]>`
      DELETE FROM outbox_events
      WHERE id IN (
        SELECT id
        FROM outbox_events
        WHERE (processed_at IS NOT NULL AND processed_at <= ${cutoff})
           OR (dead_lettered_at IS NOT NULL AND dead_lettered_at <= ${cutoff})
        ORDER BY COALESCE(processed_at, dead_lettered_at) ASC, id ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id
    `;
    total += deleted.length;
    if (deleted.length < batchSize) {
      break;
    }
  }
  return total;
}
