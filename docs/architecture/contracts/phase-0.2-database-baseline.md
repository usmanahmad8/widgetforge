# Phase 0.2 — Database Baseline (Prisma + Reviewed Raw SQL)

- Status: **COMPLETE (2027-01-02, implemented and verified locally in WSL against fresh PostgreSQL 18.6)**
- Post-handoff update (2027-01-02): Phase 0.3 (persistence primitives) completed on top of
  this unchanged baseline schema — see
  [`phase-0.3-persistence-primitives.md`](./phase-0.3-persistence-primitives.md). The §3
  purge/restore race matrix was exercised against the lock primitives in
  `packages/database/test/integration/locks.integration.test.ts`; full worker wiring
  remains Phase 2b/3a work. This Phase 0.2 record below is unchanged.
- Requirement source: acceptance review
  [`§9.2`](../reviews/widget-publishing-acceptance-review.md) items 8–9 and §10 step 3
  (Phase 0.2); approved design §8.2–§8.5; ADR-0001.
- Package: [`packages/database`](../../../packages/database/README.md)
- Migration: `packages/database/prisma/migrations/20270101000000_baseline/migration.sql`
  (+ `migration_lock.toml` provider `postgresql`)
- Tests: `packages/database/test/integration/baseline.integration.test.ts`
- Scope: baseline schema/migration and direct-SQL constraint/trigger tests only. **No
  API routes, persistence services, outbox worker, preview Redis integration, or
  production deployment are added.** Phase 0.3 (persistence primitives) is next.

## 1. Schema and migration contents

`prisma/schema.prisma` now models the design §8.2 entities (`User`, `Workspace`,
`Membership`, `Widget`, `WidgetDraft`, `WidgetVersion`, `Asset`, `WidgetVersionAsset`,
`AuditLog`, `OutboxEvent`, `IdempotencyKey`) with snake_case table/column mapping; the
generated Prisma client is in gitignored `src/generated/prisma`. `prisma migrate diff
--from-empty --to-schema prisma/schema.prisma --script` produced the base DDL; the
baseline migration adds reviewed raw SQL after it for constraints, indexes, and
triggers Prisma cannot express.

### Tables

| Table | Key fields and purpose |
| --- | --- |
| `users` | Minimal identity anchor `id uuid PK`, timestamps; identity module owns future profile/session fields |
| `workspaces` | Tenant boundary `id uuid PK`, `name varchar(120)`, timestamps |
| `memberships` | `(workspace_id, user_id)` PK, `role` (`owner|admin|editor|viewer`), workspace FK cascade, user FK restrict, index on `user_id` |
| `widgets` | `id uuid PK`, `workspace_id` FK restrict, `name`, `type_id`, unique `public_id` (`wf_…`) + `delivery_id` (`wd_…`), `latest_version_number` default 0, nullable live pointer `published_version_number`, `allowed_domains jsonb default []`, `created_by`, timestamps, `deleted_at`; unique `(workspace_id, id)`; composite live-pointer FK `(id, published_version_number) -> widget_versions(widget_id, version_number)` (`NO ACTION`); partial active-listing index |
| `widget_drafts` | `widget_id` PK/FK cascade, `revision` default 0, `schema_version`, `config jsonb`, nullable `base_version_number`, nullable `updated_by`, `updated_at` |
| `widget_versions` | `id uuid PK`, `workspace_id`, `widget_id`, `version_number`, registry snapshot (`type_id`, `type_version`, `schema_version`, `runtime_mode`, `manifest_version`), 64-hex `content_digest` and `manifest_hash`, canonical `manifest text`, `published_by`, `published_at`, nullable `note varchar(280)`; unique `(widget_id, version_number)` and `(workspace_id, id)`; composite tenant FK + direct widget FK (both cascade) |
| `assets` | `id uuid PK`, `workspace_id` FK restrict, 64-hex `sha256`, `kind` (`image|icon|other`), `mime`, `bytes`, `storage_key`, `scan_status` (`pending|clean|blocked`), timestamps, `deleted_at`; unique `(workspace_id, sha256)` and `(workspace_id, id)` |
| `widget_version_assets` | PK `(version_id, asset_id)`, shared `workspace_id`; composite FKs to versions (cascade) and assets (restrict) make cross-workspace pins impossible |
| `audit_logs` | `id uuid PK`, `workspace_id` FK restrict, `actor_type` (`user|system`), `actor_id`, `action`, `resource_type`, `resource_id`, `metadata jsonb`, `request_id`, `created_at`; indexes `(workspace_id, created_at DESC)` and `(resource_type, resource_id, created_at DESC)`; append-only trigger |
| `outbox_events` | `id uuid PK`, `workspace_id` FK restrict, `aggregate_type`, `aggregate_id`, `event_type` (allowed list), `payload jsonb`, `created_at`, `next_attempt_at` default now, nullable `processed_at`/`dead_lettered_at`/`last_error`, `attempts` default 0; partial claim index |
| `idempotency_keys` | PK/unique `(workspace_id, principal_id, key)`, `endpoint`, `resolved_path`, 64-hex `request_fingerprint`, nullable `status_code`/`response_body`/`completed_at`/`expires_at`, `created_at`; index `expires_at` |

