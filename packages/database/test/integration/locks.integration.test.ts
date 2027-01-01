import { randomUUID } from 'node:crypto';

import { afterAll, describe, expect, it } from 'vitest';

import {
  createDatabaseClient,
  deleteUnreferencedAsset,
  insertVersionAssetPins,
  lockAssetForUpdate,
  lockAssetsForShare,
  lockDraftForUpdate,
  lockWidgetAndDraftForUpdate,
  lockWidgetForUpdate,
  type DatabaseClient,
  type SqlClient,
} from '../../src/index.js';
import {
  cleanupWorkspace,
  errorText,
  insertAsset,
  insertDraft,
  insertVersion,
  insertWidget,
  insertWorkspace,
  isStillPending,
  TEST_DATABASE_URL,
} from './support.js';

const prisma = createDatabaseClient({ connectionString: TEST_DATABASE_URL });
const other = createDatabaseClient({ connectionString: TEST_DATABASE_URL });
const TX_OPTIONS = { timeout: 10_000, maxWait: 10_000 };
const T0 = new Date('2027-01-02T10:00:00.000Z');

afterAll(async () => {
  await prisma.$disconnect();
  await other.$disconnect();
});

async function countRows(
  client: SqlClient,
  table: 'widgets' | 'widget_drafts' | 'widget_versions' | 'widget_version_assets' | 'assets',
  whereColumn: 'id' | 'widget_id' | 'version_id',
  whereId: string,
): Promise<number> {
  let rows: { count: number }[];
  if (table === 'widgets' && whereColumn === 'id') {
    rows = await client.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM widgets WHERE id = ${whereId}::uuid
    `;
  } else if (table === 'widget_drafts' && whereColumn === 'widget_id') {
    rows = await client.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM widget_drafts WHERE widget_id = ${whereId}::uuid
    `;
  } else if (table === 'widget_versions' && whereColumn === 'widget_id') {
    rows = await client.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM widget_versions WHERE widget_id = ${whereId}::uuid
    `;
  } else if (table === 'widget_versions' && whereColumn === 'id') {
    rows = await client.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM widget_versions WHERE id = ${whereId}::uuid
    `;
  } else if (table === 'widget_version_assets' && whereColumn === 'version_id') {
    rows = await client.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM widget_version_assets WHERE version_id = ${whereId}::uuid
    `;
  } else if (table === 'assets' && whereColumn === 'id') {
    rows = await client.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM assets WHERE id = ${whereId}::uuid
    `;
  } else {
    throw new Error(`Unsupported count query: ${table}.${whereColumn}`);
  }
  return rows[0]?.count ?? 0;
}

type Ticket = {
  readonly acquired: Promise<void>;
  readonly release: () => void;
  readonly signal: () => void;
  readonly hold: Promise<void>;
};

function createTicket(): Ticket {
  let signal!: () => void;
  let release!: () => void;
  const acquired = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { acquired, release, signal, hold };
}

async function restoreWidget(
  client: DatabaseClient,
  workspaceId: string,
  widgetId: string,
  options: { nowait?: boolean } = {},
): Promise<'restored' | 'not_found' | 'not_deleted'> {
  return client.$transaction(async (tx): Promise<'restored' | 'not_found' | 'not_deleted'> => {
    const widget = await lockWidgetForUpdate(tx, {
      workspaceId,
      widgetId,
      ...(options.nowait === true ? { nowait: true } : {}),
    });
    if (widget === null) {
      return 'not_found';
    }
    if (widget.deletedAt === null) {
      return 'not_deleted';
    }
    await tx.$executeRaw`
      UPDATE widgets SET deleted_at = NULL
      WHERE id = ${widgetId}::uuid AND workspace_id = ${workspaceId}::uuid
    `;
    return 'restored';
  }, TX_OPTIONS);
}

