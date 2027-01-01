# Phase 0.3 — Persistence Primitives

- Status: **COMPLETE (2027-01-02, implemented and verified locally in WSL against PostgreSQL 18.6 and Redis 8.10)**
- Requirement source: acceptance review
  [`§9.3`](../reviews/widget-publishing-acceptance-review.md) item 10 and
  [`§10`](../reviews/widget-publishing-acceptance-review.md) step 4 (Phase 0.3); approved
  design §8.2–§8.4, §9.5, §11.1, §11.2; ADR-0001 (immutable versions/live pointer, D10).
- Package: [`packages/database`](../../../packages/database/README.md)
- Modules added:
  - `src/sql.ts` — shared `SqlClient`/`TransactionClient`/`DatabaseClient` types and input validation helpers
  - `src/idempotency.ts` — idempotency reservation/replay/expiry/cleanup
  - `src/outbox.ts` — outbox writer, envelope, claim/lease, retry/backoff/DLQ, manual retry, cleanup
  - `src/outbox-queue.ts` — BullMQ producer bridge, exported as `@widgetforge/database/outbox-queue`
  - `src/audit.ts` — audit action catalog and append-only audit writer
  - `src/locks.ts` — widget/draft row-lock helpers, asset share-lock/pin helpers, asset GC helper
- Tests added: `test/unit/persistence-contracts.test.ts` (14 unit tests);
  `test/integration/{idempotency,outbox,outbox-queue,audit,locks}.integration.test.ts`
  (33 new integration tests: 10 idempotency, 9 outbox, 2 outbox-queue, 2 audit, 10 lock/race).
- Scope: persistence primitives and their real PostgreSQL/Redis integration tests only.
  **No API routes, controllers, `apps/worker`, CDN purge consumer, draft-authoring module, or
  production deployment are added.** No new migration was needed: the Phase 0.2 baseline
  schema already carried every column/index/constraint used here and stays unchanged.
  Phase 0.4 (protocol/configuration contracts) is next.
- New dependencies in `@widgetforge/database`: `@widgetforge/shared-types` (`workspace:*`,
  Phase 0.1 fingerprint/TTL/classification contracts), `bullmq` 6.9.13 and `ioredis` 6.2.0
  (exact pins; BullMQ job dedupe contract, same `ioredis` pin as `apps/api`).
  `pnpm-workspace.yaml` explicitly sets `msgpackr-extract: false` (BullMQ's optional native
  msgpackr accelerator is not built; the pure-JS msgpackr fallback is used). No existing
  dependency was upgraded or removed.

## 1. Idempotency primitive (`src/idempotency.ts`)

Persistence contract for `idempotency_keys` scoped by `(workspaceId, principalId, key)`,
built on the Phase 0.1 fingerprint/TTL/classification helpers from
`@widgetforge/shared-types` (`classifyIdempotencyRecord`, `idempotencyExpiresAt`,
`IDEMPOTENCY_KEY_PATTERN`).

| Function | Behaviour |
| --- | --- |
| `lookupIdempotencyRecord(client, { scope, requestFingerprint, now })` | Fast-path read of the committed row. Classifies `absent` (no row), `expired` (`expiresAt <= now`; expiry checked before fingerprint), `replay` (same fingerprint), or `conflict` (different fingerprint, or a committed row missing completion fields — fails closed). |
| `reserveIdempotencyKey(tx, { scope, endpoint, resolvedPath, requestFingerprint, now })` | Inside the caller's mutation transaction: deletes any row for the key with `expires_at <= now` (atomic replacement of expired keys even before cleanup runs), then inserts an **uncompleted** row (`status_code`, `response_body`, `completed_at`, `expires_at` NULL; `created_at = now`) with `ON CONFLICT (workspace_id, principal_id, key) DO NOTHING RETURNING key`. Returns `true` when reserved and `false` when another unexpired or in-flight row owns the key. |
| `completeIdempotencyKey(tx, { scope, statusCode, responseBody, completedAt })` | In the same transaction: sets committed `status_code` (100–599), JSON `response_body`, `completed_at`, and `expires_at = completed_at + 24 h` (Phase 0.1 `IDEMPOTENCY_TTL_MS`), only while `status_code`/`completed_at` are still NULL. Returns the completed record; throws when the reservation is missing or already completed. |
| `executeIdempotently(client, { scope, endpoint, resolvedPath, requestFingerprint, now?, execute, maxAttempts?, transaction? })` | Higher-level flow used by Phase 1/2 mutation handlers: (1) fast-path lookup → replay (`outcome: 'replay'`, stored status/body/timestamps, `execute` not called) or `IdempotencyConflictError`; (2) one transaction: reserve → run `execute(tx)` → complete; returns `outcome: 'executed'` with the mutation's `result`; (3) on a reservation race the transaction rolls back, the committed record is re-read, and the caller replays or gets `IdempotencyConflictError`. Bounded retries (`maxAttempts`, default 3) cover a key that expires between race and re-read. |
| `cleanupExpiredIdempotencyKeys(client, { now, batchSize?, maxBatches? })` | Deletes expired rows (`expires_at <= now`, NULLs excluded) in bounded batches with `FOR UPDATE SKIP LOCKED` (index on `expires_at`). Returns total deleted. |

