import {
  classifyIdempotencyRecord,
  IDEMPOTENCY_KEY_PATTERN,
  idempotencyExpiresAt,
} from '@widgetforge/shared-types';

import {
  assertNonEmptyTrimmed,
  assertPositiveInteger,
  assertValidDate,
  serializeJsonb,
  type DatabaseClient,
  type SqlClient,
  type TransactionClient,
} from './sql.js';

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

/** Storage scope of `idempotency_keys`: unique per (workspace, principal, key). */
export interface IdempotencyScope {
  readonly workspaceId: string;
  readonly principalId: string;
  readonly key: string;
}

export interface IdempotencyRecord {
  readonly workspaceId: string;
  readonly principalId: string;
  readonly key: string;
  readonly endpoint: string;
  readonly resolvedPath: string;
  readonly requestFingerprint: string;
  readonly statusCode: number | null;
  readonly responseBody: unknown;
  readonly createdAt: Date;
  readonly completedAt: Date | null;
  readonly expiresAt: Date | null;
}

export type IdempotencyClassification = 'absent' | 'expired' | 'replay' | 'conflict';

export interface IdempotencyLookupResult {
  readonly classification: IdempotencyClassification;
  readonly record: IdempotencyRecord | null;
}

/**
 * Raised when an idempotency key is reused with a different request fingerprint (HTTP 409
 * `IDEMPOTENCY_CONFLICT`), or when an existing record cannot be safely replayed.
 */
export class IdempotencyConflictError extends Error {
  readonly code = 'IDEMPOTENCY_CONFLICT' as const;
  readonly httpStatus = 409 as const;

