# `@widgetforge/database`

Prisma/PostgreSQL data layer for WidgetForge.

## Current state (Phase 0.2 baseline)

- Prisma **7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`), pinned exact.
- `prisma/schema.prisma` defines the `prisma-client` generator (output:
  `src/generated/prisma`, gitignored), the PostgreSQL datasource, and the Phase 0.2
  baseline models: `User`, `Workspace`, `Membership`, `Widget`, `WidgetDraft`,
  `WidgetVersion`, `Asset`, `WidgetVersionAsset`, `AuditLog`, `OutboxEvent`, and
  `IdempotencyKey`.
- `prisma/migrations/20270101000000_baseline/migration.sql` is the reviewed baseline
  migration. It combines Prisma-generated DDL with raw SQL for CHECK constraints,
  composite tenant FKs, the direct widget FK, partial indexes, the version immutability
  trigger, and the audit-log append-only trigger. `migration_lock.toml` pins
  `provider = "postgresql"`.
- `prisma7.config.ts` loads the gitignored repository-root `.env` when present
  (`DATABASE_URL`) and configures schema/migrations/datasource for the Prisma CLI.
- `src/client.ts` exports `createDatabaseClient({ connectionString })` (driver adapter
  `PrismaPg`, lazy connection), `closeDatabaseClient`, and
  `DatabaseConfigurationError`; `src/probe.ts` exports `checkDatabaseConnection`
  (`SELECT 1`).
- `test/unit` covers configuration rejection/redaction and the probe contract.
  `test/integration/baseline.integration.test.ts` (real PostgreSQL) covers the migration,
  valid graph, pointer FK/check behavior, version immutability trigger, version checks,
  cross-workspace pin rejection, asset pin protection, widget/draft/asset/membership
  invariants, audit append-only denial, outbox/idempotency invariants, partial-index
  query plans, and widget row-lock serialization. `probe.integration.test.ts` covers the
  connectivity probe.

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

The detailed Phase 0.2 contract/test record is
[`docs/architecture/contracts/phase-0.2-database-baseline.md`](../../docs/architecture/contracts/phase-0.2-database-baseline.md).

## Environment

- `DATABASE_URL` — PostgreSQL connection URL. For local development use the Compose
  PostgreSQL service, for example:
  `postgresql://widgetforge:<local-password>@127.0.0.1:5432/widgetforge_dev`.
  Phase 0.2 integration/migration tests should use a dedicated test database (for
  example `widgetforge_phase0_test`); never run tests against production data.
- Never commit `.env` or real credentials. `prisma7.config.ts` loads repository-root
  `.env` with `dotenv` without printing it; variables already set in the environment
  take precedence.

## Scripts

Run from the repository root with a filter (`pnpm --filter @widgetforge/database ...`)
or from this directory, inside WSL Ubuntu.

| Script                            | Purpose                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `build`                           | Locked `prisma generate` then compile `src/` to `dist/`                                                                |
| `typecheck`                       | Locked `prisma generate` then `tsc -p tsconfig.json --noEmit`                                                          |
| `test`                            | Locked `prisma generate` then unit tests (no database needed)                                                          |
| `test:integration`                | `prisma migrate deploy`, then locked generate + integration tests (probe + baseline constraints); needs `DATABASE_URL` |
| `lint`                            | ESLint for source, tests, scripts, Prisma/Vitest configs                                                               |
| `db:validate` / `prisma:validate` | `prisma validate` (works without a database URL)                                                                       |
| `db:generate` / `prisma:generate` | Locked regenerate of the client into `src/generated/prisma`                                                            |
| `db:migrate:dev`                  | Create/apply a development migration (Phase 0+; migration already committed; never edit an applied migration)          |
| `db:migrate:deploy`               | Apply committed migrations (baseline on fresh PostgreSQL)                                                              |
| `db:drift:check`                  | `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` (exit 0 = no drift)        |
| `db:studio`                       | Local-only Prisma Studio (do not expose; not used in automation)                                                       |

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
  Prisma does not model natively.
- Future schema changes follow expand/contract; production migrations require explicit
  human approval. Purge/restore locking and idempotency/outbox runtime logic are Phase
  0.3 deliverables.

## Local verification (Phase 0.2)

```bash
# From the repository root (WSL Ubuntu), with local Compose PostgreSQL running:
export DATABASE_URL='postgresql://widgetforge:change-me-local-only@127.0.0.1:5432/widgetforge_phase0_test'
pnpm --filter @widgetforge/database db:validate
pnpm --filter @widgetforge/database db:migrate:deploy   # baseline on fresh test DB
pnpm --filter @widgetforge/database db:drift:check       # exit 0 = no drift
pnpm --filter @widgetforge/database test
pnpm --filter @widgetforge/database test:integration
```