### Reviewed raw SQL additions

- **Checks:** membership role; widget name/type/publicId/deliveryId/latest-version/
  published-pointer/allowed-domains-array; draft revision/schema/base-version/config
  object/config `pg_column_size <= 262144`; version version/schema/manifest-version/
  runtime-mode/type-id/type-version/digest formats/manifest `octet_length` 1..327680;
  asset sha256/kind/bytes/mime/scan-status; audit actor-type/action/resource-type/
  metadata object/request-id; outbox aggregate-type/event-type/payload object/attempts;
  idempotency key ASCII format/endpoint/resolved-path/fingerprint/status range/
  completion-pair/expiry consistency.
- **Composite/direct FKs:** `widgets -> widget_versions` live pointer; `widget_versions
  -> widgets` composite `(workspace_id, widget_id)` plus direct `widget_id -> widgets(id)`
  (both cascade); version/asset pins share `workspace_id` (version cascade, asset
  restrict). Prisma models both widget relations so `prisma migrate diff
  --from-config-datasource --to-schema prisma/schema.prisma --exit-code` reports **no
  difference**; Prisma ignores checks/triggers/partial indexes as expected.
- **Partial indexes:**
  - `widgets_workspace_active_listing_idx (workspace_id, updated_at DESC, id) WHERE
    deleted_at IS NULL`
  - `outbox_events_claim_idx (next_attempt_at) WHERE processed_at IS NULL AND
    dead_lettered_at IS NULL`
- **Triggers/functions:**
  - `prevent_widget_version_update` + `widget_versions_prevent_update` BEFORE UPDATE on
    `widget_versions` (any UPDATE raises SQLSTATE `23000`, including no-op updates).
  - `prevent_audit_log_mutation` + `audit_logs_append_only` BEFORE UPDATE OR DELETE on
    `audit_logs` (raises SQLSTATE `23000`).
- **Deferred/omitted by design:** no asset size limit (owner **O-1** open; only `bytes >
  0`), no partial unique soft-delete index not specified, no production grants because
  production roles/deployment remain later work. All workspace-owned FKs use
  `ON DELETE RESTRICT` except `memberships` (workspace cascade), draft (widget cascade),
  versions (widget cascade), and version-asset pins (version cascade/asset restrict);
  hard purge must delete in explicit order.

## 2. Acceptance §9.2 mapping and verification

| Requirement | Evidence |
| --- | --- |
| Baseline migration on fresh PostgreSQL | `prisma migrate deploy` applied `20270101000000_baseline` to a newly created `widgetforge_phase0_test` database; `prisma migrate status` reports up to date; migration test asserts `_prisma_migrations` finished and all 11 tables exist |
| Widget constraints/indexes/pointer FK | SQL tests in `baseline.integration.test.ts`: live pointer FK rejects missing/cross-widget version, check rejects pointer > latest, deleting a live version is blocked by `widgets_id_published_version_number_fkey`, widget deletion cascades draft/versions after pointer cleared, widget/draft/asset checks exercised |
| WidgetVersion immutability + checks | Trigger rejects direct UPDATE (including no-op); version-number/runtime-mode/digest/manifest-size/note limits rejected; duplicate `(widget_id, version_number)` rejected; cross-workspace composite FK present |
| Asset + pin composite FKs | Cross-workspace version/asset pin attempts rejected by both composite FKs; valid same-workspace pin succeeds; deleting pinned asset rejected by `ON DELETE RESTRICT`; deleting version cascades pins then asset can be removed |
| Membership/Workspace FKs | Membership cascade workspace, restrict user, role check; workspace-owned FKs restrict |
| Audit append-only + indexes | Trigger rejects UPDATE and DELETE; indexes exist; actor-type/metadata checks exercised |
| Outbox scheduling/claim index | Partial claim index definition and query plan verified; event-type/payload/attempts checks exercised |
| Idempotency uniqueness/expiry | Composite PK duplicate rejected; same key for another principal allowed; key/fingerprint/status/completion/expiry checks exercised; `expires_at` index exists |
| Partial-index/claim query plan check | With `SET LOCAL enable_seqscan = off`, `EXPLAIN (FORMAT JSON)` uses `widgets_workspace_active_listing_idx` for active listing and `outbox_events_claim_idx` for the due-event claim query (`FOR UPDATE SKIP LOCKED`) |
| Purge/restore lock ordering test plan | Baseline DB test proves `SELECT … FOR UPDATE` on a widget row blocks another transaction's `FOR UPDATE NOWAIT` (`55P03`) and the waiter proceeds after release. See §3 for the Phase 0.3 worker test plan |
| Migration drift gate | `pnpm --filter @widgetforge/database db:drift:check` exits 0 against the migrated test DB (`No difference detected`); CI integration job now runs `db:migrate:deploy` + `db:drift:check` on the fresh service database before `pnpm test:integration` |

