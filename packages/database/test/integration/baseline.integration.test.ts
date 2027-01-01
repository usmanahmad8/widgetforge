import { randomBytes, randomUUID } from 'node:crypto';

import { Pool, type PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    'DATABASE_URL (or TEST_DATABASE_URL) is required for baseline database integration tests.',
  );
}

const pool = new Pool({ connectionString, max: 6 });
const BASELINE_MIGRATION = '20270101000000_baseline';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

afterAll(async () => {
  await pool.end();
});

function randomPrefixedId(prefix: 'wf_' | 'wd_'): string {
  const bytes = randomBytes(26);
  let value = prefix;
  for (const byte of bytes) {
    value += BASE32[byte % BASE32.length];
  }
  return value;
}

async function withRollback(fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    try {
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }
}

async function expectSqlError(
  client: PoolClient,
  sql: string,
  values: unknown[],
  matcher: RegExp,
): Promise<void> {
  await client.query('SAVEPOINT expected_error');
  let caught: unknown;
  try {
    await client.query(sql, values);
  } catch (error) {
    caught = error;
  }
  await client.query('ROLLBACK TO SAVEPOINT expected_error');

  expect(caught, `Expected SQL error matching ${matcher}`).toBeDefined();
  expect(caught).toBeInstanceOf(Error);
  expect((caught as Error).message).toMatch(matcher);
}

async function createWorkspace(client: PoolClient, id = randomUUID(), name = 'Test workspace') {
  await client.query('INSERT INTO workspaces (id, name) VALUES ($1, $2)', [id, name]);
  return id;
}

async function createUser(client: PoolClient, id = randomUUID()) {
  await client.query('INSERT INTO users (id) VALUES ($1)', [id]);
  return id;
}

interface WidgetInput {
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
  readonly deletedAt?: string | null;
}

function widgetInsertParams(input: WidgetInput): unknown[] {
  return [
    input.id ?? randomUUID(),
    input.workspaceId,
    input.name ?? 'Test widget',
    input.typeId ?? 'faq',
    input.publicId ?? randomPrefixedId('wf_'),
    input.deliveryId ?? randomPrefixedId('wd_'),
    input.latestVersionNumber ?? 0,
    input.publishedVersionNumber ?? null,
    JSON.stringify(input.allowedDomains ?? []),
    input.createdBy ?? randomUUID(),
    input.deletedAt ?? null,
  ];
}

const WIDGET_INSERT = `
  INSERT INTO widgets (
    id, workspace_id, name, type_id, public_id, delivery_id,
    latest_version_number, published_version_number, allowed_domains,
    created_by, deleted_at
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
  RETURNING id
`;

async function createWidget(client: PoolClient, input: WidgetInput): Promise<string> {
  const params = widgetInsertParams(input);
  await client.query(WIDGET_INSERT, params);
  return params[0] as string;
}

async function expectWidgetInsertError(
  client: PoolClient,
  input: WidgetInput,
  matcher: RegExp,
): Promise<void> {
  await expectSqlError(client, WIDGET_INSERT, widgetInsertParams(input), matcher);
}

