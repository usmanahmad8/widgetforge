# `@widgetforge/database`

Prisma/PostgreSQL data layer and persistence primitives for WidgetForge.

## Current state (Phase 0.3)

- Prisma **7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`), pinned exact.
- Runtime dependencies added in Phase 0.3: `@widgetforge/shared-types` (`workspace:*`, for
  idempotency fingerprint/TTL/classification contracts), `bullmq` 6.9.13 and `ioredis`
  6.2.0 (exact pins, for the outbox queue bridge). Dev-only: `pg` / `@types/pg` 8.23.1
  (direct-SQL baseline tests). `pnpm-workspace.yaml` sets `msgpackr-extract: false`
  (optional BullMQ native accelerator; pure-JS msgpackr fallback is used).
- `prisma/schema.prisma` defines the `prisma-client` generator (output:
  `src/generated/prisma`, gitignored), the PostgreSQL datasource, and the Phase 0.2
  baseline models: `User`, `Workspace`, `Membership`, `Widget`, `WidgetDraft`,
  `WidgetVersion`, `Asset`, `WidgetVersionAsset`, `AuditLog`, `OutboxEvent`, and
  `IdempotencyKey`. **Phase 0.3 added no migration**; the reviewed baseline
  `prisma/migrations/20270101000000_baseline/migration.sql` is unchanged.
- `src/client.ts` exports `createDatabaseClient({ connectionString })` (driver adapter
  `PrismaPg`, lazy connection), `closeDatabaseClient`, and
  `DatabaseConfigurationError`; `src/probe.ts` exports `checkDatabaseConnection`
  (`SELECT 1`).

### Persistence primitives (Phase 0.3, exported from the package root)

- `src/sql.ts` — `SqlClient` (satisfied by `PrismaClient` and `Prisma.TransactionClient`),
  `TransactionClient`, `DatabaseClient`, input validation helpers.
- `src/idempotency.ts` — `lookupIdempotencyRecord`, `reserveIdempotencyKey`,
  `completeIdempotencyKey`, `executeIdempotently`, `cleanupExpiredIdempotencyKeys`,
  `IdempotencyConflictError` (`code = 'IDEMPOTENCY_CONFLICT'`, HTTP 409).
  Scope `(workspaceId, principalId, key)`; reservation + mutation + completion share one
  transaction; expiry is `expiresAt <= now` (24 h TTL from completion); expired keys are
  replaced atomically at reservation; concurrent duplicates block on the unique key, roll
  back, and replay or conflict; failed transactions leave no key row; cleanup deletes
  expired rows in `FOR UPDATE SKIP LOCKED` batches.
- `src/outbox.ts` — `enqueueOutboxEvent`, `toOutboxEventEnvelope`,
  `computeOutboxBackoffDelayMs`, `claimDueOutboxEvents`, `markOutboxEventProcessed`,
  `recordOutboxFailure`, `retryDeadLetteredOutboxEvent`, `cleanupOutboxEvents`, and
  constants (`OUTBOX_EVENT_TYPES`, `OUTBOX_ENVELOPE_VERSION = 1`, `OUTBOX_MAX_ATTEMPTS =
10`, `OUTBOX_LEASE_MS = 30000`, `OUTBOX_BACKOFF_BASE_MS = 5000`, `OUTBOX_BACKOFF_MAX_MS
= 900000`, `OUTBOX_RETENTION_MS = 30 days`, `OUTBOX_LAST_ERROR_MAX_LENGTH = 2000`).
  Claims use `FOR UPDATE SKIP LOCKED` (partial claim index) and lease `next_attempt_at =
