# WidgetForge

WidgetForge is an independent, open-source, cloud-hosted website widget builder. This
repository is a monorepo built with pnpm workspaces and Turborepo under the
[AGPL-3.0-only](LICENSE) license.

- Engineering rules: [`AGENTS.md`](AGENTS.md)
- Architecture documentation: [`docs/architecture/README.md`](docs/architecture/README.md)
- Foundation implementation plan:
  [`docs/architecture/plans/repository-foundation-plan.md`](docs/architecture/plans/repository-foundation-plan.md)
- CI runbook and security policy: [`docs/deployment/ci.md`](docs/deployment/ci.md)
- Foundation exit review and Phase 0 handoff:
  [`docs/architecture/reviews/foundation-exit-review.md`](docs/architecture/reviews/foundation-exit-review.md)
- Phase 0.1 contract artifacts:
  [`docs/architecture/contracts/phase-0.1-contracts.md`](docs/architecture/contracts/phase-0.1-contracts.md)
- Phase 0.2 database baseline:
  [`docs/architecture/contracts/phase-0.2-database-baseline.md`](docs/architecture/contracts/phase-0.2-database-baseline.md)
- Phase 0.3 persistence primitives:
  [`docs/architecture/contracts/phase-0.3-persistence-primitives.md`](docs/architecture/contracts/phase-0.3-persistence-primitives.md)

## Foundation status

The architecture is owner-approved and the repository foundation was built in stages
(F0–F9 in the foundation plan). **F0–F9 are complete — the foundation is closed. Phase
0.1 (contract artifacts), Phase 0.2 (database baseline), and Phase 0.3 (persistence
primitives) are also complete; Phase 0.4 (protocol/configuration contracts) is next.**

- F0: implementation approval, prerequisites verified, and Git initialized locally on
  `main` (the initial commit, public GitHub remote, and push followed in F8 after
  explicit owner approval).
- F1: root workspace files, formatting/linting/typecheck tooling, root devDependencies,
  and `pnpm-lock.yaml` created. Verified inside **WSL 2 Ubuntu 26.04.1** with exact Linux
  **Node.js 26.15.1** and **pnpm 12.31.0**; Turbo 2.11.19 runs.
- F2: `packages/validation` (`@widgetforge/validation`) provides typed environment
  schemas/loaders for API, web server, browser-safe public env, test, and Compose
  variables with redacted fail-fast errors. Zod 4.6.7 is pinned; **39 tests pass**.
- F3: `infrastructure/docker/compose.yaml` and
  [`infrastructure/docker/README.md`](infrastructure/docker/README.md) define pinned
  local **PostgreSQL 18.6** and **Redis 8.10** services (loopback-only ports, named
  volumes, healthchecks, credentials from `.env`). Both services are running healthy on
  this host.
- F4: `packages/database` (`@widgetforge/database`) pins Prisma **7.10.1**, defines the
  model-less schema/config, lazy client factory, and `SELECT 1` connectivity probe. It
  confirms Prisma validate/generate work without placeholder tables; **9 unit tests**
  and **1 live PostgreSQL integration test** pass. At F4 completion no domain tables or
  migrations existed; Phase 0.2 added the first real models and baseline migration.
- F5: `apps/api` (`@widgetforge/api`) is a NestJS **12.8.0** ESM shell with typed env
  injection, `GET /healthz` liveness, and `GET /readyz` readiness against real PostgreSQL
  and Redis (200 ready, 503 safe summary when a dependency is down). It includes the
  global validation pipe, Helmet/security headers, explicit CORS allowlist, 512 KiB body
  limits, request timeouts, a log-level-aware redacting JSON logger, and graceful
  shutdown. **21 unit tests** and **9 Supertest integration tests** pass. See
  [`apps/api/README.md`](apps/api/README.md).
- F6: `apps/web` (`@widgetforge/web`) is a **Next.js 16.5.3** App Router shell with
  React 19.3.1, Tailwind CSS 4.3.5, strict TypeScript, and a minimal **shadcn/ui**
  baseline (Button only). The real shell page honestly states that domain features are
  not built yet and links to the API health endpoint. It validates public vs server env,
  ships a baseline security-header/CSP helper, and fails the build if server-only env
  leaks into client bundles. **11 unit tests** pass; the production build succeeds with
  placeholder public env and renders with production headers. See
  [`apps/web/README.md`](apps/web/README.md).
