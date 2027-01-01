import { randomUUID } from 'node:crypto';

import { REQUEST_ID_PATTERN } from '@widgetforge/shared-types';

import { assertNonEmptyTrimmed, isPlainObject, serializeJsonb, type SqlClient } from './sql.js';

/**
 * Defined audit actions (design §8.2). `widget.publish_noop` is audited synchronously even
 * though it writes no outbox event. `draft.updated` is listed for sampled/coalesced writes
 * only: routine draft autosave is not audited (high volume, low security value).
 */
export const AUDIT_ACTIONS = [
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
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ACTOR_TYPES = ['user', 'system'] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export interface AuditLogRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly actorType: AuditActorType;
  readonly actorId: string;
  readonly action: AuditAction;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly metadata: Record<string, unknown>;
  readonly requestId: string;
  readonly createdAt: Date;
}

export interface WriteAuditLogInput {
  readonly id?: string;
  readonly workspaceId: string;
  readonly actorType: AuditActorType;
  readonly actorId: string;
  readonly action: AuditAction;
  readonly resourceType: string;
  readonly resourceId: string;
  /** Safe metadata only (IDs, versions, changed flags); defaults to `{}`. */
  readonly metadata?: Record<string, unknown>;
  /** Request correlation ID (`^req_[A-Za-z0-9]{8,64}$`). */
  readonly requestId: string;
}

export function isAuditAction(value: string): value is AuditAction {
  return (AUDIT_ACTIONS as readonly string[]).includes(value);
}

export function isAuditActorType(value: string): value is AuditActorType {
  return (AUDIT_ACTOR_TYPES as readonly string[]).includes(value);
}

/**
 * Appends one audit row inside the caller's transaction (or on a standalone client).
 * Rows are append-only at the database level: UPDATE and DELETE are rejected by the
 * `audit_logs_append_only` trigger. The writer validates the action, actor type, metadata
 * object, and request ID format before issuing SQL.
 */
export async function writeAuditLog(
  client: SqlClient,
  input: WriteAuditLogInput,
): Promise<AuditLogRecord> {
  if (!isAuditAction(input.action)) {
    throw new RangeError(`Unsupported audit action: ${String(input.action)}`);
  }
  if (!isAuditActorType(input.actorType)) {
    throw new RangeError(`Unsupported audit actor type: ${String(input.actorType)}`);
  }
  assertNonEmptyTrimmed(input.workspaceId, 'workspaceId');
  assertNonEmptyTrimmed(input.actorId, 'actorId');
  assertNonEmptyTrimmed(input.resourceId, 'resourceId');
  assertNonEmptyTrimmed(input.resourceType, 'resourceType', 64);
  if (typeof input.requestId !== 'string' || !REQUEST_ID_PATTERN.test(input.requestId)) {
    throw new RangeError('requestId must match ^req_[A-Za-z0-9]{8,64}$.');
  }
  const metadata: unknown = input.metadata === undefined ? {} : input.metadata;
  if (!isPlainObject(metadata)) {
    throw new TypeError('Audit metadata must be a JSON object.');
  }
  const metadataJson = serializeJsonb(metadata, 'Audit metadata');
  const id = input.id ?? randomUUID();

  const rows = await client.$queryRaw<AuditLogRecord[]>`
    INSERT INTO audit_logs (
      id, workspace_id, actor_type, actor_id, action, resource_type, resource_id,
      metadata, request_id
    )
    VALUES (
      ${id}::uuid,
      ${input.workspaceId}::uuid,
      ${input.actorType},
      ${input.actorId}::uuid,
      ${input.action},
      ${input.resourceType},
      ${input.resourceId}::uuid,
      ${metadataJson}::jsonb,
      ${input.requestId}
    )
    RETURNING id, workspace_id AS "workspaceId", actor_type AS "actorType",
              actor_id AS "actorId", action, resource_type AS "resourceType",
              resource_id AS "resourceId", metadata, request_id AS "requestId",
              created_at AS "createdAt"
  `;
  const record = rows[0];
  if (record === undefined) {
    throw new Error('Audit log insert returned no row.');
  }
  return record;
}
