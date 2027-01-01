import { describe, expect, it, vi } from 'vitest';

import {
  AUDIT_ACTIONS,
  AUDIT_ACTOR_TYPES,
  cleanupExpiredIdempotencyKeys,
  cleanupOutboxEvents,
  completeIdempotencyKey,
  computeOutboxBackoffDelayMs,
  deleteUnreferencedAsset,
  enqueueOutboxEvent,
  IdempotencyConflictError,
  isAuditAction,
  isAuditActorType,
  isOutboxEventType,
  lockWidgetForUpdate,
  lookupIdempotencyRecord,
  OUTBOX_BACKOFF_BASE_MS,
  OUTBOX_BACKOFF_MAX_MS,
  OUTBOX_ENVELOPE_VERSION,
  OUTBOX_EVENT_TYPES,
  OUTBOX_LAST_ERROR_MAX_LENGTH,
  OUTBOX_LEASE_MS,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_RETENTION_MS,
  reserveIdempotencyKey,
  toOutboxEventEnvelope,
  writeAuditLog,
  type OutboxEventRow,
  type OutboxEventType,
  type SqlClient,
} from '../../src/index.js';
import { outboxQueueJobOptions, toOutboxQueueJob } from '../../src/outbox-queue.js';

const noQuery = (): never => {
  throw new Error('SQL must not be issued for invalid input');
};

const forbiddenClient: SqlClient = {
  $queryRaw: noQuery as unknown as SqlClient['$queryRaw'],
  $executeRaw: noQuery as unknown as SqlClient['$executeRaw'],
};

const SAMPLE_ROW: OutboxEventRow = {
  id: '0195f5c0-1111-7000-8000-000000000001',
  workspaceId: '0195f5c0-2222-7000-8000-000000000002',
  aggregateType: 'widget',
  aggregateId: '0195f5c0-3333-7000-8000-000000000003',
  eventType: 'widget.published',
  payload: { version: 2, publicId: 'wf_ABC' },
  createdAt: new Date('2027-01-02T10:00:00.000Z'),
  nextAttemptAt: new Date('2027-01-02T10:00:00.000Z'),
  processedAt: null,
  deadLetteredAt: null,
  attempts: 0,
  lastError: null,
};

const VALID_SCOPE = {
  workspaceId: '0195f5c0-2222-7000-8000-000000000002',
  principalId: '0195f5c0-4444-7000-8000-000000000004',
  key: 'idem_abcdefghijklmnop',
};
const VALID_FINGERPRINT = 'a'.repeat(64);
const NEAR_ONE = 0.999999999;

