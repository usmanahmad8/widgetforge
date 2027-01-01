export { closeDatabaseClient, createDatabaseClient, DatabaseConfigurationError } from './client.js';
export type { DatabaseClientOptions } from './client.js';

export type { PrismaClient } from './generated/prisma/client.js';

export { checkDatabaseConnection } from './probe.js';
export type { DatabaseProbeClient } from './probe.js';

export type { DatabaseClient, SqlClient, TransactionClient } from './sql.js';

export {
  cleanupExpiredIdempotencyKeys,
  completeIdempotencyKey,
  executeIdempotently,
  IdempotencyConflictError,
  lookupIdempotencyRecord,
  reserveIdempotencyKey,
} from './idempotency.js';
export type {
  CleanupExpiredIdempotencyKeysInput,
  CompleteIdempotencyKeyInput,
  ExecuteIdempotentlyInput,
  IdempotencyClassification,
  IdempotencyLookupResult,
  IdempotencyRecord,
  IdempotencyScope,
  IdempotentExecutionResult,
  IdempotentMutationResult,
  IdempotentTransactionOptions,
  LookupIdempotencyInput,
  ReserveIdempotencyKeyInput,
} from './idempotency.js';

export {
  AUDIT_ACTIONS,
  AUDIT_ACTOR_TYPES,
  isAuditAction,
  isAuditActorType,
  writeAuditLog,
} from './audit.js';
export type { AuditAction, AuditActorType, AuditLogRecord, WriteAuditLogInput } from './audit.js';

export {
  cleanupOutboxEvents,
  claimDueOutboxEvents,
  computeOutboxBackoffDelayMs,
  enqueueOutboxEvent,
  isOutboxEventType,
  markOutboxEventProcessed,
  OUTBOX_BACKOFF_BASE_MS,
  OUTBOX_BACKOFF_MAX_MS,
  OUTBOX_ENVELOPE_VERSION,
  OUTBOX_EVENT_TYPES,
  OUTBOX_LAST_ERROR_MAX_LENGTH,
  OUTBOX_LEASE_MS,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_RETENTION_MS,
  recordOutboxFailure,
  retryDeadLetteredOutboxEvent,
  toOutboxEventEnvelope,
} from './outbox.js';
export type {
  ClaimDueOutboxEventsInput,
  CleanupOutboxEventsInput,
  EnqueueOutboxEventInput,
  MarkOutboxEventProcessedInput,
  OutboxEventEnvelope,
  OutboxEventRow,
  OutboxEventType,
  OutboxFailureResult,
  RecordOutboxFailureInput,
  RetryDeadLetteredOutboxEventInput,
} from './outbox.js';

export {
  deleteUnreferencedAsset,
  insertVersionAssetPins,
  lockAssetForUpdate,
  lockAssetsForShare,
  lockDraftForUpdate,
  lockWidgetAndDraftForUpdate,
  lockWidgetForUpdate,
} from './locks.js';
export type {
  AssetRow,
  DeleteUnreferencedAssetResult,
  InsertVersionAssetPinsInput,
  LockAssetInput,
  LockAssetsInput,
  LockDraftInput,
  LockedWidgetWithDraft,
  LockWidgetAndDraftInput,
  LockWidgetInput,
  WidgetDraftRow,
  WidgetRow,
} from './locks.js';