Key semantics and race behaviour (all verified by tests):

- **Concurrent duplicates:** the second `INSERT ... ON CONFLICT DO NOTHING` blocks on the
  first transaction's uncommitted unique key. If the winner commits, the duplicate inserts
  nothing, rolls back its transaction, re-reads the committed row, and replays (same
  fingerprint) or returns `IDEMPOTENCY_CONFLICT` (different fingerprint) without running its
  mutation. If the winner rolls back, the duplicate's insert proceeds and it executes.
- **Only committed outcomes are stored:** a mutation failure throws, rolling back the
  reservation and all mutation writes (e.g. outbox rows); a retry re-evaluates safely.
- **Expiry boundary:** `expiresAt <= now` is expired; `expiresAt - 1 ms` is still a replay.
  An expired key is replaced atomically at reservation (even with a different fingerprint),
  leaving exactly one row per scope/key.
- **Cleanup races:** cleanup skips an expired row locked by an in-flight replacement
  (`SKIP LOCKED`, returns 0, never blocks); a replacement waits for a concurrent cleanup
  delete and then inserts its new reservation. Cleanup never touches unexpired rows.
- `IdempotencyConflictError` carries `code = 'IDEMPOTENCY_CONFLICT'`, `httpStatus = 409`.

## 2. Outbox primitive (`src/outbox.ts` and `src/outbox-queue.ts`)

Worker contract for the transactional outbox (acceptance §9.3 item 10; design §8.2, §9.5,
§11.1). The outbox row is the retry schedule and source of truth; Redis/BullMQ only
delivers. All timestamps come from the caller (`now`) for deterministic behaviour.

### Constants

| Constant | Value | Meaning |
| --- | --- | --- |
| `OUTBOX_EVENT_TYPES` | `widget.published`, `widget.rolled_back`, `widget.unpublished`, `widget.deleted`, `widget.restored`, `widget.public_id_rotated`, `widget.embed_domains_updated` | Matches the baseline DB check constraint; `widget.publish_noop` is not an outbox event |
| `OUTBOX_ENVELOPE_VERSION` | `1` | Envelope contract major |
| `OUTBOX_MAX_ATTEMPTS` | `10` | Failure that reaches 10 attempts dead-letters the row |
| `OUTBOX_LEASE_MS` | `30_000` | Default claim lease (matches 30 s job timeout) |
| `OUTBOX_BACKOFF_BASE_MS` / `OUTBOX_BACKOFF_MAX_MS` | `5_000` / `900_000` | Retry backoff 5 s doubling to a 15 min cap |
| `OUTBOX_RETENTION_MS` | `30 days` | Processed/dead-lettered retention before cleanup |
| `OUTBOX_LAST_ERROR_MAX_LENGTH` | `2000` | `last_error` truncation cap (including ellipsis) |

### Operations

