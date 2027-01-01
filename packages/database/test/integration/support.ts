import { randomBytes, randomUUID } from 'node:crypto';

import type { DatabaseClient, SqlClient, TransactionClient } from '../../src/index.js';

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    'DATABASE_URL (or TEST_DATABASE_URL) is required for database integration tests.',
  );
}

export const TEST_DATABASE_URL: string = connectionString;

/** Redis URL for queue integration tests (real Redis, expected to use a test DB such as 1). */
export function requireRedisUrl(): string {
  const url = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL;
  if (!url) {
    throw new Error(
      'REDIS_URL (or TEST_REDIS_URL) is required for outbox queue integration tests.',
    );
  }
  return url;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function randomPrefixedId(prefix: 'wf_' | 'wd_'): string {
  const bytes = randomBytes(26);
  let value = prefix;
  for (const byte of bytes) {
    value += BASE32[byte % BASE32.length];
  }
  return value;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Resolves `true` when the promise is still pending after `ms` (used for lock/barrier tests). */
export async function isStillPending(promise: Promise<unknown>, ms = 200): Promise<boolean> {
  const outcome = await Promise.race([
    promise.then(
      () => 'settled',
      () => 'settled',
    ),
    delay(ms).then(() => 'pending'),
  ]);
  return outcome === 'pending';
}

export async function insertWorkspace(
  client: SqlClient,
  id: string = randomUUID(),
  name = 'Test workspace',
): Promise<string> {
  await client.$executeRaw`INSERT INTO workspaces (id, name) VALUES (${id}::uuid, ${name})`;
  return id;
}

export async function insertUser(client: SqlClient, id: string = randomUUID()): Promise<string> {
  await client.$executeRaw`INSERT INTO users (id) VALUES (${id}::uuid)`;
  return id;
}

export interface TestWidgetInput {
  readonly id?: string;
  readonly workspaceId: string;
  readonly name?: string;
  readonly typeId?: string;
  readonly publicId?: string;
  readonly deliveryId?: string;
  readonly latestVersionNumber?: number;
  readonly publishedVersionNumber?: number | null;
  readonly allowedDomains?: unknown;
  readonly createdBy?: string;
  readonly deletedAt?: Date | null;
}

export async function insertWidget(client: SqlClient, input: TestWidgetInput): Promise<string> {
  const id = input.id ?? randomUUID();
  await client.$executeRaw`
    INSERT INTO widgets (
      id, workspace_id, name, type_id, public_id, delivery_id, latest_version_number,
      published_version_number, allowed_domains, created_by, deleted_at
    )
    VALUES (
      ${id}::uuid,
      ${input.workspaceId}::uuid,
      ${input.name ?? 'Test widget'},
      ${input.typeId ?? 'faq'},
      ${input.publicId ?? randomPrefixedId('wf_')},
      ${input.deliveryId ?? randomPrefixedId('wd_')},
      ${input.latestVersionNumber ?? 0},
      ${input.publishedVersionNumber ?? null},
      ${JSON.stringify(input.allowedDomains ?? [])}::jsonb,
      ${input.createdBy ?? randomUUID()}::uuid,
      ${input.deletedAt ?? null}
    )
  `;
  return id;
}

export interface TestDraftInput {
  readonly widgetId: string;
  readonly revision?: number;
  readonly schemaVersion?: number;
  readonly config?: unknown;
  readonly baseVersionNumber?: number | null;
  readonly updatedBy?: string | null;
}

export async function insertDraft(client: SqlClient, input: TestDraftInput): Promise<void> {
  await client.$executeRaw`
    INSERT INTO widget_drafts (widget_id, revision, schema_version, config, base_version_number, updated_by)
    VALUES (
      ${input.widgetId}::uuid,
      ${input.revision ?? 0},
      ${input.schemaVersion ?? 1},
      ${JSON.stringify(input.config ?? { title: 'Draft' })}::jsonb,
      ${input.baseVersionNumber ?? null},
      ${input.updatedBy ?? null}
    )
  `;
}

export interface TestVersionInput {
  readonly id?: string;
  readonly workspaceId: string;
  readonly widgetId: string;
  readonly versionNumber?: number;
  readonly typeId?: string;
  readonly typeVersion?: string;
  readonly schemaVersion?: number;
  readonly runtimeMode?: string;
  readonly manifestVersion?: number;
  readonly contentDigest?: string;
  readonly manifestHash?: string;
  readonly manifest?: string;
  readonly publishedBy?: string;
  readonly note?: string | null;
}

export async function insertVersion(client: SqlClient, input: TestVersionInput): Promise<string> {
  const id = input.id ?? randomUUID();
  await client.$executeRaw`
    INSERT INTO widget_versions (
      id, workspace_id, widget_id, version_number, type_id, type_version, schema_version,
      runtime_mode, manifest_version, content_digest, manifest_hash, manifest, published_by, note
    )
    VALUES (
      ${id}::uuid,
      ${input.workspaceId}::uuid,
      ${input.widgetId}::uuid,
      ${input.versionNumber ?? 1},
      ${input.typeId ?? 'faq'},
      ${input.typeVersion ?? '1.0.0'},
      ${input.schemaVersion ?? 1},
      ${input.runtimeMode ?? 'shadow-dom'},
      ${input.manifestVersion ?? 1},
      ${input.contentDigest ?? 'a'.repeat(64)},
      ${input.manifestHash ?? 'b'.repeat(64)},
      ${input.manifest ?? '{"manifestVersion":1}'},
      ${input.publishedBy ?? randomUUID()}::uuid,
      ${input.note ?? null}
    )
  `;
  return id;
}

export interface TestAssetInput {
  readonly id?: string;
  readonly workspaceId: string;
  readonly sha256?: string;
  readonly kind?: string;
  readonly mime?: string;
  readonly bytes?: number;
  readonly storageKey?: string;
  readonly scanStatus?: string;
  readonly deletedAt?: Date | null;
}

export async function insertAsset(client: SqlClient, input: TestAssetInput): Promise<string> {
  const id = input.id ?? randomUUID();
  await client.$executeRaw`
    INSERT INTO assets (id, workspace_id, sha256, kind, mime, bytes, storage_key, scan_status, deleted_at)
    VALUES (
      ${id}::uuid,
      ${input.workspaceId}::uuid,
      ${input.sha256 ?? randomBytes(32).toString('hex')},
      ${input.kind ?? 'image'},
      ${input.mime ?? 'image/png'},
      ${input.bytes ?? 123},
      ${input.storageKey ?? `assets/${id}`},
      ${input.scanStatus ?? 'clean'},
      ${input.deletedAt ?? null}
    )
  `;
  return id;
}

/**
 * Removes a test workspace and its workspace-owned rows in FK order. Audit rows are
 * append-only and cannot be deleted; tests that write committed audit rows are not cleaned
 * this way (audit writer tests run inside a rolled-back transaction).
 */
export async function cleanupWorkspace(client: SqlClient, workspaceId: string): Promise<void> {
  await client.$executeRaw`DELETE FROM widget_version_assets WHERE workspace_id = ${workspaceId}::uuid`;
  await client.$executeRaw`DELETE FROM widgets WHERE workspace_id = ${workspaceId}::uuid`;
  await client.$executeRaw`DELETE FROM assets WHERE workspace_id = ${workspaceId}::uuid`;
  await client.$executeRaw`DELETE FROM outbox_events WHERE workspace_id = ${workspaceId}::uuid`;
  await client.$executeRaw`DELETE FROM idempotency_keys WHERE workspace_id = ${workspaceId}::uuid`;
  await client.$executeRaw`DELETE FROM memberships WHERE workspace_id = ${workspaceId}::uuid`;
  await client.$executeRaw`DELETE FROM workspaces WHERE id = ${workspaceId}::uuid`;
}

export async function cleanupUser(client: SqlClient, userId: string): Promise<void> {
  await client.$executeRaw`DELETE FROM memberships WHERE user_id = ${userId}::uuid`;
  await client.$executeRaw`DELETE FROM users WHERE id = ${userId}::uuid`;
}

class RollbackSignal extends Error {
  constructor() {
    super('rollback');
  }
}

/** Runs `fn` in an interactive transaction that is always rolled back afterward. */
export async function inRollbackTransaction(
  client: DatabaseClient,
  fn: (tx: TransactionClient) => Promise<void>,
): Promise<void> {
  try {
    await client.$transaction(async (tx) => {
      await fn(tx);
      throw new RollbackSignal();
    });
  } catch (error) {
    if (!(error instanceof RollbackSignal)) {
      throw error;
    }
  }
}

/** Extracts a readable message chain from an unknown thrown value (Prisma wraps driver errors). */
export function errorText(error: unknown): string {
  if (error instanceof Error) {
    const parts: string[] = [error.message];
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause instanceof Error) {
      parts.push(cause.message);
      const nested = (cause as Error & { cause?: unknown }).cause;
      if (nested instanceof Error) {
        parts.push(nested.message);
      }
    }
    const meta = (error as Error & { meta?: unknown }).meta;
    if (meta !== undefined) {
      try {
        parts.push(JSON.stringify(meta));
      } catch {
        // ignore non-serializable metadata
      }
    }
    return parts.join(' | ');
  }
  return String(error);
}
