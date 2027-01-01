import { assertNonEmptyTrimmed, type SqlClient } from './sql.js';

/**
 * Row-lock and asset pin/GC helpers.
 *
 * Lock ordering convention for publishing transactions:
 *   1. widget row (`FOR UPDATE`)
 *   2. draft row (`FOR UPDATE`)
 *   3. referenced asset rows in ascending id order (`FOR KEY SHARE`) before inserting pins
 *
 * Asset GC locks a single asset row `FOR UPDATE` and re-checks pins under the lock.
 * `FOR UPDATE` conflicts with publish's `FOR KEY SHARE`, so a concurrent publish and GC
 * serialize on the asset row: whichever commits first decides the outcome (pinned or gone).
 */

export interface WidgetRow {
  readonly id: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly typeId: string;
  readonly publicId: string;
  readonly deliveryId: string;
  readonly latestVersionNumber: number;
  readonly publishedVersionNumber: number | null;
  readonly allowedDomains: unknown;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface WidgetDraftRow {
  readonly widgetId: string;
  readonly revision: number;
  readonly schemaVersion: number;
  readonly config: unknown;
  readonly baseVersionNumber: number | null;
  readonly updatedBy: string | null;
  readonly updatedAt: Date;
}

export interface AssetRow {
  readonly id: string;
  readonly workspaceId: string;
  readonly sha256: string;
  readonly kind: string;
  readonly mime: string;
  readonly bytes: number;
  readonly storageKey: string;
  readonly scanStatus: string;
  readonly createdAt: Date;
  readonly deletedAt: Date | null;
}

export interface LockWidgetInput {
  readonly workspaceId: string;
  readonly widgetId: string;
  /** Use `FOR UPDATE NOWAIT` so a competing lock fails fast instead of waiting. */
  readonly nowait?: boolean;
}

function assertLockWidgetInput(input: LockWidgetInput): void {
  assertNonEmptyTrimmed(input.workspaceId, 'workspaceId');
  assertNonEmptyTrimmed(input.widgetId, 'widgetId');
}

/**
 * Locks one widget row `FOR UPDATE` scoped to its workspace. Returns `null` when no widget
 * with `(workspaceId, widgetId)` exists (including cross-workspace IDs). Soft-deleted
 * widgets are returned so callers can apply restore/purge policy under the lock.
 */
export async function lockWidgetForUpdate(
  tx: SqlClient,
  input: LockWidgetInput,
): Promise<WidgetRow | null> {
  assertLockWidgetInput(input);
  const rows =
    input.nowait === true
      ? await tx.$queryRaw<WidgetRow[]>`
          SELECT id, workspace_id AS "workspaceId", name, type_id AS "typeId",
                 public_id AS "publicId", delivery_id AS "deliveryId",
                 latest_version_number AS "latestVersionNumber",
                 published_version_number AS "publishedVersionNumber",
                 allowed_domains AS "allowedDomains", created_by AS "createdBy",
                 created_at AS "createdAt", updated_at AS "updatedAt",
                 deleted_at AS "deletedAt"
          FROM widgets
          WHERE id = ${input.widgetId}::uuid AND workspace_id = ${input.workspaceId}::uuid
          FOR UPDATE NOWAIT
        `
      : await tx.$queryRaw<WidgetRow[]>`
          SELECT id, workspace_id AS "workspaceId", name, type_id AS "typeId",
                 public_id AS "publicId", delivery_id AS "deliveryId",
                 latest_version_number AS "latestVersionNumber",
                 published_version_number AS "publishedVersionNumber",
                 allowed_domains AS "allowedDomains", created_by AS "createdBy",
                 created_at AS "createdAt", updated_at AS "updatedAt",
                 deleted_at AS "deletedAt"
          FROM widgets
          WHERE id = ${input.widgetId}::uuid AND workspace_id = ${input.workspaceId}::uuid
          FOR UPDATE
        `;
  return rows[0] ?? null;
}

export interface LockDraftInput {
  readonly widgetId: string;
  /** Use `FOR UPDATE NOWAIT` so a competing lock fails fast instead of waiting. */
  readonly nowait?: boolean;
}

/**
 * Locks the widget's draft row `FOR UPDATE`. Callers should lock the widget row first
 * (`lockWidgetForUpdate` / `lockWidgetAndDraftForUpdate`) to keep one global lock order.
 */
export async function lockDraftForUpdate(
  tx: SqlClient,
  input: LockDraftInput,
): Promise<WidgetDraftRow | null> {
  assertNonEmptyTrimmed(input.widgetId, 'widgetId');
  const rows =
    input.nowait === true
      ? await tx.$queryRaw<WidgetDraftRow[]>`
          SELECT widget_id AS "widgetId", revision, schema_version AS "schemaVersion",
                 config, base_version_number AS "baseVersionNumber",
                 updated_by AS "updatedBy", updated_at AS "updatedAt"
          FROM widget_drafts
          WHERE widget_id = ${input.widgetId}::uuid
          FOR UPDATE NOWAIT
        `
      : await tx.$queryRaw<WidgetDraftRow[]>`
          SELECT widget_id AS "widgetId", revision, schema_version AS "schemaVersion",
                 config, base_version_number AS "baseVersionNumber",
                 updated_by AS "updatedBy", updated_at AS "updatedAt"
          FROM widget_drafts
          WHERE widget_id = ${input.widgetId}::uuid
          FOR UPDATE
        `;
  return rows[0] ?? null;
}

export type LockWidgetAndDraftInput = LockWidgetInput;

export interface LockedWidgetWithDraft {
  readonly widget: WidgetRow;
  readonly draft: WidgetDraftRow | null;
}

/**
 * Locks the widget row, then its draft row (consistent lock order). Returns `null` when the
 * widget does not exist in the workspace; `draft` is `null` when no draft row exists.
 */
export async function lockWidgetAndDraftForUpdate(
  tx: SqlClient,
  input: LockWidgetAndDraftInput,
): Promise<LockedWidgetWithDraft | null> {
  const widget = await lockWidgetForUpdate(tx, input);
  if (widget === null) {
    return null;
  }
  const draft = await lockDraftForUpdate(tx, {
    widgetId: input.widgetId,
    ...(input.nowait === true ? { nowait: true } : {}),
  });
  return { widget, draft };
}

function normalizeAssetIds(assetIds: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const assetId of assetIds) {
    assertNonEmptyTrimmed(assetId, 'assetId');
    unique.add(assetId);
  }
  return [...unique].sort();
}