async function purgeWidget(
  client: DatabaseClient,
  workspaceId: string,
  widgetId: string,
): Promise<'purged' | 'not_found' | 'not_deleted'> {
  return client.$transaction(async (tx): Promise<'purged' | 'not_found' | 'not_deleted'> => {
    const widget = await lockWidgetForUpdate(tx, { workspaceId, widgetId });
    if (widget === null) {
      return 'not_found';
    }
    if (widget.deletedAt === null) {
      return 'not_deleted';
    }
    await tx.$executeRaw`
      DELETE FROM widgets WHERE id = ${widgetId}::uuid AND workspace_id = ${workspaceId}::uuid
    `;
    return 'purged';
  }, TX_OPTIONS);
}

describe('widget and draft row-lock helpers', () => {
  it('locks a widget tenant-scoped with FOR UPDATE and returns full rows', async () => {
    const workspaceA = await insertWorkspace(prisma);
    const workspaceB = await insertWorkspace(prisma);
    try {
      const publicId = 'wf_AAAAAAAAAAAAAAAAAAAAAAAAAA';
      const widgetId = await insertWidget(prisma, { workspaceId: workspaceA, publicId });

      await prisma.$transaction(async (tx) => {
        const widget = await lockWidgetForUpdate(tx, { workspaceId: workspaceA, widgetId });
        expect(widget).toMatchObject({ id: widgetId, workspaceId: workspaceA, publicId });
        expect(widget?.createdAt).toBeInstanceOf(Date);
        // Cross-workspace and unknown IDs resolve to null instead of locking anything.
        expect(await lockWidgetForUpdate(tx, { workspaceId: workspaceB, widgetId })).toBeNull();
        expect(
          await lockWidgetForUpdate(tx, { workspaceId: workspaceA, widgetId: randomUUID() }),
        ).toBeNull();
      });
    } finally {
      await cleanupWorkspace(prisma, workspaceA);
      await cleanupWorkspace(prisma, workspaceB);
    }
  });

  it('locks widget then draft; a competing NOWAIT lock fails and a waiting lock sees the committed draft', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      await insertDraft(prisma, { widgetId, revision: 3 });
      const ticket = createTicket();

      const holder = prisma.$transaction(async (tx) => {
        const locked = await lockWidgetAndDraftForUpdate(tx, { workspaceId, widgetId });
        expect(locked?.widget.id).toBe(widgetId);
        expect(locked?.draft).toMatchObject({ widgetId, revision: 3 });
        ticket.signal();
        await ticket.hold;
        await tx.$executeRaw`
          UPDATE widget_drafts SET revision = 4 WHERE widget_id = ${widgetId}::uuid
        `;
        return 'holder-committed';
      }, TX_OPTIONS);
      await ticket.acquired;

      const nowaitError = await other
        .$transaction(async (tx) => {
          await lockWidgetAndDraftForUpdate(tx, { workspaceId, widgetId, nowait: true });
        }, TX_OPTIONS)
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(nowaitError).not.toBeNull();
      expect(errorText(nowaitError)).toMatch(/could not obtain lock/i);

      const waiting = other.$transaction(async (tx) => {
        const locked = await lockWidgetAndDraftForUpdate(tx, { workspaceId, widgetId });
        return locked?.draft?.revision ?? null;
      }, TX_OPTIONS);
      expect(await isStillPending(waiting, 250)).toBe(true);

      ticket.release();
      await expect(holder).resolves.toBe('holder-committed');
      await expect(waiting).resolves.toBe(4);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('returns null draft when absent and supports draft-only locking', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetWithDraft = await insertWidget(prisma, { workspaceId });
      const widgetWithoutDraft = await insertWidget(prisma, { workspaceId });
      await insertDraft(prisma, { widgetId: widgetWithDraft, revision: 7 });

      await prisma.$transaction(async (tx) => {
        const withDraft = await lockWidgetAndDraftForUpdate(tx, {
          workspaceId,
          widgetId: widgetWithDraft,
        });
        expect(withDraft?.draft?.revision).toBe(7);

        const withoutDraft = await lockWidgetAndDraftForUpdate(tx, {
          workspaceId,
          widgetId: widgetWithoutDraft,
        });
        expect(withoutDraft?.widget.id).toBe(widgetWithoutDraft);
        expect(withoutDraft?.draft).toBeNull();

        expect(await lockDraftForUpdate(tx, { widgetId: widgetWithoutDraft })).toBeNull();
        expect(
          await lockWidgetAndDraftForUpdate(tx, { workspaceId, widgetId: randomUUID() }),
        ).toBeNull();
      });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });
});