## 3. Purge/restore lock ordering test plan (Phase 0.3 worker)

Baseline DB locking primitive is verified (widget row `FOR UPDATE`, waiter `NOWAIT`
fails while held and proceeds after release). Phase 0.3 implements and tests the
worker-facing workflow:

1. **Purge:** transaction locks widget row `FOR UPDATE`; re-checks `deletedAt` exists and
   grace expiry (30 days, environment-config) at `now`; if not eligible, abort no-op.
   With lock held, deletes `widget_version_assets` (or relies on version cascade),
   versions, draft, widget; asset GC separately locks each asset row `FOR UPDATE`,
   re-checks version pins and deletes only unreferenced assets. Audit rows remain.
2. **Restore:** transaction locks the same widget row `FOR UPDATE`; if `deletedAt` is
   set and grace not expired, clears it; if row already purged, returns 404.
3. **Race outcomes to test with two connections/transactions:**
   - restore commits first → purge locks after, sees `deletedAt IS NULL`, aborts (no
     partial delete);
   - purge commits first → restore waits on lock, then sees no row / 404 (never a
     half-deleted widget);
   - purge paused while holding lock → restore `NOWAIT`/lock wait blocked until purge
     commits/rolls back;
   - asset GC racing publish pin (`FOR KEY SHARE` vs `FOR UPDATE`): no asset referenced
     by a live/retained version can be deleted; version pin cascade only when version is
     explicitly purged.
4. Use a disposable test database with committed fixtures and explicit cleanup order;
   no destructive reset commands.

## 4. Verification performed (2027-01-02)

- Created dedicated local test DB `widgetforge_phase0_test` (no production data; no
  destructive reset/drop).
- `prisma validate` and `prisma generate` pass; baseline migration applied cleanly to
  fresh test DB; `prisma migrate status` up to date; `db:drift:check` exits 0 with
  `No difference detected` (Prisma models both widget FKs, raw checks/triggers/partial
  indexes ignored by diff as expected).
- `pnpm --filter @widgetforge/database test:integration` (after `prisma migrate deploy`)
  passes **2 files / 11 tests**: 10 baseline constraint/trigger/plan/lock tests +
  1 connectivity probe test.
- Full workspace checks (WSL Ubuntu, `DATABASE_URL`/`TEST_DATABASE_URL` pointed at
  `widgetforge_phase0_test`, `REDIS_URL`/`TEST_REDIS_URL` pointed at Redis DB 1):
  - `pnpm format:check` — pass (Prettier).
  - `pnpm lint` — pass.
  - `pnpm typecheck` — **9/9 tasks successful** (includes locked `prisma generate`).
  - `pnpm test` — **9/9 tasks, 213 unit tests pass** (validation 39, web 11, api 21,
    widget-core 12, shared-types 121, database 9); no unit test count changed except the
    Phase 0.1 note-length boundary test (`501 → 281`) aligned to `varchar(280)`.
  - `pnpm build` — **6/6 tasks successful**, including the web client-bundle env check.
  - `pnpm db:validate` — pass (`prisma validate`).
  - `pnpm test:integration` — **5/5 tasks, 20 integration tests pass**: database
    2 files / 11 tests (10 baseline + 1 probe) and API 1 file / 9 Supertest tests.
  - `pnpm audit --prod --audit-level=high` — "No known vulnerabilities found".
  - `pnpm install --frozen-lockfile` — pass; lockfile matches `package.json`.
  - `actionlint` (1.7.12) on `.github/workflows/ci.yml` — clean.
  - `gitleaks` 8.30.1 — working-tree scan of all unignored tracked/untracked files
    ("no leaks found") and full-history `gitleaks git` scan (8 commits, "no leaks
    found").
- New dev-only dependencies: `pg` 8.23.1 and `@types/pg` 8.23.1 (direct-SQL constraint
  tests only). No new runtime dependency; no production dependency change.
- Local Compose PostgreSQL 18.6 remains running; no migration reset, database drop, or
  production action was performed.
- **CI (completed after implementation):** PR #4 run `53186737730` and post-merge `main`
  run `53186968108` passed all seven jobs, including the new integration steps
  (fresh-database `db:migrate:deploy`, `db:drift:check`, 20 integration tests). The
  baseline was squash-merged as `f686017` on 2027-01-02 (explicit owner approval).

## 5. Handoff to Phase 0.3

Next per acceptance review §10 step 4 is **Phase 0.3 — persistence primitives**:
idempotency reservation/replay/expiry using `idempotency_keys` and the Phase 0.1
fingerprint vectors; outbox claim/lease/retry/DLQ/cleanup using the partial claim index;
audit writer for the defined actions; draft row-lock helper; asset pin/GC lock helpers;
integration tests against real PostgreSQL/Redis including concurrent duplicate
idempotency requests, purge/restore races, and outbox duplicate/order-insensitivity.
The baseline schema, migration, constraints, and lock primitive are now fixed inputs.
O-1/O-2/O-3 and H-08 remain open; ADR-0004 iframe runtime stays disabled; no production
deployment, migration, or domain route is implied.