export interface LockAssetsInput {
  readonly workspaceId: string;
  readonly assetIds: readonly string[];
}

/**
 * Locks referenced asset rows `FOR KEY SHARE` in ascending id order (duplicates removed).
 * Publish calls this before inserting `widget_version_assets` pins so a concurrent GC
 * (`FOR UPDATE`) cannot delete an asset between validation and pinning. Returns only rows
 * that exist in the workspace; callers must verify every requested asset was returned.
 */
export async function lockAssetsForShare(
  tx: SqlClient,
  input: LockAssetsInput,
): Promise<AssetRow[]> {
  assertNonEmptyTrimmed(input.workspaceId, 'workspaceId');
  const assetIds = normalizeAssetIds(input.assetIds);
  if (assetIds.length === 0) {
    return [];
  }
  return tx.$queryRaw<AssetRow[]>`
    SELECT id, workspace_id AS "workspaceId", sha256, kind, mime, bytes,
           storage_key AS "storageKey", scan_status AS "scanStatus",
           created_at AS "createdAt", deleted_at AS "deletedAt"
    FROM assets
    WHERE workspace_id = ${input.workspaceId}::uuid
      AND id = ANY(${assetIds}::uuid[])
    ORDER BY id ASC
    FOR KEY SHARE
  `;
}

export interface InsertVersionAssetPinsInput {
  readonly workspaceId: string;
  readonly versionId: string;
  readonly assetIds: readonly string[];
}

/**
 * Inserts `widget_version_assets` pins for a newly created version (duplicates removed,
 * inserted in ascending asset id order). Callers must lock the assets with
 * `lockAssetsForShare` first. Returns the number of pins inserted (0 for an empty list).
 */
export async function insertVersionAssetPins(
  tx: SqlClient,
  input: InsertVersionAssetPinsInput,
): Promise<number> {
  assertNonEmptyTrimmed(input.workspaceId, 'workspaceId');
  assertNonEmptyTrimmed(input.versionId, 'versionId');
  const assetIds = normalizeAssetIds(input.assetIds);
  if (assetIds.length === 0) {
    return 0;
  }
  const rows = await tx.$queryRaw<{ assetId: string }[]>`
    INSERT INTO widget_version_assets (workspace_id, version_id, asset_id)
    SELECT ${input.workspaceId}::uuid, ${input.versionId}::uuid, pinned.asset_id
    FROM unnest(${assetIds}::uuid[]) AS pinned(asset_id)
    RETURNING asset_id AS "assetId"
  `;
  return rows.length;
}

export interface LockAssetInput {
  readonly workspaceId: string;
  readonly assetId: string;
}

/**
 * Locks one asset row `FOR UPDATE` scoped to its workspace (used by GC). Returns `null`
 * when no asset with `(workspaceId, assetId)` exists.
 */
export async function lockAssetForUpdate(
  tx: SqlClient,
  input: LockAssetInput,
): Promise<AssetRow | null> {
  assertNonEmptyTrimmed(input.workspaceId, 'workspaceId');
  assertNonEmptyTrimmed(input.assetId, 'assetId');
  const rows = await tx.$queryRaw<AssetRow[]>`
    SELECT id, workspace_id AS "workspaceId", sha256, kind, mime, bytes,
           storage_key AS "storageKey", scan_status AS "scanStatus",
           created_at AS "createdAt", deleted_at AS "deletedAt"
    FROM assets
    WHERE workspace_id = ${input.workspaceId}::uuid AND id = ${input.assetId}::uuid
    FOR UPDATE
  `;
  return rows[0] ?? null;
}

export type DeleteUnreferencedAssetResult = 'deleted' | 'pinned' | 'not_found';

/**
 * Asset GC primitive: locks the asset row `FOR UPDATE`, re-checks
 * `widget_version_assets` under the lock, and deletes the asset only when no version pins
 * it. A publish holding `FOR KEY SHARE` and inserting pins either commits first (this call
 * then returns `pinned`) or rolled back (this call deletes the asset). Callers decide
 * soft-delete/grace eligibility before invoking this helper.
 */
export async function deleteUnreferencedAsset(
  tx: SqlClient,
  input: LockAssetInput,
): Promise<DeleteUnreferencedAssetResult> {
  const asset = await lockAssetForUpdate(tx, input);
  if (asset === null) {
    return 'not_found';
  }
  const pins = await tx.$queryRaw<{ pinned: number }[]>`
    SELECT 1 AS pinned
    FROM widget_version_assets
    WHERE workspace_id = ${input.workspaceId}::uuid AND asset_id = ${input.assetId}::uuid
    LIMIT 1
  `;
  if (pins.length > 0) {
    return 'pinned';
  }
  await tx.$executeRaw`
    DELETE FROM assets
    WHERE workspace_id = ${input.workspaceId}::uuid AND id = ${input.assetId}::uuid
  `;
  return 'deleted';
}
