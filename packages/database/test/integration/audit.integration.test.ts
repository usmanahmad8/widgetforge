import { randomUUID } from 'node:crypto';

import { afterAll, describe, expect, it } from 'vitest';

import {
  AUDIT_ACTIONS,
  createDatabaseClient,
  writeAuditLog,
  type AuditAction,
  type AuditActorType,
} from '../../src/index.js';
import { inRollbackTransaction, insertWorkspace, TEST_DATABASE_URL } from './support.js';

const prisma = createDatabaseClient({ connectionString: TEST_DATABASE_URL });

afterAll(async () => {
  await prisma.$disconnect();
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('audit writer', () => {
  it('appends audit rows with defaults and explicit values inside the caller transaction', async () => {
    await inRollbackTransaction(prisma, async (tx) => {
      const workspaceId = await insertWorkspace(tx);
      const actorId = randomUUID();
      const widgetId = randomUUID();

      const record = await writeAuditLog(tx, {
        workspaceId,
        actorType: 'user',
        actorId,
        action: 'widget.published',
        resourceType: 'widget',
        resourceId: widgetId,
        metadata: { version: 2, changed: true, schemaMigrated: false },
        requestId: 'req_01JTEST1234',
      });

      expect(record.id).toMatch(UUID_PATTERN);
      expect(record).toMatchObject({
        workspaceId,
        actorType: 'user',
        actorId,
        action: 'widget.published',
        resourceType: 'widget',
        resourceId: widgetId,
        metadata: { version: 2, changed: true, schemaMigrated: false },
        requestId: 'req_01JTEST1234',
      });
      expect(record.createdAt).toBeInstanceOf(Date);

      const explicitId = randomUUID();
      const systemRecord = await writeAuditLog(tx, {
        id: explicitId,
        workspaceId,
        actorType: 'system',
        actorId: randomUUID(),
        action: 'widget.purged',
        resourceType: 'widget',
        resourceId: widgetId,
        requestId: 'req_01JTEST5678',
      });
      expect(systemRecord).toMatchObject({
        id: explicitId,
        workspaceId,
        actorType: 'system',
        action: 'widget.purged',
        metadata: {},
        requestId: 'req_01JTEST5678',
      });

      const rows = await tx.$queryRaw<{ id: string; action: string; metadata: unknown }[]>`
        SELECT id, action, metadata FROM audit_logs WHERE workspace_id = ${workspaceId}::uuid
      `;
      expect(rows.map((row) => row.id).sort()).toEqual([explicitId, record.id].sort());
      expect(rows.find((row) => row.id === explicitId)?.metadata).toEqual({});
    });
  });

  it('accepts every defined audit action and rejects invalid input without aborting the transaction', async () => {
    await inRollbackTransaction(prisma, async (tx) => {
      const workspaceId = await insertWorkspace(tx);
      const actorId = randomUUID();
      const resourceId = randomUUID();

      for (const [index, action] of AUDIT_ACTIONS.entries()) {
        const record = await writeAuditLog(tx, {
          workspaceId,
          actorType: 'user',
          actorId,
          action,
          resourceType: 'widget',
          resourceId,
          requestId: `req_AUDITTEST${String(index).padStart(4, '0')}`,
        });
        expect(record.action).toBe(action);
      }

      const base = {
        workspaceId,
        actorType: 'user' as AuditActorType,
        actorId,
        action: 'widget.published' as AuditAction,
        resourceType: 'widget',
        resourceId,
        requestId: 'req_01JTEST9999',
      };

      // All of these fail in JS before SQL, so the PostgreSQL transaction stays healthy.
      await expect(
        writeAuditLog(tx, { ...base, action: 'draft.migrated' as AuditAction }),
      ).rejects.toThrow(RangeError);
      await expect(
        writeAuditLog(tx, { ...base, actorType: 'robot' as AuditActorType }),
      ).rejects.toThrow(RangeError);
      await expect(
        writeAuditLog(tx, { ...base, metadata: [] as unknown as Record<string, unknown> }),
      ).rejects.toThrow(TypeError);
      await expect(
        writeAuditLog(tx, { ...base, metadata: null as unknown as Record<string, unknown> }),
      ).rejects.toThrow(TypeError);
      await expect(writeAuditLog(tx, { ...base, requestId: 'req_short' })).rejects.toThrow(
        RangeError,
      );
      await expect(writeAuditLog(tx, { ...base, requestId: 'bad prefix 12345' })).rejects.toThrow(
        RangeError,
      );
      await expect(writeAuditLog(tx, { ...base, resourceType: '   ' })).rejects.toThrow(RangeError);

      const stillWorks = await writeAuditLog(tx, {
        ...base,
        action: 'widget.publish_noop',
        requestId: 'req_01JTEST0001',
      });
      expect(stillWorks.action).toBe('widget.publish_noop');

      const counts = await tx.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM audit_logs WHERE workspace_id = ${workspaceId}::uuid
      `;
      expect(counts[0]?.count).toBe(AUDIT_ACTIONS.length + 1);
    });
  });
});