interface VersionInput {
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

function versionInsertParams(input: VersionInput): unknown[] {
  return [
    input.id ?? randomUUID(),
    input.workspaceId,
    input.widgetId,
    input.versionNumber ?? 1,
    input.typeId ?? 'faq',
    input.typeVersion ?? '1.0.0',
    input.schemaVersion ?? 1,
    input.runtimeMode ?? 'shadow-dom',
    input.manifestVersion ?? 1,
    input.contentDigest ?? 'a'.repeat(64),
    input.manifestHash ?? 'b'.repeat(64),
    input.manifest ?? '{"manifestVersion":1}',
    input.publishedBy ?? randomUUID(),
    input.note ?? null,
  ];
}

const VERSION_INSERT = `
  INSERT INTO widget_versions (
    id, workspace_id, widget_id, version_number, type_id, type_version,
    schema_version, runtime_mode, manifest_version, content_digest,
    manifest_hash, manifest, published_by, note
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
  RETURNING id
`;

async function createVersion(client: PoolClient, input: VersionInput): Promise<string> {
  const params = versionInsertParams(input);
  await client.query(VERSION_INSERT, params);
  return params[0] as string;
}

async function expectVersionInsertError(
  client: PoolClient,
  input: VersionInput,
  matcher: RegExp,
): Promise<void> {
  await expectSqlError(client, VERSION_INSERT, versionInsertParams(input), matcher);
}

interface AssetInput {
  readonly id?: string;
  readonly workspaceId: string;
  readonly sha256?: string;
  readonly kind?: string;
  readonly mime?: string;
  readonly bytes?: number;
  readonly storageKey?: string;
  readonly scanStatus?: string;
}

function assetInsertParams(input: AssetInput): unknown[] {
  return [
    input.id ?? randomUUID(),
    input.workspaceId,
    input.sha256 ?? randomBytes(32).toString('hex'),
    input.kind ?? 'image',
    input.mime ?? 'image/png',
    input.bytes ?? 123,
    input.storageKey ?? `assets/${randomUUID()}`,
    input.scanStatus ?? 'clean',
  ];
}

const ASSET_INSERT = `
  INSERT INTO assets (id, workspace_id, sha256, kind, mime, bytes, storage_key, scan_status)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  RETURNING id
`;

async function createAsset(client: PoolClient, input: AssetInput): Promise<string> {
  const params = assetInsertParams(input);
  await client.query(ASSET_INSERT, params);
  return params[0] as string;
}

function draftInsertParams(widgetId: string, overrides: Record<string, unknown> = {}): unknown[] {
  return [
    widgetId,
    overrides.revision ?? 0,
    overrides.schemaVersion ?? 1,
    JSON.stringify(overrides.config ?? { title: 'Draft' }),
    overrides.baseVersionNumber ?? null,
    overrides.updatedBy ?? null,
  ];
}

const DRAFT_INSERT = `
  INSERT INTO widget_drafts (widget_id, revision, schema_version, config, base_version_number, updated_by)
  VALUES ($1, $2, $3, $4::jsonb, $5, $6)
`;

const AUDIT_INSERT = `
  INSERT INTO audit_logs (
    id, workspace_id, actor_type, actor_id, action, resource_type, resource_id,
    metadata, request_id
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
  RETURNING id
`;

function auditParams(overrides: Record<string, unknown> = {}): unknown[] {
  return [
    overrides.id ?? randomUUID(),
    overrides.workspaceId,
    overrides.actorType ?? 'user',
    overrides.actorId ?? randomUUID(),
    overrides.action ?? 'widget.created',
    overrides.resourceType ?? 'widget',
    overrides.resourceId ?? randomUUID(),
    JSON.stringify(overrides.metadata ?? {}),
    overrides.requestId ?? 'req_01JTEST1234',
  ];
}

const OUTBOX_INSERT = `
  INSERT INTO outbox_events (
    id, workspace_id, aggregate_type, aggregate_id, event_type, payload, attempts
  ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
  RETURNING id
`;

function outboxParams(overrides: Record<string, unknown> = {}): unknown[] {
  return [
    overrides.id ?? randomUUID(),
    overrides.workspaceId,
    overrides.aggregateType ?? 'widget',
    overrides.aggregateId ?? randomUUID(),
    overrides.eventType ?? 'widget.published',
    JSON.stringify(overrides.payload ?? { publicId: 'wf_test' }),
    overrides.attempts ?? 0,
  ];
}

const IDEMPOTENCY_INSERT = `
  INSERT INTO idempotency_keys (
    workspace_id, principal_id, key, endpoint, resolved_path, request_fingerprint,
    status_code, response_body, completed_at, expires_at
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
  RETURNING key
`;

interface IdempotencyInput {
  readonly workspaceId: string;
  readonly principalId?: string;
  readonly key?: string;
  readonly endpoint?: string;
  readonly resolvedPath?: string;
  readonly fingerprint?: string;
  readonly statusCode?: number | null;
  readonly responseBody?: unknown;
  readonly completedAt?: string | null;
  readonly expiresAt?: string | null;
}

function idempotencyParams(input: IdempotencyInput): unknown[] {
  return [
    input.workspaceId,
    input.principalId ?? randomUUID(),
    input.key ?? `idem_${randomUUID()}`,
    input.endpoint ?? '/widgets/{widgetId}/publish',
    input.resolvedPath ?? `/v1/workspaces/${input.workspaceId}/widgets/wid/publish`,
    input.fingerprint ?? 'c'.repeat(64),
    input.statusCode === undefined ? 201 : input.statusCode,
    JSON.stringify(input.responseBody ?? { changed: true }),
    input.completedAt === undefined ? '2027-01-01T10:00:00.000Z' : input.completedAt,
    input.expiresAt === undefined ? '2027-01-02T10:00:00.000Z' : input.expiresAt,
  ];
}

async function expectIdempotencyError(
  client: PoolClient,
  input: IdempotencyInput,
  matcher: RegExp,
): Promise<void> {
  await expectSqlError(client, IDEMPOTENCY_INSERT, idempotencyParams(input), matcher);
}

function collectPlanIndexNames(node: unknown, names: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectPlanIndexNames(item, names);
    }
    return names;
  }
  if (node !== null && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (typeof record['Index Name'] === 'string') {
      names.push(record['Index Name']);
    }
    if (record.Plan !== undefined) {
      collectPlanIndexNames(record.Plan, names);
    }
    if (record.Plans !== undefined) {
      collectPlanIndexNames(record.Plans, names);
    }
  }
  return names;
}