- F7: local verification pass completed on 2027-01-01 against healthy local PostgreSQL
  and Redis and a gitignored root `.env` copied from `.env.example`: frozen install,
  formatting, lint, forced-fresh typecheck/test/build, Prisma validation, integration
  tests with env from `.env`, and live API + web smoke all passed — **80 unit tests**
  and **10 integration tests**. No source changes were needed.
- F8: `.github/workflows/ci.yml` and [`docs/deployment/ci.md`](docs/deployment/ci.md)
  define and run the CI pipeline: `install`, `static`, `unit`, `build`, `integration`
  (fresh pinned PostgreSQL and Redis services), `security` (frozen-lockfile check,
  `pnpm audit --prod --audit-level=high`, checksum-verified gitleaks 8.30.1 full-history
  scan), and the aggregate `ci-gate` check. Third-party actions are pinned to full
  commit SHAs; no secrets, deploy steps, or remote Turbo cache are used. After explicit
  owner approval: initial commit `17a8426` was pushed to the public GitHub repository
  [usmanahmad8/widgetforge](https://github.com/usmanahmad8/widgetforge) on `main`;
  [CI run 53055442487](https://github.com/usmanahmad8/widgetforge/actions/runs/53055442487)
  passed all seven jobs; `main` is protected (pull request required, strict `ci-gate`,
  **0 required approving reviews** — an owner-approved solo-maintainer adjustment that
  keeps PR + CI gating while allowing the single account to merge green PRs — plus
  stale-approval dismissal, conversation resolution, admins enforced, and no force-push
  or deletion); Actions SHA pinning is required; default workflow permissions are read;
  native secret scanning and push protection are enabled. A second reviewer can be
  re-enabled later if a collaborator is added.
- F9: foundation exit review **PASS** on a fresh GitHub clone at `f610d26` — frozen
  install, format, lint, typecheck, **80 unit tests**, Prisma validation, production
  build with placeholder public env, **10 integration tests**, audit, gitleaks, and a
  clean worktree all passed. All ten exit criteria are checked; pinned versions, the
  Prisma path, known caveats, and the Phase 0 handoff are recorded in
  [`docs/architecture/reviews/foundation-exit-review.md`](docs/architecture/reviews/foundation-exit-review.md).
  Its handoff identified Phase 0.1 as the next action; Phase 0.1, Phase 0.2, and Phase
  0.3 are now complete.
- Phase 0.1 (complete 2027-01-01): `packages/shared-types` (`@widgetforge/shared-types`,
  **121 tests**) and `packages/widget-core` (`@widgetforge/widget-core`, **12 tests**)
  add pointer/manifest/preview JSON Schemas + Zod validators, identifier/hash/manifest
  URL helpers, RFC 8785 JCS + SHA-256 golden vectors (including the field-change
  matrix), publish/rollback DTOs and headers, the stable error catalog + envelope,
  idempotency fingerprint vectors and behavior contract, preview capability contracts,
  and the `faq` registry fixture (schema v1, defaults, limits, validation messages,
  migration template, registry build manifest + real fixture SRI, sample config and
  manifest). See
  [`docs/architecture/contracts/phase-0.1-contracts.md`](docs/architecture/contracts/phase-0.1-contracts.md).
  Phase 0.2 subsequently completed the baseline database, DTOs, and migration as below.
- Phase 0.2 (complete 2027-01-02): `packages/database` now contains the baseline Prisma
  models (users, workspaces, memberships, widgets, drafts, versions, assets, version
  asset pins, audit logs, outbox events, idempotency keys) and the reviewed migration
  `prisma/migrations/20270101000000_baseline` with raw-SQL checks, composite/direct
  tenant FKs, partial listing/claim indexes, version-immutability and audit append-only
  triggers. Verified on a fresh PostgreSQL 18.6 test database: migration deploy, zero
  drift (`db:drift:check`), `db:validate`, and **11 database integration tests** (10
  baseline constraint/trigger/plan/lock tests + probe). CI integration job now applies
  migrations and checks drift before tests. Dev-only `pg`/`@types/pg` 8.23.1 added for
  direct-SQL tests. See
  [`docs/architecture/contracts/phase-0.2-database-baseline.md`](docs/architecture/contracts/phase-0.2-database-baseline.md).
- Phase 0.3 (complete 2027-01-02): `packages/database` now exports persistence primitives
  built on the baseline schema (no new migration): idempotency
  reservation/replay/expiry/cleanup (`executeIdempotently`, concurrent duplicates
  serialize and replay or return `IDEMPOTENCY_CONFLICT`); outbox writer, claim + 30 s
  lease (`FOR UPDATE SKIP LOCKED`), jittered exponential backoff, dead-letter at 10
  attempts, manual retry, 30-day cleanup; a BullMQ producer bridge
  (`@widgetforge/database/outbox-queue`, `jobId = outbox.id`) verified against real
  Redis; the append-only audit writer for the 13 defined actions; and widget/draft row
  locks plus asset pin (`FOR KEY SHARE`) / GC (`FOR UPDATE`) helpers. Verified with
  **227 workspace unit tests** (database 23 = 9 existing + 14 new) and **53 workspace
  integration tests** (database 7 files / 44 tests against real PostgreSQL 18.6 and
  Redis 8.10 + API Supertest 9); `db:validate`, drift check, build, lint, format,
  frozen install, audit, actionlint, and gitleaks all pass. New exact dependencies:
  `bullmq` 6.9.13, `ioredis` 6.2.0 (runtime), `@widgetforge/shared-types` (workspace);
  `msgpackr-extract` native build disabled in `pnpm-workspace.yaml`. See
  [`docs/architecture/contracts/phase-0.3-persistence-primitives.md`](docs/architecture/contracts/phase-0.3-persistence-primitives.md).
  **Next: Phase 0.4 — protocol/configuration contracts** (iframe protocol v1 schema +
  validators + adversarial vectors, CSP/topology templates and production config
  validator, iframe styling/CSP browser spike, embed-domain checker, rate-limit policy,
  contract/CI gates, Phase 0 exit checklist). O-1/O-2/O-3 and the separate iframe
  security approval (H-08) remain open; ADR-0004 iframe runtime stays disabled.

**Development environment on this Windows host:** native Windows `turbo.exe` is blocked
by Windows Smart App Control, so **run project commands inside WSL Ubuntu**, not from
Windows PowerShell. WSL runs the Linux Turbo binary under the same exact Node/pnpm pins
and Windows security is not modified. See [Working in WSL](#working-in-wsl) below.

There is no dashboard, editor, publishing feature, database schema/migration, or
deployment automation yet. CI (lint, types, tests, build, integration, security, and
`ci-gate`) is active on GitHub. The web app is a single shell page and the API exposes
only the two health endpoints. Do not treat planned paths in the foundation plan as
existing features.

## Approved toolchain

| Tool            | Approved setting                      |
| --------------- | ------------------------------------- |
| Repository host | GitHub                                |
| CI provider     | GitHub Actions (workflow added in F8) |
| Node.js         | **26.15.1 LTS**, exact pin            |
| Package manager | **pnpm 12.31.0**, exact pin           |
| Formatting      | Prettier                              |
| Linting         | ESLint with TypeScript support        |
| Type checking   | TypeScript strict mode                |
| Monorepo        | pnpm workspaces + Turborepo           |

Root development tooling versions are exact-pinned in `package.json` and recorded in
`pnpm-lock.yaml`.

## Working in WSL

All project commands on this Windows host run in **WSL 2 Ubuntu 26.04.1** (user `dell`).
This is required because Windows Smart App Control blocks the native Windows `turbo.exe`;
the Linux Turbo binary inside WSL runs normally without changing Windows security.

Installed inside WSL (verified 2026-12-31):

- Node.js **v26.15.1** at `/home/dell/.local/bin/node`
- pnpm **12.31.0** at `/home/dell/.local/bin/pnpm`
- Linux npm 11.21.3 (bundled with Node; informational)
- Repository: `/mnt/d/Usman/widgetforge/widgetforge-opencode-system/widgetforge-opencode-system`

Open an Ubuntu shell from PowerShell:

```powershell
wsl -d Ubuntu
```

Then, inside Ubuntu:

```bash
cd /mnt/d/Usman/widgetforge/widgetforge-opencode-system/widgetforge-opencode-system
node --version          # v26.15.1
pnpm --version          # 12.31.0
pnpm exec turbo --version   # 2.11.19
```

Or run a single command from PowerShell without opening the Ubuntu prompt:

```powershell
wsl -d Ubuntu -- bash -lc 'cd /mnt/d/Usman/widgetforge/widgetforge-opencode-system/widgetforge-opencode-system && pnpm format:check'
```

**Do not use Windows-native Turbo commands on this host** — PowerShell's `pnpm build`,
`typecheck`, `test`, `dev`, `db:*`, and `clean` invoke the blocked Windows binary and
fail with `spawn UNKNOWN`. Windows security must not be disabled or bypassed to work
around it.

## Host prerequisites (Windows + Docker)

- **WSL 2 with Ubuntu** installed and initialized (required for the Linux toolchain).
- **Docker Desktop** with a running engine and Docker Compose (needed from F3 onward for
  local PostgreSQL and Redis). Docker Desktop uses the WSL 2 backend.
  - From PowerShell: `docker info --format '{{.ServerVersion}}'` should exit 0.
  - Docker Desktop CLI/Compose: `docker --version` (29.10.2) and
    `docker compose version` (v5.8.1 on this host).
  - If a fresh PowerShell window does not find `docker`, open a new terminal or add the
    per-user Docker bin directory to that session only:
    `$env:Path = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:Path"`
    (never use `setx` for `PATH`).
- **Git** 2.53.0.windows.2 on the Windows `PATH` (used for local Git operations; the repo
  is also visible to WSL at `/mnt/d/...`).
- The Windows-host Node/pnpm installations (v26.15.1 / 12.31.0) exist, but Turbo must be
  run through the WSL Linux toolchain described above.

## Getting started

`.env.example` documents the foundation variables and safe local placeholders. Docker
Compose and the Prisma CLI read the root `.env` when present, and the web Next.js config
loads the root `.env` when present without overriding exported variables. The API does
not load `.env` itself, so export its variables in the shell (or configure them in your
process manager) before starting it. Inside WSL:

```bash
cd /mnt/d/Usman/widgetforge/widgetforge-opencode-system/widgetforge-opencode-system
cp .env.example .env        # then edit local-only values; never commit .env
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
```

**Never commit `.env` or real credentials.** The `.env.example` file contains placeholders
only; real local values belong in a gitignored `.env` file. On this host a local
gitignored `.env` copied from `.env.example` now exists for the F7 verification pass
(placeholders only; not printed or tracked). For a local API smoke start, see
[`apps/api/README.md`](apps/api/README.md).

## Local PostgreSQL and Redis (Docker, F3)

Local development services are defined in
[`infrastructure/docker/compose.yaml`](infrastructure/docker/compose.yaml); full usage
and the destructive-command warning are in
[`infrastructure/docker/README.md`](infrastructure/docker/README.md). They are **local
development only**, not production, and bind to `127.0.0.1` only.

From **Windows PowerShell** at the repository root (Docker Desktop running):

```powershell
# Validate rendered config (uses placeholder .env.example values for safety)
docker compose --env-file .env.example -f infrastructure/docker/compose.yaml config

# Start after creating a gitignored .env from .env.example and setting local values
docker compose --env-file .env -f infrastructure/docker/compose.yaml up -d --wait
docker compose --env-file .env -f infrastructure/docker/compose.yaml ps
```

**Never run `docker compose ... down -v` without explicit approval** — it deletes the
local PostgreSQL and Redis volumes. On this host the F3 verification started both
services healthy using `--env-file .env.example` placeholder credentials; they remain
running locally for later foundation steps. WSL can reach them at `127.0.0.1:5432` and
`127.0.0.1:6379`.

## Root commands (run inside WSL Ubuntu)

| Command                                                          | Purpose                                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format`                                                    | Format the repository with Prettier                                                                                                                                                                                        |
| `pnpm format:check`                                              | Verify formatting without changing files                                                                                                                                                                                   |
| `pnpm lint`                                                      | Run ESLint across the repository                                                                                                                                                                                           |
| `pnpm build`                                                     | Build all workspace packages via Turborepo (currently 6; web build needs `NEXT_PUBLIC_API_BASE_URL` or root `.env`)                                                                                                        |
| `pnpm typecheck`                                                 | Type-check all workspace packages (currently 6; web runs `next typegen` first)                                                                                                                                             |
| `pnpm test`                                                      | Run unit tests via Turborepo (currently 6 packages / 227 tests)                                                                                                                                                            |
| `pnpm test:integration`                                          | DB migration/constraint + persistence-primitive + outbox-queue tests and API health/readiness tests against live PostgreSQL/Redis; export `DATABASE_URL` (dedicated test DB) and `REDIS_URL` (or `TEST_*` overrides) first |
| `pnpm dev`                                                       | Start persistent dev tasks — currently only `apps/web` (`next dev`, default port 3000; API has `build` + `start` only)                                                                                                     |
| `pnpm db:validate`, `pnpm db:generate`, `pnpm db:migrate:deploy` | Prisma database tasks (`packages/database`; see its README)                                                                                                                                                                |
| `pnpm clean`                                                     | Run package `clean` tasks (once packages define them)                                                                                                                                                                      |

Existing approved documentation (`AGENTS.md`, `.opencode/`, and `docs/`) is intentionally
excluded from Prettier reformatting so the architecture record stays stable.

## Workspace layout

```text
.
├── AGENTS.md, README-OPENCODE.md, opencode.jsonc, .opencode/   existing engineering bundle
├── docs/architecture/                                           accepted design and plans
├── package.json, pnpm-workspace.yaml, pnpm-lock.yaml            root workspace
├── turbo.json, tsconfig.base.json                              monorepo and strict TS baseline
├── eslint.config.mjs, .prettierrc.json, .prettierignore        lint/format baseline
├── .npmrc, .nvmrc, .gitignore, .editorconfig, .env.example     developer configuration
├── packages/validation/                                        typed env validation (F2, complete)
├── packages/database/                                          Prisma baseline schema + migration, client factory/probe, constraint tests (F4 + Phase 0.2), Phase 0.3 persistence primitives + outbox queue bridge
├── packages/shared-types/                                      Phase 0.1 JSON Schemas, JCS/hashes, identifiers, DTOs/errors, idempotency, preview contracts
├── packages/widget-core/                                       Phase 0.1 trusted registry: faq fixture schema v1, build manifest, samples
├── apps/api/                                                   NestJS API shell: /healthz + /readyz, security/limits/logger/shutdown (F5, complete)
├── apps/web/                                                   Next.js App Router shell, Tailwind + shadcn/ui Button, security headers (F6, complete)
├── infrastructure/docker/                                      compose.yaml + README for local PostgreSQL/Redis (F3, complete)
├── .github/workflows/ci.yml                                    active GitHub Actions CI pipeline, pinned actions/services (F8, complete)
├── docs/deployment/ci.md                                       CI runbook, security policy, verified branch-protection settings (F8, complete)
├── docs/architecture/reviews/foundation-exit-review.md         foundation exit review, pins, Prisma path, Phase 0 handoff (F9, complete)
├── docs/architecture/contracts/phase-0.1-contracts.md          Phase 0.1 contract summary, idempotency/preview rules, acceptance mapping
├── docs/architecture/contracts/phase-0.2-database-baseline.md  Phase 0.2 schema/migration, constraint evidence, lock-ordering plan, Phase 0.3 handoff
└── docs/architecture/contracts/phase-0.3-persistence-primitives.md  Phase 0.3 idempotency/outbox/audit/lock primitives, queue bridge, race evidence, Phase 0.4 handoff
```

Foundation is complete; Phase 0.1 contracts, Phase 0.2 database baseline, and Phase 0.3
persistence primitives are complete. Next: **Phase 0.4 — protocol/configuration
contracts** (iframe protocol v1 + adversarial vectors, CSP/topology templates and
production config validator, iframe styling/CSP browser spike, embed-domain checker,
rate-limit policy, contract/CI gates, Phase 0 exit checklist; see the Phase 0.3 contract
doc §7 and acceptance review §10 step 5). Later architecture phases add worker, embed,
AI, widget, and editor packages only when needed.

## Safety and workflow rules

- Never read, print, or commit real `.env` files, keys, credentials, or secrets.
- Never run destructive commands such as `docker compose down -v`, `prisma migrate reset`,
  hard resets, or force pushes without explicit approval. Destructive commands are not
  exposed as root scripts.
- No production deployment, production migration, secret rotation, or publish/push is
  performed by the foundation tooling.
- Follow [`AGENTS.md`](AGENTS.md) before changing code or architecture.