now + leaseMs`; failures increment `attempts`, store a trimmed/capped `last_error`, and
  schedule jittered exponential backoff (`raw = min(15 min, 5 s × 2^(n−1))`, equal jitter
  in `[ceil(raw/2), raw]`); the 10th failure dead-letters; manual retry clears
  dead-letter state and resets attempts; cleanup removes only processed/dead-lettered rows
  older than 30 days.
- `src/outbox-queue.ts` — **separate subpath `@widgetforge/database/outbox-queue`** (not
  re-exported from the main entry, so `apps/api` does not load BullMQ):
  `OUTBOX_QUEUE_NAME = 'widgetforge-outbox'`, `outboxQueueJobOptions` (`jobId = eventId`
  UUID, `attempts: 1`, `removeOnComplete: true`, `removeOnFail: true`),
  `toOutboxQueueJob`, `enqueueOutboxEvent(queue, row)`, `sweepOutboxToQueue`
  (claim due rows then enqueue; duplicates dedupe by `jobId` while pending).
- `src/audit.ts` — `AUDIT_ACTIONS` (13 defined actions), `AUDIT_ACTOR_TYPES`,
  `isAuditAction`, `isAuditActorType`, `writeAuditLog` (validates action, actor type,
  metadata plain object, `requestId` matching `^req_[A-Za-z0-9]{8,64}$`, non-empty
  resource/IDs; appends inside the caller transaction; UPDATE/DELETE remain blocked by
  the `audit_logs_append_only` trigger). Routine draft autosave is not audited;
  `draft.updated` is for sampled/coalesced writes only.
- `src/locks.ts` — `lockWidgetForUpdate`, `lockDraftForUpdate`,
  `lockWidgetAndDraftForUpdate` (widget → draft lock order, optional `NOWAIT`),
  `lockAssetsForShare` (`FOR KEY SHARE`, sorted/deduped), `insertVersionAssetPins`,
  `lockAssetForUpdate`, `deleteUnreferencedAsset` (locks asset `FOR UPDATE`, re-checks
  pins, deletes only when unpinned; returns `'deleted' | 'pinned' | 'not_found'`).

The full primitive contracts, race behaviour, and verification record are in
[`docs/architecture/contracts/phase-0.3-persistence-primitives.md`](../../docs/architecture/contracts/phase-0.3-persistence-primitives.md).
The schema/migration record is
[`docs/architecture/contracts/phase-0.2-database-baseline.md`](../../docs/architecture/contracts/phase-0.2-database-baseline.md).

### Tests

- `test/unit/client.test.ts` (9) — configuration rejection/redaction and probe contract.
- `test/unit/persistence-contracts.test.ts` (14) — backoff schedule/bounds, constants,
  envelope + job options, audit catalog, pre-SQL validation for audit/outbox/idempotency/
  lock helpers, `IDEMPOTENCY_CONFLICT` metadata.
- `test/integration/baseline.integration.test.ts` (10, real PostgreSQL) — baseline
  migration/constraints/triggers/plans/lock ordering.
- `test/integration/probe.integration.test.ts` (1) — connectivity probe.
- `test/integration/idempotency.integration.test.ts` (10) — replay/conflict, scoping,
  concurrent duplicates (barriers), rollback leaves no key, 24 h boundary and atomic
  replacement, cleanup batching and cleanup/replacement races.
- `test/integration/outbox.integration.test.ts` (9) — enqueue/envelope, claim ordering/
  lease/exclusions, `SKIP LOCKED` vs a row lock, mark processed, nine retries + DLQ on the
  10th failure, message sanitization, manual retry, 30-day cleanup with batch bounds,
  duplicate-delivery/order-insensitivity consumer simulation.
- `test/integration/outbox-queue.integration.test.ts` (2, real Redis + BullMQ) —
  `jobId = outbox.id` job data/dedupe, worker marks rows processed, concurrent sweeps
  partition rows, lease expiry reuses `jobId` without growing the queue.
- `test/integration/audit.integration.test.ts` (2, rolled-back transactions) — writer
  defaults/explicit values and all 13 actions, pre-SQL validation without aborting the
  transaction.
- `test/integration/locks.integration.test.ts` (10) — tenant-scoped widget lock, widget+
  draft contention (`NOWAIT`/wait/committed revision), draft-only lock, publish-vs-GC
  races, GC-first/publish-rollback outcomes, `pinned`/`not_found`/`deleted`, and the
  purge/restore race matrix.

Database integration suite: **7 files / 44 tests**; unit suite: **2 files / 23 tests**.

### Baseline invariants in the migration

- `Widget`: case/format checks for `public_id` (`^wf_[A-Z2-7]{26}$`) and `delivery_id`
  (`^wd_[A-Z2-7]{26}$`), `latest_version_number >= 0`, live-pointer check
  (`published_version_number` in `1..latest_version_number`), `allowed_domains` must be a
  JSON array, composite FK `(id, published_version_number) -> widget_versions(widget_id,
version_number)` on `NO ACTION`, composite tenant unique `(workspace_id, id)`, and
  partial listing index `widgets_workspace_active_listing_idx (workspace_id, updated_at
DESC, id) WHERE deleted_at IS NULL`.
- `WidgetDraft`: revision `>= 0`, schema version `>= 1`, base version `>= 1` when set,
  JSON object config, `pg_column_size(config) <= 262144`.
- `WidgetVersion`: version/schema/manifest version `>= 1`, runtime mode enum
  (`shadow-dom|sandboxed-iframe`), 64-hex digests, manifest byte length `1..327680`,
  `note` `varchar(280)`, composite tenant FK `(workspace_id, widget_id) -> widgets