| Function | Behaviour |
| --- | --- |
| `enqueueOutboxEvent(client, input)` | Inserts a due row (`attempts = 0`, nullable terminal fields, `created_at = next_attempt_at = now`) inside the caller's transaction. Validates event type allowlist, non-empty aggregate type/IDs, plain-object JSON payload. |
| `toOutboxEventEnvelope(row)` | Builds `{ id, type, version: 1, occurredAt (ISO), workspaceId, aggregateType, aggregateId, payload }`. Payloads carry safe IDs/versions/hashes only (caller responsibility; never config/secrets). |
| `computeOutboxBackoffDelayMs(attempts, random?)` | `raw = min(15 min, 5 s × 2^(attempts−1))`; equal jitter `ceil(raw/2) + round(random() × (raw − ceil(raw/2)))` in `[ceil(raw/2), raw]`. `random` must return `[0, 1)` (injectable for tests). Example: attempt 1 → 2.5–5 s; attempt 9+ → 7.5–15 min. |
| `claimDueOutboxEvents(client, { now, limit?, leaseMs? })` | Single statement CTE: selects rows `processed_at IS NULL AND dead_lettered_at IS NULL AND next_attempt_at <= now` ordered by `next_attempt_at, id` with `LIMIT` and `FOR UPDATE SKIP LOCKED` (served by `outbox_events_claim_idx`), then sets `next_attempt_at = now + leaseMs` and returns the leased rows ordered by `(created_at, id)`. Leased rows are not claimable until the lease expires; if a worker crashes the lease expires and the row is re-claimed. Claiming does not increment `attempts`. |
| `markOutboxEventProcessed(client, { id, now })` | Sets `processed_at = now` only for an unprocessed, non-dead-lettered row; returns the row or `null` (unknown/already processed/dead-lettered). Leaves `attempts`/`last_error` as history. |
| `recordOutboxFailure(client, { id, errorMessage, now, random? })` | Transaction with `SELECT … FOR UPDATE`: returns `not_found` (no row) or `not_claimable` (already processed/dead-lettered); otherwise increments `attempts`, stores trimmed `last_error` (blank → `Unknown outbox processing error`, capped at 2000 chars). Attempts 1–9 → `retry_scheduled` with `next_attempt_at = now + computeOutboxBackoffDelayMs(newAttempts, random)`; attempt 10 → `dead_lettered` with `dead_lettered_at = now` (excluded from claims forever until manual retry). |
| `retryDeadLetteredOutboxEvent(client, { id, now })` | Manual retry: for a dead-lettered, unprocessed row clears `dead_lettered_at`, `last_error`, resets `attempts = 0`, and sets `next_attempt_at = now`; returns the row or `null` when unknown/not dead-lettered/processed. |
| `cleanupOutboxEvents(client, { now, retentionMs?, batchSize?, maxBatches? })` | Deletes processed rows with `processed_at <= now − retention` and dead-lettered rows with `dead_lettered_at <= now − retention` (default 30 days) in bounded batches using `FOR UPDATE SKIP LOCKED`. Unprocessed rows are **never** deleted regardless of age. Returns total deleted. |

### BullMQ queue bridge (`@widgetforge/database/outbox-queue`)

Exported as a separate package subpath so `@widgetforge/database`'s main entry point (used
by `apps/api`) does not load BullMQ/ioredis. Queue name: `OUTBOX_QUEUE_NAME =
'widgetforge-outbox'`.

- `outboxQueueJobOptions(eventId)` → `{ jobId: eventId, attempts: 1, removeOnComplete: true,
  removeOnFail: true }`. `jobId` is exactly the outbox row UUID (validated). BullMQ makes a
  single delivery attempt and removes terminal jobs so the same `jobId` is free for a later
  scheduled attempt; retries/backoff/DLQ are owned by the outbox row, not BullMQ attempts.
- `toOutboxQueueJob(row)` → `{ name: row.eventType, data: envelope, opts }`.
- `enqueueOutboxEvent(queue, row)` → `queue.add(name, data, opts)`. While a job with the
  same `jobId` is pending, BullMQ ignores duplicate adds (dedupes direct enqueue vs sweeper).
- `sweepOutboxToQueue({ client, queue, now?, limit?, leaseMs? })` → claims due rows in
  PostgreSQL (lease) and enqueues each with `jobId = row.id`. Concurrent sweeps partition
  rows through `SKIP LOCKED`; duplicates dedupe by `jobId`; if enqueueing fails after
  claiming, rows stay leased until the lease expires and are retried by a later sweep.

Consumers must be idempotent by `event.id` and order-insensitive: events are invalidation
hints; consumers read current state from PostgreSQL rather than applying deltas. Duplicate
delivery is expected and safe. Verified in tests (see §5).

## 3. Audit writer (`src/audit.ts`)