describe('outbox retry schedule contract', () => {
  it('exposes the approved constants', () => {
    expect(OUTBOX_EVENT_TYPES).toEqual([
      'widget.published',
      'widget.rolled_back',
      'widget.unpublished',
      'widget.deleted',
      'widget.restored',
      'widget.public_id_rotated',
      'widget.embed_domains_updated',
    ]);
    expect(OUTBOX_ENVELOPE_VERSION).toBe(1);
    expect(OUTBOX_MAX_ATTEMPTS).toBe(10);
    expect(OUTBOX_LEASE_MS).toBe(30_000);
    expect(OUTBOX_BACKOFF_BASE_MS).toBe(5_000);
    expect(OUTBOX_BACKOFF_MAX_MS).toBe(15 * 60 * 1000);
    expect(OUTBOX_RETENTION_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(OUTBOX_LAST_ERROR_MAX_LENGTH).toBe(2000);
  });

  it('computes exponential backoff with equal jitter capped at 15 minutes', () => {
    const samples: Array<[attempts: number, randomValue: number, expected: number]> = [
      [1, 0, 2_500],
      [1, NEAR_ONE, 5_000],
      [2, 0, 5_000],
      [2, NEAR_ONE, 10_000],
      [3, NEAR_ONE, 20_000],
      [7, NEAR_ONE, 320_000],
      [8, NEAR_ONE, 640_000],
      [9, 0, 450_000],
      [9, NEAR_ONE, 900_000],
      [10, 0, 450_000],
      [10, NEAR_ONE, 900_000],
      [50, 0, 450_000],
      [50, NEAR_ONE, 900_000],
    ];
    for (const [attempts, randomValue, expected] of samples) {
      expect(computeOutboxBackoffDelayMs(attempts, () => randomValue)).toBe(expected);
    }
  });

  it('stays within [ceil(raw/2), min(cap, base*2^(n-1))] for any valid jitter', () => {
    for (let attempts = 1; attempts <= 12; attempts += 1) {
      const raw = Math.min(OUTBOX_BACKOFF_MAX_MS, OUTBOX_BACKOFF_BASE_MS * 2 ** (attempts - 1));
      const lower = Math.ceil(raw / 2);
      for (const jitter of [0, 0.0001, 0.25, 0.5, 0.75, 0.9999, NEAR_ONE]) {
        const delay = computeOutboxBackoffDelayMs(attempts, () => jitter);
        expect(delay).toBeGreaterThanOrEqual(lower);
        expect(delay).toBeLessThanOrEqual(raw);
        expect(Number.isInteger(delay)).toBe(true);
      }
    }
  });

  it('uses Math.random by default within bounds', () => {
    for (let i = 0; i < 25; i += 1) {
      const delay = computeOutboxBackoffDelayMs(4);
      expect(delay).toBeGreaterThanOrEqual(20_000);
      expect(delay).toBeLessThanOrEqual(40_000);
    }
  });

  it('rejects invalid attempts and jitter values', () => {
    for (const attempts of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => computeOutboxBackoffDelayMs(attempts, () => 0)).toThrow(RangeError);
    }
    for (const jitter of [-0.1, 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => computeOutboxBackoffDelayMs(1, () => jitter)).toThrow(RangeError);
    }
    const random = vi.fn(() => 0);
    expect(computeOutboxBackoffDelayMs(2, random)).toBe(5_000);
    expect(random).toHaveBeenCalledTimes(1);
  });
});

describe('outbox envelope and queue job contract', () => {
  it('maps a row to the §9.5 envelope', () => {
    expect(toOutboxEventEnvelope(SAMPLE_ROW)).toEqual({
      id: SAMPLE_ROW.id,
      type: 'widget.published',
      version: 1,
      occurredAt: '2027-01-02T10:00:00.000Z',
      workspaceId: SAMPLE_ROW.workspaceId,
      aggregateType: 'widget',
      aggregateId: SAMPLE_ROW.aggregateId,
      payload: { version: 2, publicId: 'wf_ABC' },
    });
  });

  it('rejects an unsupported event type', () => {
    expect(isOutboxEventType('widget.publish_noop')).toBe(false);
    expect(() =>
      toOutboxEventEnvelope({ ...SAMPLE_ROW, eventType: 'widget.publish_noop' as OutboxEventType }),
    ).toThrow(RangeError);
  });

  it('uses jobId = outbox.id with a single delivery attempt and removed terminal jobs', () => {
    expect(outboxQueueJobOptions(SAMPLE_ROW.id)).toEqual({
      jobId: SAMPLE_ROW.id,
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    });
    expect(() => outboxQueueJobOptions('not-a-uuid')).toThrow(RangeError);

    const job = toOutboxQueueJob(SAMPLE_ROW);
    expect(job.name).toBe('widget.published');
    expect(job.opts.jobId).toBe(SAMPLE_ROW.id);
    expect(job.data).toEqual(toOutboxEventEnvelope(SAMPLE_ROW));
  });
});