describe('asset pin and GC lock helpers', () => {
  it('publish holding FOR KEY SHARE wins: GC waits, then sees the committed pins and reports pinned', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const versionId = await insertVersion(prisma, { workspaceId, widgetId });
      const assetId = await insertAsset(prisma, { workspaceId });
      const ticket = createTicket();

      const publish = prisma.$transaction(async (tx) => {
        const locked = await lockAssetsForShare(tx, {
          workspaceId,
          assetIds: [assetId, assetId],
        });
        expect(locked.map((asset) => asset.id)).toEqual([assetId]);
        ticket.signal();
        await ticket.hold;
        return insertVersionAssetPins(tx, { workspaceId, versionId, assetIds: [assetId] });
      }, TX_OPTIONS);
      await ticket.acquired;

      const gc = other.$transaction(
        (tx) => deleteUnreferencedAsset(tx, { workspaceId, assetId }),
        TX_OPTIONS,
      );
      expect(await isStillPending(gc, 250)).toBe(true);

      ticket.release();
      await expect(publish).resolves.toBe(1);
      await expect(gc).resolves.toBe('pinned');

      await prisma.$transaction(async (tx) => {
        expect(await lockAssetForUpdate(tx, { workspaceId, assetId })).not.toBeNull();
        expect(await countRows(tx, 'widget_version_assets', 'version_id', versionId)).toBe(1);
      });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('GC holding FOR UPDATE wins: publish waits, then finds no asset to lock and inserts no pins', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId });
      const versionId = await insertVersion(prisma, { workspaceId, widgetId });
      const assetId = await insertAsset(prisma, { workspaceId });
      const ticket = createTicket();

      const gc = prisma.$transaction(async (tx) => {
        const locked = await lockAssetForUpdate(tx, { workspaceId, assetId });
        expect(locked?.id).toBe(assetId);
        ticket.signal();
        await ticket.hold;
        return deleteUnreferencedAsset(tx, { workspaceId, assetId });
      }, TX_OPTIONS);
      await ticket.acquired;

      const publish = other.$transaction(async (tx) => {
        const locked = await lockAssetsForShare(tx, { workspaceId, assetIds: [assetId] });
        return locked.map((asset) => asset.id);
      }, TX_OPTIONS);
      expect(await isStillPending(publish, 250)).toBe(true);

      ticket.release();
      await expect(gc).resolves.toBe('deleted');
      // The asset is gone when the publisher's share lock finally proceeds.
      await expect(publish).resolves.toEqual([]);
      expect(await countRows(prisma, 'assets', 'id', assetId)).toBe(0);
      expect(await countRows(prisma, 'widget_version_assets', 'version_id', versionId)).toBe(0);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('GC deletes an unpinned asset when a concurrent publisher rolls back', async () => {
    const workspaceId = await insertWorkspace(prisma);
    try {
      const assetId = await insertAsset(prisma, { workspaceId });
      const ticket = createTicket();

      const publish = prisma.$transaction(async (tx) => {
        const locked = await lockAssetsForShare(tx, { workspaceId, assetIds: [assetId] });
        expect(locked).toHaveLength(1);
        ticket.signal();
        await ticket.hold;
        throw new Error('simulated publish abort');
      }, TX_OPTIONS);
      const publishOutcome = publish.then(
        () => null,
        (error: unknown) => error,
      );
      await ticket.acquired;

      const gc = other.$transaction(
        (tx) => deleteUnreferencedAsset(tx, { workspaceId, assetId }),
        TX_OPTIONS,
      );
      expect(await isStillPending(gc, 250)).toBe(true);

      ticket.release();
      expect((await publishOutcome) as Error).toBeInstanceOf(Error);
      await expect(gc).resolves.toBe('deleted');
      expect(await countRows(prisma, 'assets', 'id', assetId)).toBe(0);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('reports pinned/not_found correctly across pinned, unpinned, and cross-workspace assets', async () => {
    const workspaceA = await insertWorkspace(prisma);
    const workspaceB = await insertWorkspace(prisma);
    try {
      const widgetId = await insertWidget(prisma, { workspaceId: workspaceA });
      const versionId = await insertVersion(prisma, { workspaceId: workspaceA, widgetId });
      const pinnedAsset = await insertAsset(prisma, { workspaceId: workspaceA });
      const looseAsset = await insertAsset(prisma, { workspaceId: workspaceA });

      await prisma.$transaction(async (tx) => {
        const locked = await lockAssetsForShare(tx, {
          workspaceId: workspaceA,
          assetIds: [pinnedAsset],
        });
        expect(locked).toHaveLength(1);
        expect(
          await insertVersionAssetPins(tx, {
            workspaceId: workspaceA,
            versionId,
            assetIds: [pinnedAsset, pinnedAsset],
          }),
        ).toBe(1);
      }, TX_OPTIONS);

      await expect(
        prisma.$transaction((tx) =>
          deleteUnreferencedAsset(tx, { workspaceId: workspaceA, assetId: pinnedAsset }),
        ),
      ).resolves.toBe('pinned');

      await expect(
        prisma.$transaction((tx) =>
          deleteUnreferencedAsset(tx, { workspaceId: workspaceB, assetId: pinnedAsset }),
        ),
      ).resolves.toBe('not_found');

      await expect(
        prisma.$transaction((tx) =>
          deleteUnreferencedAsset(tx, { workspaceId: workspaceA, assetId: randomUUID() }),
        ),
      ).resolves.toBe('not_found');

      await expect(
        prisma.$transaction((tx) =>
          deleteUnreferencedAsset(tx, { workspaceId: workspaceA, assetId: looseAsset }),
        ),
      ).resolves.toBe('deleted');

      expect(await countRows(prisma, 'assets', 'id', pinnedAsset)).toBe(1);
      expect(await countRows(prisma, 'assets', 'id', looseAsset)).toBe(0);
      expect(
        await insertVersionAssetPins(prisma, {
          workspaceId: workspaceA,
          versionId,
          assetIds: [],
        }),
      ).toBe(0);
    } finally {
      await cleanupWorkspace(prisma, workspaceA);
      await cleanupWorkspace(prisma, workspaceB);
    }
  });
});

describe('purge/restore lock-ordering races (Phase 0.3 worker test plan)', () => {
  async function createDeletedWidgetFixture(): Promise<{
    workspaceId: string;
    widgetId: string;
    versionId: string;
  }> {
    const workspaceId = await insertWorkspace(prisma);
    const widgetId = await insertWidget(prisma, {
      workspaceId,
      deletedAt: new Date(T0.getTime() - 24 * 60 * 60 * 1000),
    });
    await insertDraft(prisma, { widgetId });
    const versionId = await insertVersion(prisma, { workspaceId, widgetId });
    return { workspaceId, widgetId, versionId };
  }

  it('restore commits first: purge waits, re-reads, sees deletedAt NULL, and aborts without deleting', async () => {
    const { workspaceId, widgetId, versionId } = await createDeletedWidgetFixture();
    try {
      const ticket = createTicket();
      const restoreHolder = prisma.$transaction(async (tx) => {
        const widget = await lockWidgetForUpdate(tx, { workspaceId, widgetId });
        expect(widget?.deletedAt).toBeInstanceOf(Date);
        ticket.signal();
        await ticket.hold;
        await tx.$executeRaw`
          UPDATE widgets SET deleted_at = NULL WHERE id = ${widgetId}::uuid
        `;
        return 'restored' as const;
      }, TX_OPTIONS);
      await ticket.acquired;

      const purge = purgeWidget(other, workspaceId, widgetId);
      expect(await isStillPending(purge, 250)).toBe(true);

      ticket.release();
      await expect(restoreHolder).resolves.toBe('restored');
      await expect(purge).resolves.toBe('not_deleted');

      // No half-deleted widget: row, draft, and versions are intact and restored.
      await prisma.$transaction(async (tx) => {
        const widget = await lockWidgetForUpdate(tx, { workspaceId, widgetId });
        expect(widget?.deletedAt).toBeNull();
        expect(await countRows(tx, 'widget_drafts', 'widget_id', widgetId)).toBe(1);
        expect(await countRows(tx, 'widget_versions', 'widget_id', widgetId)).toBe(1);
        expect(await countRows(tx, 'widget_versions', 'id', versionId)).toBe(1);
      });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('purge commits first: restore waits on the lock, then finds no row (not_found) and never revives it', async () => {
    const { workspaceId, widgetId, versionId } = await createDeletedWidgetFixture();
    try {
      const ticket = createTicket();
      const purgeHolder = prisma.$transaction(async (tx) => {
        const widget = await lockWidgetForUpdate(tx, { workspaceId, widgetId });
        expect(widget?.deletedAt).toBeInstanceOf(Date);
        ticket.signal();
        await ticket.hold;
        await tx.$executeRaw`
          DELETE FROM widgets WHERE id = ${widgetId}::uuid
        `;
        return 'purged' as const;
      }, TX_OPTIONS);
      await ticket.acquired;

      const restore = restoreWidget(other, workspaceId, widgetId);
      expect(await isStillPending(restore, 250)).toBe(true);

      ticket.release();
      await expect(purgeHolder).resolves.toBe('purged');
      await expect(restore).resolves.toBe('not_found');

      expect(await countRows(prisma, 'widgets', 'id', widgetId)).toBe(0);
      expect(await countRows(prisma, 'widget_drafts', 'widget_id', widgetId)).toBe(0);
      expect(await countRows(prisma, 'widget_versions', 'widget_id', widgetId)).toBe(0);
      expect(await countRows(prisma, 'widget_versions', 'id', versionId)).toBe(0);
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });

  it('purge paused while holding the lock blocks restore NOWAIT and waiting restore; rollback lets restore proceed', async () => {
    const { workspaceId, widgetId } = await createDeletedWidgetFixture();
    try {
      const ticket = createTicket();
      const abortedPurge = prisma.$transaction(async (tx) => {
        const widget = await lockWidgetForUpdate(tx, { workspaceId, widgetId });
        expect(widget?.deletedAt).toBeInstanceOf(Date);
        ticket.signal();
        await ticket.hold;
        throw new Error('simulated purge abort');
      }, TX_OPTIONS);
      const abortedOutcome = abortedPurge.then(
        () => null,
        (error: unknown) => error,
      );
      await ticket.acquired;

      const nowaitError = await restoreWidget(other, workspaceId, widgetId, { nowait: true }).then(
        () => null,
        (error: unknown) => error,
      );
      expect(nowaitError).not.toBeNull();
      expect(errorText(nowaitError)).toMatch(/could not obtain lock/i);

      const waitingRestore = restoreWidget(other, workspaceId, widgetId);
      expect(await isStillPending(waitingRestore, 250)).toBe(true);

      ticket.release();
      expect((await abortedOutcome) as Error).toBeInstanceOf(Error);
      await expect(waitingRestore).resolves.toBe('restored');

      await prisma.$transaction(async (tx) => {
        const widget = await lockWidgetForUpdate(tx, { workspaceId, widgetId });
        expect(widget?.deletedAt).toBeNull();
      });
    } finally {
      await cleanupWorkspace(prisma, workspaceId);
    }
  });
});