- `AUDIT_ACTIONS` (13, design §8.2): `widget.created`, `widget.renamed`, `draft.updated`,
  `draft.restored_from_version`, `widget.published`, `widget.publish_noop`,
  `widget.rolled_back`, `widget.unpublished`, `widget.public_id_rotated`, `widget.deleted`,
  `widget.restored`, `widget.purged`, `widget.embed_domains_updated`.
  `draft.updated` is only for sampled/coalesced writes; routine draft autosave is not
  audited. There is no `draft.migrated` action.
- `AUDIT_ACTOR_TYPES`: `user`, `system`.
- `writeAuditLog(client, { id?, workspaceId, actorType, actorId, action, resourceType,
  resourceId, metadata?, requestId })` appends one row inside the caller's transaction. It
  validates before SQL: action in the catalog, actor type, non-empty workspace/actor/
  resource IDs, non-empty `resourceType` ≤ 64, `requestId` matching the Phase 0.1
  `REQUEST_ID_PATTERN` (`^req_[A-Za-z0-9]{8,64}$`), `metadata` a plain JSON object
  (defaults to `{}` only when omitted; `null`/arrays rejected). Returns the inserted row.
  The database trigger remains the append-only enforcement (UPDATE/DELETE denied).

## 4. Row-lock, asset pin, and asset GC helpers (`src/locks.ts`)

Lock ordering convention for publishing transactions: **widget row (`FOR UPDATE`) → draft
row (`FOR UPDATE`) → referenced asset rows in ascending id order (`FOR KEY SHARE`)**.
Asset GC locks a single asset row `FOR UPDATE` and re-checks pins under the lock.
`FOR UPDATE` conflicts with `FOR KEY SHARE`, so publish and GC serialize on the asset row.

| Function | Behaviour |
| --- | --- |
| `lockWidgetForUpdate(tx, { workspaceId, widgetId, nowait? })` | `SELECT … FOR UPDATE` (or `NOWAIT`) scoped by `(workspace_id, id)`. Returns `null` for unknown or cross-workspace IDs; returns soft-deleted rows so callers apply restore/purge policy under the lock. |
| `lockDraftForUpdate(tx, { widgetId, nowait? })` | Locks the draft row `FOR UPDATE`/`NOWAIT`; returns `null` when absent. |
| `lockWidgetAndDraftForUpdate(tx, { workspaceId, widgetId, nowait? })` | Locks widget first, then draft (one global order); returns `{ widget, draft }` (`draft` may be `null`) or `null` when the widget is not in the workspace. |
| `lockAssetsForShare(tx, { workspaceId, assetIds })` | Locks existing asset rows `FOR KEY SHARE` in ascending id order (duplicates removed, empty list → `[]`). Returns only rows present in the workspace; publish must verify all requested assets were returned before pinning. |
| `insertVersionAssetPins(tx, { workspaceId, versionId, assetIds })` | Inserts `widget_version_assets` rows (duplicates removed, ascending asset id order) via `unnest`; returns the number inserted (0 for an empty list). Callers lock with `lockAssetsForShare` first. |
| `lockAssetForUpdate(tx, { workspaceId, assetId })` | Locks one asset row `FOR UPDATE` scoped to the workspace; returns the row or `null`. |
| `deleteUnreferencedAsset(tx, { workspaceId, assetId })` | GC primitive: locks the asset `FOR UPDATE`, re-checks `widget_version_assets` under the lock, deletes only when no version pins it. Returns `'deleted' | 'pinned' | 'not_found'`. Soft-delete/grace eligibility is the caller's policy. |

Race outcomes (all verified in `test/integration/locks.integration.test.ts`):

- Publish holds `FOR KEY SHARE` first → GC waits; publish inserts pins and commits → GC
  re-check sees pins → `'pinned'`; asset and pin remain.
- GC holds `FOR UPDATE` first → publish's `lockAssetsForShare` waits; GC deletes and
  commits → publish receives no asset rows ([]), aborts before pinning; asset is gone.
- Publish holds share lock then rolls back → GC proceeds, finds no pins → `'deleted'`.
- Purge/restore (the Phase 0.2 contract §3 plan, exercised at the lock-helper level):
  - restore commits first → waiting purge re-reads `deletedAt = NULL` → aborts
    (`not_deleted`); widget, draft, and versions remain intact;
  - purge commits first → waiting restore finds no row (`not_found`); widget, draft, and
    versions are gone with no half-deleted state;
  - purge paused holding the lock → restore `NOWAIT` fails (`could not obtain lock`) and a
    waiting restore blocks; if purge rolls back, restore proceeds and clears `deletedAt`.