async function explainIndexNames(
  client: PoolClient,
  sql: string,
  values: unknown[],
): Promise<string[]> {
  await client.query('SET LOCAL enable_seqscan = off');
  const result = await client.query(`EXPLAIN (FORMAT JSON) ${sql}`, values);
  const raw = (result.rows[0] as Record<string, unknown>)['QUERY PLAN'];
  const plan: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return collectPlanIndexNames(plan);
}

describe('Phase 0.2 baseline migration', () => {
  it('applied the baseline migration and created the expected tables, triggers, and indexes', async () => {
    const migration = await pool.query(
      `SELECT migration_name, finished_at, rolled_back_at
       FROM _prisma_migrations
       WHERE migration_name = $1`,
      [BASELINE_MIGRATION],
    );
    expect(migration.rowCount).toBe(1);
    expect(migration.rows[0].finished_at).not.toBeNull();
    expect(migration.rows[0].rolled_back_at).toBeNull();

    for (const table of [
      'users',
      'workspaces',
      'memberships',
      'widgets',
      'widget_drafts',
      'widget_versions',
      'assets',
      'widget_version_assets',
      'audit_logs',
      'outbox_events',
      'idempotency_keys',
    ]) {
      const result = await pool.query('SELECT to_regclass($1) AS oid', [`public.${table}`]);
      expect(result.rows[0].oid, `table ${table}`).not.toBeNull();
    }

    const triggers = await pool.query(
      `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
       ('widget_versions_prevent_update', 'audit_logs_append_only') ORDER BY tgname`,
    );
    expect(triggers.rows.map((row) => row.tgname)).toEqual([
      'audit_logs_append_only',
      'widget_versions_prevent_update',
    ]);

    const indexes = await pool.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname IN ('widgets_workspace_active_listing_idx', 'outbox_events_claim_idx')
       ORDER BY indexname`,
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual([
      'outbox_events_claim_idx',
      'widgets_workspace_active_listing_idx',
    ]);
  });

  it('accepts a valid widget/draft/version/asset/pin/audit/outbox/idempotency graph', async () => {
    await withRollback(async (client) => {
      const workspaceId = await createWorkspace(client);
      const userId = await createUser(client);
      await client.query(
        'INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, $3)',
        [workspaceId, userId, 'owner'],
      );
      const widgetId = await createWidget(client, { workspaceId, createdBy: userId });
      await client.query(DRAFT_INSERT, draftInsertParams(widgetId, { updatedBy: userId }));
      const versionId = await createVersion(client, {
        workspaceId,
        widgetId,
        publishedBy: userId,
      });
      await client.query(
        `UPDATE widgets
         SET latest_version_number = 1, published_version_number = 1
         WHERE id = $1`,
        [widgetId],
      );
      const assetId = await createAsset(client, { workspaceId });
      await client.query(
        `INSERT INTO widget_version_assets (workspace_id, version_id, asset_id)
         VALUES ($1, $2, $3)`,
        [workspaceId, versionId, assetId],
      );
      await client.query(
        AUDIT_INSERT,
        auditParams({ workspaceId, actorId: userId, resourceId: widgetId }),
      );
      await client.query(OUTBOX_INSERT, outboxParams({ workspaceId, aggregateId: widgetId }));
      await client.query(IDEMPOTENCY_INSERT, idempotencyParams({ workspaceId }));

      const live = await client.query(
        `SELECT w.public_id, w.published_version_number, v.manifest_hash
         FROM widgets w
         JOIN widget_versions v
           ON v.widget_id = w.id AND v.version_number = w.published_version_number
         WHERE w.id = $1`,
        [widgetId],
      );
      expect(live.rowCount).toBe(1);
      expect(live.rows[0].published_version_number).toBe(1);

      const pinCount = await client.query(
        'SELECT count(*)::int AS count FROM widget_version_assets WHERE version_id = $1',
        [versionId],
      );
      expect(pinCount.rows[0].count).toBe(1);
    });
  });

  it('enforces live-pointer composite FK, check, and delete behavior', async () => {
    await withRollback(async (client) => {
      const workspaceId = await createWorkspace(client);
      const widgetId = await createWidget(client, { workspaceId });

      await expectSqlError(
        client,
        `UPDATE widgets SET latest_version_number = 1, published_version_number = 1 WHERE id = $1`,
        [widgetId],
        /widgets_id_published_version_number_fkey/,
      );

      const versionOneId = await createVersion(client, {
        workspaceId,
        widgetId,
        versionNumber: 1,
      });
      await client.query(
        `UPDATE widgets SET latest_version_number = 1, published_version_number = 1 WHERE id = $1`,
        [widgetId],
      );

      const otherWidgetId = await createWidget(client, { workspaceId, latestVersionNumber: 1 });
      await expectSqlError(
        client,
        'UPDATE widgets SET published_version_number = 1 WHERE id = $1',
        [otherWidgetId],
        /widgets_id_published_version_number_fkey/,
      );

      await createVersion(client, { workspaceId, widgetId, versionNumber: 2 });
      await expectSqlError(
        client,
        'UPDATE widgets SET published_version_number = 2 WHERE id = $1',
        [widgetId],
        /widgets_published_version_check/,
      );

      await expectSqlError(
        client,
        'DELETE FROM widget_versions WHERE id = $1',
        [versionOneId],
        /widgets_id_published_version_number_fkey/,
      );

      // Deleting the child widget row cascades to its versions and draft.
      await client.query('DELETE FROM widgets WHERE id = $1', [widgetId]);
      const remainingVersions = await client.query(
        'SELECT count(*)::int AS count FROM widget_versions WHERE widget_id = $1',
        [widgetId],
      );
      expect(remainingVersions.rows[0].count).toBe(0);
    });
  });

  it('denies any UPDATE of widget_versions via the immutability trigger', async () => {
    await withRollback(async (client) => {
      const workspaceId = await createWorkspace(client);
      const widgetId = await createWidget(client, { workspaceId });
      const versionId = await createVersion(client, { workspaceId, widgetId });

      await expectSqlError(
        client,
        'UPDATE widget_versions SET note = $1 WHERE id = $2',
        ['changed', versionId],
        /widget_versions rows are immutable/,
      );
      await expectSqlError(
        client,
        'UPDATE widget_versions SET note = note WHERE id = $1',
        [versionId],
        /widget_versions rows are immutable/,
      );
      await createVersion(client, { workspaceId, widgetId, versionNumber: 2 });
    });
  });

  it('enforces widget version checks and uniqueness', async () => {
    await withRollback(async (client) => {
      const workspaceId = await createWorkspace(client);
      const widgetId = await createWidget(client, { workspaceId });

      await expectVersionInsertError(
        client,
        { workspaceId, widgetId, versionNumber: 0 },
        /widget_versions_version_number_check/,
      );
      await expectVersionInsertError(
        client,
        { workspaceId, widgetId, runtimeMode: 'light-dom' },
        /widget_versions_runtime_mode_check/,
      );
      await expectVersionInsertError(
        client,
        { workspaceId, widgetId, manifestHash: 'B'.repeat(64) },
        /widget_versions_manifest_hash_check/,
      );
      await expectVersionInsertError(
        client,
        { workspaceId, widgetId, contentDigest: 'x'.repeat(64) },
        /widget_versions_content_digest_check/,
      );
      await expectVersionInsertError(
        client,
        { workspaceId, widgetId, manifest: 'x'.repeat(327_681) },
        /widget_versions_manifest_size_check/,
      );
      await expectVersionInsertError(
        client,
        { workspaceId, widgetId, note: 'n'.repeat(281) },
        /value too long/i,
      );

      await createVersion(client, { workspaceId, widgetId, versionNumber: 1 });
      await expectVersionInsertError(
        client,
        { workspaceId, widgetId, versionNumber: 1 },
        /widget_versions_widget_id_version_number_key|duplicate key/i,
      );
    });
  });

  it('rejects cross-workspace version/asset pins and protects pinned assets', async () => {
    await withRollback(async (client) => {
      const workspaceA = await createWorkspace(client, randomUUID(), 'Workspace A');
      const workspaceB = await createWorkspace(client, randomUUID(), 'Workspace B');
      const widgetA = await createWidget(client, { workspaceId: workspaceA });
      const versionA = await createVersion(client, { workspaceId: workspaceA, widgetId: widgetA });
      const assetA = await createAsset(client, { workspaceId: workspaceA });
      const assetB = await createAsset(client, { workspaceId: workspaceB });

      await expectSqlError(
        client,
        `INSERT INTO widget_version_assets (workspace_id, version_id, asset_id) VALUES ($1, $2, $3)`,
        [workspaceA, versionA, assetB],
        /widget_version_assets_workspace_id_asset_id_fkey/,
      );
      await expectSqlError(
        client,
        `INSERT INTO widget_version_assets (workspace_id, version_id, asset_id) VALUES ($1, $2, $3)`,
        [workspaceB, versionA, assetB],
        /widget_version_assets_workspace_id_version_id_fkey/,
      );

      await client.query(
        `INSERT INTO widget_version_assets (workspace_id, version_id, asset_id) VALUES ($1, $2, $3)`,
        [workspaceA, versionA, assetA],
      );
      await expectSqlError(
        client,
        'DELETE FROM assets WHERE id = $1',
        [assetA],
        /widget_version_assets_workspace_id_asset_id_fkey/,
      );

      await client.query('DELETE FROM widget_versions WHERE id = $1', [versionA]);
      const pinRows = await client.query(
        'SELECT count(*)::int AS count FROM widget_version_assets WHERE version_id = $1',
        [versionA],
      );
      expect(pinRows.rows[0].count).toBe(0);
      await client.query('DELETE FROM assets WHERE id = $1', [assetA]);
    });
  });

  it('enforces widget, membership, draft, and asset invariants', async () => {
    await withRollback(async (client) => {
      const workspaceId = await createWorkspace(client);
      const userId = await createUser(client);

      await expectWidgetInsertError(
        client,
        { workspaceId, publicId: 'wf_short' },
        /widgets_public_id_check/,
      );
      await expectWidgetInsertError(
        client,
        { workspaceId, deliveryId: 'wd_short' },
        /widgets_delivery_id_check/,
      );
      await expectWidgetInsertError(
        client,
        { workspaceId, allowedDomains: { not: 'an-array' } },
        /widgets_allowed_domains_array_check/,
      );
      await expectWidgetInsertError(
        client,
        { workspaceId, name: '   ' },
        /widgets_name_length_check/,
      );
      await expectWidgetInsertError(
        client,
        { workspaceId, latestVersionNumber: -1 },
        /widgets_latest_version_check/,
      );

      await expectSqlError(
        client,
        'INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, $3)',
        [workspaceId, userId, 'superuser'],
        /memberships_role_check/,
      );

      const widgetId = await createWidget(client, { workspaceId });
      await expectSqlError(
        client,
        DRAFT_INSERT,
        draftInsertParams(widgetId, { revision: -1 }),
        /widget_drafts_revision_check/,
      );
      await expectSqlError(
        client,
        DRAFT_INSERT,
        draftInsertParams(widgetId, { schemaVersion: 0 }),
        /widget_drafts_schema_version_check/,
      );
      await expectSqlError(
        client,
        DRAFT_INSERT,
        draftInsertParams(widgetId, { baseVersionNumber: 0 }),
        /widget_drafts_base_version_check/,
      );
      await expectSqlError(
        client,
        DRAFT_INSERT,
        draftInsertParams(widgetId, { config: [] }),
        /widget_drafts_config_object_check/,
      );
      const oversizedConfig = { blob: randomBytes(500_000).toString('base64') };
      await expectSqlError(
        client,
        DRAFT_INSERT,
        draftInsertParams(widgetId, { config: oversizedConfig }),
        /widget_drafts_config_size_check/,
      );

      await expectSqlError(
        client,
        ASSET_INSERT,
        assetInsertParams({ workspaceId, sha256: 'not-a-sha256' }),
        /assets_sha256_check/,
      );
      await expectSqlError(
        client,
        ASSET_INSERT,
        assetInsertParams({ workspaceId, kind: 'video' }),
        /assets_kind_check/,
      );
      await expectSqlError(
        client,
        ASSET_INSERT,
        assetInsertParams({ workspaceId, bytes: 0 }),
        /assets_bytes_check/,
      );
      await expectSqlError(
        client,
        ASSET_INSERT,
        assetInsertParams({ workspaceId, mime: '   ' }),
        /assets_mime_check/,
      );
      await expectSqlError(
        client,
        ASSET_INSERT,
        assetInsertParams({ workspaceId, scanStatus: 'unknown' }),
        /assets_scan_status_check/,
      );

      const sha256 = randomBytes(32).toString('hex');
      await createAsset(client, { workspaceId, sha256 });
      await expectSqlError(
        client,
        ASSET_INSERT,
        assetInsertParams({ workspaceId, sha256 }),
        /assets_workspace_id_sha256_key|duplicate key/i,
      );
    });
  });

  it('enforces audit-log append-only behavior and outbox/idempotency invariants', async () => {
    await withRollback(async (client) => {
      const workspaceId = await createWorkspace(client);
      const userId = await createUser(client);

      const auditId = randomUUID();
      await client.query(AUDIT_INSERT, auditParams({ workspaceId, id: auditId }));
      await expectSqlError(
        client,
        `UPDATE audit_logs SET action = 'changed' WHERE id = $1`,
        [auditId],
        /audit_logs is append-only/,
      );
      await expectSqlError(
        client,
        'DELETE FROM audit_logs WHERE id = $1',
        [auditId],
        /audit_logs is append-only/,
      );
      await expectSqlError(
        client,
        AUDIT_INSERT,
        auditParams({ workspaceId, actorType: 'robot' }),
        /audit_logs_actor_type_check/,
      );
      await expectSqlError(
        client,
        AUDIT_INSERT,
        auditParams({ workspaceId, metadata: [] }),
        /audit_logs_metadata_object_check/,
      );

      await expectSqlError(
        client,
        OUTBOX_INSERT,
        outboxParams({ workspaceId, eventType: 'widget.publish_noop' }),
        /outbox_events_event_type_check/,
      );
      await expectSqlError(
        client,
        OUTBOX_INSERT,
        outboxParams({ workspaceId, attempts: -1 }),
        /outbox_events_attempts_check/,
      );
      await expectSqlError(
        client,
        OUTBOX_INSERT,
        outboxParams({ workspaceId, payload: [] }),
        /outbox_events_payload_object_check/,
      );
      await client.query(OUTBOX_INSERT, outboxParams({ workspaceId }));

      const principalId = randomUUID();
      const key = `idem_${randomUUID()}`;
      await client.query(IDEMPOTENCY_INSERT, idempotencyParams({ workspaceId, principalId, key }));
      await expectSqlError(
        client,
        IDEMPOTENCY_INSERT,
        idempotencyParams({ workspaceId, principalId, key }),
        /idempotency_keys_pkey|duplicate key/i,
      );
      await client.query(
        IDEMPOTENCY_INSERT,
        idempotencyParams({ workspaceId, principalId: userId, key }),
      );
      await expectIdempotencyError(
        client,
        { workspaceId, principalId, key: 'short' },
        /idempotency_keys_key_check/,
      );
      await expectIdempotencyError(
        client,
        { workspaceId, principalId, key: `idem_${randomUUID()}`, fingerprint: 'C'.repeat(64) },
        /idempotency_keys_fingerprint_check/,
      );
      await expectIdempotencyError(
        client,
        { workspaceId, principalId, key: `idem_${randomUUID()}`, statusCode: 99 },
        /idempotency_keys_status_code_check/,
      );
      await expectIdempotencyError(
        client,
        {
          workspaceId,
          principalId,
          key: `idem_${randomUUID()}`,
          statusCode: 201,
          completedAt: null,
          expiresAt: null,
        },
        /idempotency_keys_completion_check/,
      );
      await expectIdempotencyError(
        client,
        {
          workspaceId,
          principalId,
          key: `idem_${randomUUID()}`,
          completedAt: '2027-01-01T10:00:00.000Z',
          expiresAt: '2027-01-01T10:00:00.000Z',
        },
        /idempotency_keys_expiry_check/,
      );
    });
  });

  it('plans the partial listing and outbox claim queries with their partial indexes', async () => {
    await withRollback(async (client) => {
      const workspaceId = await createWorkspace(client);
      await createWidget(client, { workspaceId });
      await client.query(OUTBOX_INSERT, outboxParams({ workspaceId }));

      const indexDefs = await client.query(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname IN ('widgets_workspace_active_listing_idx', 'outbox_events_claim_idx')`,
      );
      const definitions = new Map<string, string>(
        indexDefs.rows.map((row) => [row.indexname as string, row.indexdef as string]),
      );
      expect(definitions.get('widgets_workspace_active_listing_idx')).toMatch(
        /WHERE \(deleted_at IS NULL\)/,
      );
      expect(definitions.get('outbox_events_claim_idx')).toMatch(
        /WHERE \(\(processed_at IS NULL\) AND \(dead_lettered_at IS NULL\)\)/,
      );

      const listingIndexes = await explainIndexNames(
        client,
        `SELECT id FROM widgets
         WHERE workspace_id = $1 AND deleted_at IS NULL
         ORDER BY updated_at DESC, id
         LIMIT 20`,
        [workspaceId],
      );
      expect(listingIndexes).toContain('widgets_workspace_active_listing_idx');

      const claimIndexes = await explainIndexNames(
        client,
        `SELECT id FROM outbox_events
         WHERE processed_at IS NULL AND dead_lettered_at IS NULL AND next_attempt_at <= now()
         ORDER BY next_attempt_at
         LIMIT 10
         FOR UPDATE SKIP LOCKED`,
        [],
      );
      expect(claimIndexes).toContain('outbox_events_claim_idx');
    });
  });
});