describe('audit writer contract', () => {
  it('lists the defined audit actions and actor types', () => {
    expect(AUDIT_ACTIONS).toEqual([
      'widget.created',
      'widget.renamed',
      'draft.updated',
      'draft.restored_from_version',
      'widget.published',
      'widget.publish_noop',
      'widget.rolled_back',
      'widget.unpublished',
      'widget.public_id_rotated',
      'widget.deleted',
      'widget.restored',
      'widget.purged',
      'widget.embed_domains_updated',
    ]);
    expect(AUDIT_ACTOR_TYPES).toEqual(['user', 'system']);
    expect(isAuditAction('widget.published')).toBe(true);
    expect(isAuditAction('widget.publish_noop')).toBe(true);
    expect(isAuditAction('draft.migrated')).toBe(false);
    expect(isAuditActorType('system')).toBe(true);
    expect(isAuditActorType('robot')).toBe(false);
  });

  const validInput = {
    workspaceId: SAMPLE_ROW.workspaceId,
    actorType: 'user' as const,
    actorId: SAMPLE_ROW.aggregateId,
    action: 'widget.published' as const,
    resourceType: 'widget',
    resourceId: SAMPLE_ROW.aggregateId,
    requestId: 'req_01JTEST1234',
  };

  it('validates input before issuing SQL', async () => {
    await expect(
      writeAuditLog(forbiddenClient, {
        ...validInput,
        action: 'draft.migrated' as unknown as typeof validInput.action,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      writeAuditLog(forbiddenClient, {
        ...validInput,
        actorType: 'robot' as unknown as typeof validInput.actorType,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      writeAuditLog(forbiddenClient, {
        ...validInput,
        metadata: [] as unknown as Record<string, unknown>,
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      writeAuditLog(forbiddenClient, { ...validInput, requestId: 'not-a-request-id' }),
    ).rejects.toThrow(RangeError);
    await expect(
      writeAuditLog(forbiddenClient, { ...validInput, resourceType: '   ' }),
    ).rejects.toThrow(RangeError);
  });
});

describe('outbox writer and idempotency validation', () => {
  it('validates outbox enqueue input before SQL', async () => {
    const base = {
      workspaceId: SAMPLE_ROW.workspaceId,
      aggregateType: 'widget',
      aggregateId: SAMPLE_ROW.aggregateId,
      payload: { version: 1 },
    };
    await expect(
      enqueueOutboxEvent(forbiddenClient, {
        ...base,
        eventType: 'widget.publish_noop' as unknown as OutboxEventType,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      enqueueOutboxEvent(forbiddenClient, {
        ...base,
        eventType: 'widget.published',
        payload: [] as unknown as Record<string, unknown>,
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      enqueueOutboxEvent(forbiddenClient, {
        ...base,
        eventType: 'widget.published',
        aggregateType: ' ',
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      enqueueOutboxEvent(forbiddenClient, {
        ...base,
        eventType: 'widget.published',
        now: new Date('invalid'),
      }),
    ).rejects.toThrow(RangeError);
  });

  it('validates idempotency inputs before SQL', async () => {
    await expect(
      lookupIdempotencyRecord(forbiddenClient, {
        scope: { ...VALID_SCOPE, key: 'too-short' },
        requestFingerprint: VALID_FINGERPRINT,
        now: new Date(),
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      lookupIdempotencyRecord(forbiddenClient, {
        scope: VALID_SCOPE,
        requestFingerprint: 'A'.repeat(64),
        now: new Date(),
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      lookupIdempotencyRecord(forbiddenClient, {
        scope: VALID_SCOPE,
        requestFingerprint: VALID_FINGERPRINT,
        now: new Date('invalid'),
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      reserveIdempotencyKey(forbiddenClient, {
        ...VALID_SCOPE,
        endpoint: '/widgets/{widgetId}/publish',
        resolvedPath: 'relative/path',
        requestFingerprint: VALID_FINGERPRINT,
        now: new Date(),
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      completeIdempotencyKey(forbiddenClient, {
        ...VALID_SCOPE,
        statusCode: 99,
        responseBody: {},
        completedAt: new Date(),
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      cleanupExpiredIdempotencyKeys(forbiddenClient, { now: new Date(), batchSize: 0 }),
    ).rejects.toThrow(RangeError);
    await expect(
      cleanupOutboxEvents(forbiddenClient, { now: new Date(), retentionMs: 0 }),
    ).rejects.toThrow(RangeError);
  });

  it('exposes IDEMPOTENCY_CONFLICT error metadata', () => {
    const error = new IdempotencyConflictError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('IdempotencyConflictError');
    expect(error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(error.httpStatus).toBe(409);
  });

  it('validates lock helper inputs before SQL', async () => {
    await expect(
      lockWidgetForUpdate(forbiddenClient, { workspaceId: '', widgetId: SAMPLE_ROW.aggregateId }),
    ).rejects.toThrow(RangeError);
    await expect(
      deleteUnreferencedAsset(forbiddenClient, {
        workspaceId: SAMPLE_ROW.workspaceId,
        assetId: ' ',
      }),
    ).rejects.toThrow(RangeError);
  });
});