- Full worker transactions (purge job, asset GC candidate selection, policy/grace config,
  `apps/worker` process, CDN purge consumer) remain Phase 2b/3a deliverables per
  acceptance §10; the lock primitives they build on are now fixed and tested.

## 5. Acceptance §9.3 item 10 / §10 step 4 mapping and verification

| Requirement | Evidence |
| --- | --- |
| Idempotency reservation/replay/expiry; concurrent duplicate requests; 24 h boundary; cleanup races | `idempotency.integration.test.ts` (10 tests): execute/replay stored status/body/24 h expiry; 409 conflict for changed fingerprint without executing; independent principals/workspaces; concurrent same-fingerprint duplicates block and replay one execution; concurrent different-fingerprint duplicate blocks then conflicts; failed transaction rolls back reservation + mutation and retry succeeds; `expiresAt` boundary (replay at −1 ms, expired at boundary), expired key atomically replaced; cleanup deletes only expired rows in bounded batches; cleanup vs in-flight replacement both directions (SKIP LOCKED skip; replacement after cleanup delete). |
| Audit writer for defined actions | `audit.integration.test.ts` (2 tests) inside rolled-back transactions: inserts with defaults/explicit values, all 13 actions accepted, invalid action/actor/metadata/requestId/resourceType rejected before SQL without aborting the transaction. Append-only trigger remains covered by `baseline.integration.test.ts`. |
| Outbox claim query + lease | `outbox.integration.test.ts` (9 tests): due ordering with limit, lease prevents re-claim until expiry, future/processed/dead-lettered excluded, lease expiry re-claims; `FOR UPDATE SKIP LOCKED` skips a row locked by another transaction without blocking; processing marks once and excludes future claims. |
| Backoff/jitter schedule, DLQ at 10 attempts, manual retry, cleanup | `outbox.integration.test.ts`: nine failures schedule jittered exponential backoff (deterministic `random: () => 0` assertions, lower-bound jitter, upper-bound jitter, cap), 10th failure dead-letters and excludes the row; failure-message trimming/truncation (2000 chars), blank → `Unknown outbox processing error`, unknown id → `not_found`; manual retry clears dead-letter state/attempts/last_error and makes the row claimable, no-ops for non-dead rows; cleanup deletes only processed/dead-lettered rows older than 30 days in bounded batches and never deletes old unprocessed rows. |
| BullMQ `jobId = outbox.id`, idempotency, real Redis | `outbox-queue.integration.test.ts` (2 tests against real Redis/BullMQ): sweep claims due rows and enqueues with `jobId = row.id`; job data is the §9.5 envelope; duplicate enqueue while pending dedupes (one job); second sweep while leased claims/enqueues nothing; a BullMQ `Worker` consumes, marks rows processed in PostgreSQL, and processed rows are never swept again; three concurrent sweeps partition 12 rows without duplicates; after lease expiry the same pending jobIds are re-enqueued without growing the queue. |
| Order-insensitivity and duplicate delivery | `outbox.integration.test.ts`: rotate scenario (`widget.public_id_rotated` carries both `oldPublicId` and `newPublicId`) processed in forward, reverse, and duplicated order produces the same purge-tag set and the same current-state pointer; duplicate `markOutboxEventProcessed` returns `null` and leaves state unchanged. |
| Draft row-lock helper | `locks.integration.test.ts`: widget lock tenant-scoped (`null` across workspaces); widget+draft lock returns rows; competing `NOWAIT` fails with `could not obtain lock`; waiting lock sees the holder's committed draft revision; missing draft returns `draft: null`; draft-only lock works. |
| Asset pin/GC lock helpers | `locks.integration.test.ts`: four tests covering publish-first → GC pinned, GC-first → publish sees no asset and inserts no pins, publish rollback → GC deletes, and `pinned`/`not_found`/`deleted` outcomes including cross-workspace and duplicate asset IDs. |
| Purge/restore lock ordering test plan (Phase 0.2 §3) | `locks.integration.test.ts`: three two-connection race tests (restore commits first → purge aborts intact; purge commits first → restore `not_found`, no half-deleted rows; purge holds lock then rolls back → restore `NOWAIT` fails, waiting restore succeeds). |
| Unit contract checks (no DB/Redis) | `persistence-contracts.test.ts` (14 tests): backoff schedule samples/bounds/invalid inputs, constants, envelope + job options (`jobId = id`), audit catalog, pre-SQL input validation for audit/outbox/idempotency/locks, `IDEMPOTENCY_CONFLICT` metadata. |
| Real PostgreSQL/Redis integration run | Local dedicated `widgetforge_phase0_test` database (PostgreSQL 18.6) and local Redis 8.10 DB 1. Database package integration suite: **7 files / 44 tests pass** (baseline 10, probe 1, idempotency 10, outbox 9, outbox-queue 2, audit 2, locks 10). Workspace `pnpm test:integration`: **5 tasks, 53 tests pass** (database 44 + API Supertest 9). |