  constructor(message = 'The idempotency key was already used with a different request.') {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

/** Internal signal: another transaction owns/completed the reservation; re-read it. */
class IdempotencyReservationRaceError extends Error {}

export interface LookupIdempotencyInput {
  readonly scope: IdempotencyScope;
  readonly requestFingerprint: string;
  readonly now: Date;
}

export interface ReserveIdempotencyKeyInput extends IdempotencyScope {
  /** Route template, e.g. `/widgets/{widgetId}/publish`. */
  readonly endpoint: string;
  /** Resolved request path including actual workspace/widget/version IDs. */
  readonly resolvedPath: string;
  readonly requestFingerprint: string;
  readonly now: Date;
}

export interface CompleteIdempotencyKeyInput extends IdempotencyScope {
  readonly statusCode: number;
  readonly responseBody: unknown;
  readonly completedAt: Date;
}

function assertScope(scope: IdempotencyScope): void {
  assertNonEmptyTrimmed(scope.workspaceId, 'workspaceId');
  assertNonEmptyTrimmed(scope.principalId, 'principalId');
  if (typeof scope.key !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(scope.key)) {
    throw new RangeError('Idempotency key must be 16-128 visible ASCII characters.');
  }
}

function assertFingerprint(value: string): void {
  if (typeof value !== 'string' || !SHA256_HEX_PATTERN.test(value)) {
    throw new RangeError('requestFingerprint must be 64 lowercase hex characters.');
  }
}

async function selectIdempotencyRow(
  client: SqlClient,
  scope: IdempotencyScope,
): Promise<IdempotencyRecord | null> {
  const rows = await client.$queryRaw<IdempotencyRecord[]>`
    SELECT workspace_id AS "workspaceId",
           principal_id AS "principalId",
           key,
           endpoint,
           resolved_path AS "resolvedPath",
           request_fingerprint AS "requestFingerprint",
           status_code AS "statusCode",
           response_body AS "responseBody",
           created_at AS "createdAt",
           completed_at AS "completedAt",
           expires_at AS "expiresAt"
    FROM idempotency_keys
    WHERE workspace_id = ${scope.workspaceId}::uuid
      AND principal_id = ${scope.principalId}::uuid
      AND key = ${scope.key}
  `;
  return rows[0] ?? null;
}

/**
 * Fast-path lookup for a committed idempotency record. Expiry (`expiresAt <= now`) is
 * treated as `expired` (equivalent to absent for request handling); a matching
 * fingerprint is `replay`; a different fingerprint is `conflict`. A committed row without
 * completion fields must not exist (reservation and completion share one transaction) and
 * fails closed as `conflict`.
 */
export async function lookupIdempotencyRecord(
  client: SqlClient,
  input: LookupIdempotencyInput,
): Promise<IdempotencyLookupResult> {
  assertScope(input.scope);
  assertFingerprint(input.requestFingerprint);
  assertValidDate(input.now, 'now');

  const record = await selectIdempotencyRow(client, input.scope);
  if (record === null) {
    return { classification: 'absent', record: null };
  }
  if (record.completedAt === null || record.expiresAt === null || record.statusCode === null) {
    return { classification: 'conflict', record };
  }
  const classification = classifyIdempotencyRecord(
    { requestFingerprint: record.requestFingerprint, expiresAt: record.expiresAt },
    { requestFingerprint: input.requestFingerprint, now: input.now },
  );
  return { classification, record };
}

/**
 * Reserves the key inside the caller's mutation transaction.
 *
 * 1. Deletes any row for this key whose `expires_at <= now` (expired keys are replaced
 *    atomically even if cleanup has not run).
 * 2. Inserts an uncompleted reservation row (`status_code`, `completed_at`, `expires_at`
 *    all NULL) with `ON CONFLICT DO NOTHING`. A concurrent insert for the same
 *    `(workspace_id, principal_id, key)` waits for the other transaction: if that
 *    transaction commits, no row is inserted and this call returns `false`; if it rolls
 *    back, this insert proceeds and returns `true`.
 *
 * Returns `true` when the reservation was acquired, `false` when an unexpired/completed or
 * in-flight reservation already exists (the caller must roll back and re-read the record).
 */
export async function reserveIdempotencyKey(
  tx: SqlClient,
  input: ReserveIdempotencyKeyInput,
): Promise<boolean> {
  assertScope(input);
  assertNonEmptyTrimmed(input.endpoint, 'endpoint', 255);
  if (
    typeof input.resolvedPath !== 'string' ||
    input.resolvedPath.trim().length === 0 ||
    !input.resolvedPath.startsWith('/')
  ) {
    throw new RangeError(
      "resolvedPath must be a non-empty absolute request path starting with '/'.",
    );
  }
  assertFingerprint(input.requestFingerprint);
  assertValidDate(input.now, 'now');

  await tx.$executeRaw`
    DELETE FROM idempotency_keys
    WHERE workspace_id = ${input.workspaceId}::uuid
      AND principal_id = ${input.principalId}::uuid
      AND key = ${input.key}
      AND expires_at IS NOT NULL
      AND expires_at <= ${input.now}
  `;

  const inserted = await tx.$queryRaw<{ key: string }[]>`
    INSERT INTO idempotency_keys (
      workspace_id, principal_id, key, endpoint, resolved_path, request_fingerprint, created_at
    )
    VALUES (
      ${input.workspaceId}::uuid,
      ${input.principalId}::uuid,
      ${input.key},
      ${input.endpoint},
      ${input.resolvedPath},
      ${input.requestFingerprint},
      ${input.now}
    )
    ON CONFLICT (workspace_id, principal_id, key) DO NOTHING
    RETURNING key
  `;
  return inserted.length === 1;
}

/**
 * Completes a reserved key inside the same transaction as the mutation. Sets the committed
 * status/body, `completed_at`, and `expires_at = completed_at + 24 h` (Phase 0.1 TTL).
 */
export async function completeIdempotencyKey(
  tx: SqlClient,
  input: CompleteIdempotencyKeyInput,
): Promise<IdempotencyRecord> {
  assertScope(input);
  if (!Number.isInteger(input.statusCode) || input.statusCode < 100 || input.statusCode > 599) {
    throw new RangeError('statusCode must be an integer HTTP status between 100 and 599.');
  }
  assertValidDate(input.completedAt, 'completedAt');
  const expiresAt = idempotencyExpiresAt(input.completedAt);
  const serializedBody = serializeJsonb(input.responseBody, 'responseBody');

  const updated = await tx.$queryRaw<IdempotencyRecord[]>`
    UPDATE idempotency_keys
    SET status_code = ${input.statusCode},
        response_body = ${serializedBody}::jsonb,
        completed_at = ${input.completedAt},
        expires_at = ${expiresAt}
    WHERE workspace_id = ${input.workspaceId}::uuid
      AND principal_id = ${input.principalId}::uuid
      AND key = ${input.key}
      AND status_code IS NULL
      AND completed_at IS NULL
    RETURNING workspace_id AS "workspaceId",
              principal_id AS "principalId",
              key,
              endpoint,
              resolved_path AS "resolvedPath",
              request_fingerprint AS "requestFingerprint",
              status_code AS "statusCode",
              response_body AS "responseBody",
              created_at AS "createdAt",
              completed_at AS "completedAt",
              expires_at AS "expiresAt"
  `;
  const record = updated[0];
  if (record === undefined) {
    throw new Error('Idempotency reservation was not found or was already completed.');
  }
  return record;
}

export interface IdempotentMutationResult<TResult = unknown> {
  readonly statusCode: number;
  readonly responseBody: unknown;
  readonly result?: TResult;
}

export interface IdempotentTransactionOptions {
  readonly timeoutMs?: number;
  readonly maxWaitMs?: number;
}

export interface ExecuteIdempotentlyInput<TResult> {
  readonly scope: IdempotencyScope;
  readonly endpoint: string;
  readonly resolvedPath: string;
  readonly requestFingerprint: string;
  /** Clock override for deterministic tests; defaults to `new Date()` per attempt. */
  readonly now?: Date;
  /** Runs inside the transaction after the key is reserved and before it is completed. */
  readonly execute: (tx: TransactionClient) => Promise<IdempotentMutationResult<TResult>>;
  /** Attempts to resolve a concurrent reservation race. Defaults to 3. */
  readonly maxAttempts?: number;
  readonly transaction?: IdempotentTransactionOptions;
}

export type IdempotentExecutionResult<TResult = unknown> =
  | {
      readonly outcome: 'executed';
      readonly statusCode: number;
      readonly responseBody: unknown;
      readonly result: TResult | undefined;
      readonly completedAt: Date;
      readonly expiresAt: Date;
    }
  | {
      readonly outcome: 'replay';
      readonly statusCode: number;
      readonly responseBody: unknown;
      readonly completedAt: Date;
      readonly expiresAt: Date;
    };

/**
 * Executes a state mutation exactly once per `(workspaceId, principalId, key)`:
 *
 * 1. Fast-path read of a committed record: replay or 409 conflict.
 * 2. In one transaction: replace expired keys, reserve the key, run `execute(tx)`, store
 *    the committed status/body/expiry. If the mutation throws, everything (including the
 *    reservation) rolls back and the error propagates, so a retry re-evaluates safely.
 * 3. If a concurrent request held the reservation, the insert waits and then reports the
 *    conflict; the transaction rolls back and the committed record is re-read (replay or
 *    409). Bounded retries guard against a key that expires between the race and re-read.
 *
 * Only committed outcomes are stored and replayed.
 */
export async function executeIdempotently<TResult>(
  client: DatabaseClient,
  input: ExecuteIdempotentlyInput<TResult>,
): Promise<IdempotentExecutionResult<TResult>> {
  const maxAttempts = input.maxAttempts ?? 3;
  assertPositiveInteger(maxAttempts, 'maxAttempts');
  if (input.now !== undefined) {
    assertValidDate(input.now, 'now');
  }
  const txOptions =
    input.transaction?.timeoutMs !== undefined || input.transaction?.maxWaitMs !== undefined
      ? {
          ...(input.transaction.timeoutMs !== undefined
            ? { timeout: input.transaction.timeoutMs }
            : {}),
          ...(input.transaction.maxWaitMs !== undefined
            ? { maxWait: input.transaction.maxWaitMs }
            : {}),
        }
      : undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const now = input.now ?? new Date();
    const lookup = await lookupIdempotencyRecord(client, {
      scope: input.scope,
      requestFingerprint: input.requestFingerprint,
      now,
    });
    if (lookup.classification === 'replay' && lookup.record !== null) {
      const record = lookup.record;
      // `replay` classification guarantees completed status/body/timestamps.
      return {
        outcome: 'replay',
        statusCode: record.statusCode as number,
        responseBody: record.responseBody,
        completedAt: record.completedAt as Date,
        expiresAt: record.expiresAt as Date,
      };
    }
    if (lookup.classification === 'conflict') {
      throw new IdempotencyConflictError();
    }

    try {
      const executed = await client.$transaction(
        async (tx) => {
          const reserved = await reserveIdempotencyKey(tx, {
            workspaceId: input.scope.workspaceId,
            principalId: input.scope.principalId,
            key: input.scope.key,
            endpoint: input.endpoint,
            resolvedPath: input.resolvedPath,
            requestFingerprint: input.requestFingerprint,
            now,
          });
          if (!reserved) {
            throw new IdempotencyReservationRaceError();
          }
          const mutation = await input.execute(tx);
          const completed = await completeIdempotencyKey(tx, {
            workspaceId: input.scope.workspaceId,
            principalId: input.scope.principalId,
            key: input.scope.key,
            statusCode: mutation.statusCode,
            responseBody: mutation.responseBody,
            completedAt: now,
          });
          return { mutation, completed };
        },
        ...(txOptions !== undefined ? [txOptions] : []),
      );
      return {
        outcome: 'executed',
        statusCode: executed.completed.statusCode as number,
        responseBody: executed.completed.responseBody,
        result: executed.mutation.result,
        completedAt: executed.completed.completedAt as Date,
        expiresAt: executed.completed.expiresAt as Date,
      };
    } catch (error) {
      if (error instanceof IdempotencyReservationRaceError) {
        continue;
      }
      throw error;
    }
  }
  throw new IdempotencyConflictError(
    'The idempotency key could not be resolved after concurrent requests.',
  );
}

export interface CleanupExpiredIdempotencyKeysInput {
  readonly now: Date;
  /** Rows deleted per statement. Defaults to 500. */
  readonly batchSize?: number;
  /** Maximum batches per invocation. Defaults to 20. */
  readonly maxBatches?: number;
}

/**
 * Deletes expired rows (`expires_at <= now`) in batches using `FOR UPDATE SKIP LOCKED` so
 * cleanup never blocks or deletes an in-flight replacement. Returns the total rows deleted.
 */
export async function cleanupExpiredIdempotencyKeys(
  client: SqlClient,
  input: CleanupExpiredIdempotencyKeysInput,
): Promise<number> {
  assertValidDate(input.now, 'now');
  const batchSize = input.batchSize ?? 500;
  const maxBatches = input.maxBatches ?? 20;
  assertPositiveInteger(batchSize, 'batchSize');
  assertPositiveInteger(maxBatches, 'maxBatches');

  let total = 0;
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const deleted = await client.$queryRaw<{ key: string }[]>`
      DELETE FROM idempotency_keys
      WHERE (workspace_id, principal_id, key) IN (
        SELECT workspace_id, principal_id, key
        FROM idempotency_keys
        WHERE expires_at IS NOT NULL
          AND expires_at <= ${input.now}
        ORDER BY expires_at ASC, workspace_id ASC, principal_id ASC, key ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING key
    `;
    total += deleted.length;
    if (deleted.length < batchSize) {
      break;
    }
  }
  return total;
}