(workspace_id, id)` plus direct FK `widget_id -> widgets(id)` (both `ON DELETE
CASCADE`), unique `(widget_id, version_number)` and `(workspace_id, id)`; trigger
  `widget_versions_prevent_update` rejects every `UPDATE`.
- `Asset`: 64-hex sha256, kind `image|icon|other`, `bytes > 0`, non-empty MIME, scan
  status `pending|clean|blocked`, unique `(workspace_id, sha256)` and `(workspace_id,
id)`. No asset-size cap is added here because owner decision **O-1** is still open.
- `WidgetVersionAsset`: PK `(version_id, asset_id)`; composite FKs to
  `widget_versions(workspace_id, id)` (`ON DELETE CASCADE`) and `assets(workspace_id, id)`
  (`ON DELETE RESTRICT`); sharing `workspace_id` makes cross-workspace pinning
  impossible at the database level.
- `AuditLog`: actor type `user|system`, JSON object metadata, non-empty action/resource/
  request fields, listing indexes `(workspace_id, created_at DESC)` and `(resource_type,
resource_id, created_at DESC)`; trigger `audit_logs_append_only` rejects every `UPDATE`
  and `DELETE`.
- `OutboxEvent`: allowed `event_type` values (`widget.published`, `widget.rolled_back`,
  `widget.unpublished`, `widget.deleted`, `widget.restored`,
  `widget.public_id_rotated`, `widget.embed_domains_updated`), JSON object payload,
  `attempts >= 0`, attempts/nextAttemptAt/dead-letter fields; partial claim index
  `outbox_events_claim_idx (next_attempt_at) WHERE processed_at IS NULL AND
dead_lettered_at IS NULL`.
- `IdempotencyKey`: PK/unique `(workspace_id, principal_id, key)`, 16–128 visible ASCII
  key check, non-empty endpoint and `resolved_path`, 64-hex `request_fingerprint`,
  nullable `status_code`/`response_body`/`completed_at`/`expires_at` for in-transaction
  reservation, completion/expiry consistency checks, index on `expires_at`.
- `Membership`: composite PK `(workspace_id, user_id)`, role check
  `owner|admin|editor|viewer`, workspace FK `ON DELETE CASCADE`, user FK `ON DELETE
RESTRICT`. Workspace-owned FKs otherwise use `ON DELETE RESTRICT` (explicit purge
  order required).

## Environment

- `DATABASE_URL` — PostgreSQL connection URL. For local development use the Compose
  PostgreSQL service, for example:
  `postgresql://widgetforge:<local-password>@127.0.0.1:5432/widgetforge_dev`.
  Integration/migration tests must use a dedicated test database (for example
  `widgetforge_phase0_test`); never run tests against production data.
- `REDIS_URL` (or `TEST_REDIS_URL`) — required for the outbox-queue integration tests.
  Use a non-production Redis database such as DB 1:
  `redis://127.0.0.1:6379/1`. Tests use unique BullMQ queue names per run and obliterate
  only their own queues. The CI integration job already provides this URL.