## 6. Verification performed (2027-01-02)

- Fresh baseline migration/drift checks are unchanged (no schema/migration edits in Phase
  0.3); `db:validate` and `db:drift:check` remain green.
- Full workspace checks (WSL Ubuntu, PostgreSQL 18.6 + Redis 8.10 local containers,
  `DATABASE_URL`/`TEST_DATABASE_URL` → `widgetforge_phase0_test`, `REDIS_URL`/
  `TEST_REDIS_URL` → `redis://127.0.0.1:6379/1`):
  - `pnpm format:check`, `pnpm lint`, `pnpm db:validate` — pass.
  - `pnpm typecheck` — 9/9 tasks.
  - `pnpm test` — 9/9 tasks, **227 unit tests** (database 23 = 9 existing + 14 new;
    validation 39, web 11, api 21, widget-core 12, shared-types 121).
  - `pnpm build` — 6/6 tasks (database dist now includes the primitives and the
    `outbox-queue` subpath; self-import of `@widgetforge/database` and
    `@widgetforge/database/outbox-queue` verified).
  - `pnpm test:integration` — 5/5 tasks, **53 integration tests** (database 7 files / 44
    tests; API 1 file / 9 tests).
  - `pnpm audit --prod --audit-level=high` — no known vulnerabilities.
  - `pnpm install --frozen-lockfile` — pass; lockfile matches manifests.
  - `actionlint` on `.github/workflows/ci.yml` — clean (workflow unchanged; the existing
    integration-job env already supplies `REDIS_URL`/`TEST_REDIS_URL`).
  - `gitleaks` 8.30.1 working-tree and full-history scans — no leaks.
- New dependencies: `bullmq` 6.9.13, `ioredis` 6.2.0 (runtime, exact pins; both approved
  architecture components), `@widgetforge/shared-types` (workspace), and
  `msgpackr-extract: false` in `pnpm-workspace.yaml` (optional native accelerator not
  built). No existing dependency changed.
- **Not yet run:** GitHub Actions for this change (uncommitted at verification time);
  PR flow and green CI required before merge (explicit owner approval).

## 7. Handoff to Phase 0.4 and later phases

Next per acceptance review §10 step 5 is **Phase 0.4 — protocol/configuration contracts**:
iframe protocol v1 schema/validators/adversarial vectors; CSP/topology templates and
production config validator; iframe styling/CSP browser spike; embed-domain checker;
rate-limit policy; contract/CI gates; Phase 0 exit checklist.

Fixed inputs from Phase 0.3 for later work:

- Phase 1/2 mutation handlers should wrap state changes in `executeIdempotently` (reserve →
  mutate → complete in one Prisma transaction) and use `writeAuditLog` /
  `enqueueOutboxEvent` inside that same transaction.
- Phase 2a publish should lock with `lockWidgetAndDraftForUpdate`, lock referenced assets
  with `lockAssetsForShare`, then `insertVersionAssetPins`.
- Phase 2b/3a worker should consume `@widgetforge/database/outbox-queue` (or claim directly
  with `claimDueOutboxEvents`), report failures via `recordOutboxFailure`, complete via
  `markOutboxEventProcessed`, and expose `retryDeadLetteredOutboxEvent` /
  `cleanupOutboxEvents` / `cleanupExpiredIdempotencyKeys` on schedules.
- Phase 3a purge worker should use `lockWidgetForUpdate`, delete in FK order, and call
  `deleteUnreferencedAsset` per candidate asset.

O-1/O-2/O-3 and H-08 remain open; ADR-0004 iframe runtime stays disabled; no production
deployment or migration is implied.