describe('purge/restore lock ordering (baseline locking plan)', () => {
  it('serializes widget row locks and lets a waiter proceed after the holder releases', async () => {
    const workspaceId = randomUUID();
    const widgetId = randomUUID();
    const first = await pool.connect();
    const second = await pool.connect();
    let created = false;

    try {
      await pool.query('INSERT INTO workspaces (id, name) VALUES ($1, $2)', [
        workspaceId,
        'Lock ordering workspace',
      ]);
      await pool.query(WIDGET_INSERT, widgetInsertParams({ id: widgetId, workspaceId }));
      created = true;

      await first.query('BEGIN');
      await first.query('SELECT id FROM widgets WHERE id = $1 FOR UPDATE', [widgetId]);

      await second.query('BEGIN');
      await expectSqlError(
        second,
        'SELECT id FROM widgets WHERE id = $1 FOR UPDATE NOWAIT',
        [widgetId],
        /could not obtain lock/i,
      );

      await first.query('ROLLBACK');
      const acquired = await second.query(
        'SELECT id FROM widgets WHERE id = $1 FOR UPDATE NOWAIT',
        [widgetId],
      );
      expect(acquired.rowCount).toBe(1);
      await second.query('ROLLBACK');
    } finally {
      try {
        await first.query('ROLLBACK');
      } catch {
        // already rolled back
      }
      try {
        await second.query('ROLLBACK');
      } catch {
        // already rolled back
      }
      first.release();
      second.release();
      if (created) {
        await pool.query('DELETE FROM widgets WHERE id = $1', [widgetId]);
        await pool.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
      }
    }
  });
});
