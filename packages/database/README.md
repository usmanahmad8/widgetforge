# `@widgetforge/database`

Prisma/PostgreSQL foundation package for WidgetForge.

## Current state (F4)

- Prisma **7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`), pinned exact.
- `prisma/schema.prisma` defines the `prisma-client` generator (output:
  `src/generated/prisma`, gitignored) and the PostgreSQL datasource, with **no domain
  models**.
- `prisma7.config.ts` loads the gitignored repository-root `.env` when present
  (`DATABASE_URL`) and configures schema/migrations/datasource for the Prisma CLI.
- **Model-less schema check:** Prisma 7.10.1 `prisma validate` and `prisma generate`
  both succeed with no models. The client is generated under `src/generated/prisma`
  and needs no placeholder table. The first real models and baseline migration remain
  the approved **Phase 0** deliverable (publishing design §8.2) and are intentionally
  not created here.
- `src/client.ts` exports `createDatabaseClient({ connectionString })` (driver adapter
  `PrismaPg`, lazy connection), `closeDatabaseClient`, and
  `DatabaseConfigurationError`.
- `src/probe.ts` exports `checkDatabaseConnection` (`SELECT 1`).
- `test/unit` covers configuration rejection/redaction and the probe contract;
  `test/integration` connects to PostgreSQL and runs the probe against it.

## Environment

- `DATABASE_URL` — PostgreSQL connection URL. For local development use the Compose
  PostgreSQL service, for example:
  `postgresql://widgetforge:<local-password>@127.0.0.1:5432/widgetforge_dev`.
- Never commit `.env` or real credentials. `prisma7.config.ts` loads repository-root
  `.env` with `dotenv` without printing it; variables already set in the environment
  take precedence.

## Scripts

Run from the repository root with a filter (`pnpm --filter @widgetforge/database ...`)
or from this directory, inside WSL Ubuntu.

| Script                            | Purpose                                                                   |
| --------------------------------- | ------------------------------------------------------------------------- |
| `build`                           | Locked `prisma generate` then compile `src/` to `dist/`                   |
| `typecheck`                       | Locked `prisma generate` then `tsc -p tsconfig.json --noEmit`             |
| `test`                            | Locked `prisma generate` then unit tests (no database needed)             |
| `test:integration`                | Locked `prisma generate` then live PostgreSQL probe; needs `DATABASE_URL` |
| `lint`                            | ESLint for source, tests, scripts, and Prisma/Vitest configs              |
| `db:validate` / `prisma:validate` | `prisma validate` (works without a database URL)                          |
| `db:generate` / `prisma:generate` | Locked regenerate of the client into `src/generated/prisma`               |
| `db:migrate:dev`                  | Create/apply a development migration (Phase 0+; not used in F4)           |
| `db:migrate:deploy`               | Apply committed migrations in a non-development environment               |
| `db:studio`                       | Local-only Prisma Studio (do not expose; not used in automation)          |

`prisma migrate reset` and other destructive database commands are intentionally not
exposed as scripts and require explicit approval.

### Why the generation lock exists

`scripts/with-generated-client.mjs` wraps `prisma generate` plus the actual task
(build/typecheck/test/integration) in an OS-temp cross-process lock keyed by this
package's path. Turborepo can schedule `database:build` alongside `database:typecheck`
or `database:test`; concurrent Prisma generations into the same output directory fail
intermittently with `EEXIST`. The lock serializes those tasks while keeping direct
package commands self-contained (they still generate before running). `db:validate`
only reads the schema and does not need the lock. Stale locks from dead processes are
reclaimed automatically.

## Migration rules

- Migrations are committed and reviewed; never edit a migration already applied in a
  shared environment (create a corrective one).
- No migration exists yet. The first migration is the Phase 0 publishing baseline
  with raw-SQL composite FKs, checks, immutability triggers, and partial indexes.
- Production migrations require explicit human approval.

## Local verification used in F4

```bash
# From the repository root (WSL Ubuntu), with local Compose PostgreSQL running:
export DATABASE_URL='postgresql://widgetforge:change-me-local-only@127.0.0.1:5432/widgetforge_dev'
pnpm --filter @widgetforge/database db:validate
pnpm --filter @widgetforge/database test
pnpm --filter @widgetforge/database test:integration
```