- Never commit `.env` or real credentials. `prisma7.config.ts` loads repository-root
  `.env` with `dotenv` without printing it; variables already set in the environment
  take precedence.

## Scripts

Run from the repository root with a filter (`pnpm --filter @widgetforge/database ...`)
or from this directory, inside WSL Ubuntu.

| Script                            | Purpose                                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `build`                           | Locked `prisma generate` then compile `src/` to `dist/`                                                                                      |
| `typecheck`                       | Locked `prisma generate` then `tsc -p tsconfig.json --noEmit`                                                                                |
| `test`                            | Locked `prisma generate` then unit tests (no database/Redis needed)                                                                          |
| `test:integration`                | `prisma migrate deploy`, then locked generate + integration tests (PostgreSQL + Redis for the queue tests); needs `DATABASE_URL`/`REDIS_URL` |
| `lint`                            | ESLint for source, tests, scripts, Prisma/Vitest configs                                                                                     |
| `db:validate` / `prisma:validate` | `prisma validate` (works without a database URL)                                                                                             |
| `db:generate` / `prisma:generate` | Locked regenerate of the client into `src/generated/prisma`                                                                                  |
| `db:migrate:dev`                  | Create/apply a development migration (Phase 0+; migration already committed; never edit an applied migration)                                |
| `db:migrate:deploy`               | Apply committed migrations (baseline on fresh PostgreSQL)                                                                                    |
| `db:drift:check`                  | `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` (exit 0 = no drift)                              |
| `db:studio`                       | Local-only Prisma Studio (do not expose; not used in automation)                                                                             |

`prisma migrate reset` and other destructive database commands are intentionally not
exposed as scripts and require explicit approval. The baseline migration is applied to
the dedicated local test database with `db:migrate:deploy`; local tests never truncate or
drop databases.

### Why the generation lock exists

`scripts/with-generated-client.mjs` wraps `prisma generate` plus the actual task
(build/typecheck/test/integration) in an OS-temp cross-process lock keyed by this
package's path. Turborepo can schedule `database:build` alongside `database:typecheck`
or `database:test`; concurrent Prisma generations into the same output directory fail
intermittently with `EEXIST`. The lock serializes those tasks while keeping direct
package commands self-contained (they still generate before running). `db:validate`
only reads the schema and does not need the lock. Stale locks from dead processes are
reclaimed automatically. `db:migrate:deploy` and `db:drift:check` do not write the
generated client and run before the lock wrapper in `test:integration`.

## Migration rules

- Migrations are committed and reviewed; never edit a migration already applied in a
  shared environment (create a corrective one).
- The Phase 0.2 baseline is `prisma/migrations/20270101000000_baseline/`; it includes
  reviewed raw SQL for constraints, composite FKs, partial indexes, and triggers that
  Prisma does not model natively. Phase 0.3 required no migration.
- Future schema changes follow expand/contract; production migrations require explicit
  human approval.
- Phase 0.3 adds persistence primitives only. Full worker wiring (`apps/worker` process,
  CDN purge consumer, purge job policy, scheduled cleanup) remains Phase 2b/3a work per
  the acceptance-review implementation order.

## Local verification (Phase 0.3)

```bash
# From the repository root (WSL Ubuntu), with local Compose PostgreSQL and Redis running:
export DATABASE_URL='postgresql://widgetforge:change-me-local-only@127.0.0.1:5432/widgetforge_phase0_test'
export TEST_DATABASE_URL="$DATABASE_URL"
export REDIS_URL='redis://127.0.0.1:6379/1'
export TEST_REDIS_URL="$REDIS_URL"
pnpm --filter @widgetforge/database db:validate
pnpm --filter @widgetforge/database db:migrate:deploy   # baseline on fresh test DB (no-op if applied)
pnpm --filter @widgetforge/database db:drift:check       # exit 0 = no drift
pnpm --filter @widgetforge/database test                # 2 files / 23 unit tests
pnpm --filter @widgetforge/database test:integration     # 7 files / 44 integration tests
```
