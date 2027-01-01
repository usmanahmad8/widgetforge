# Repository Foundation Implementation Plan

- Status: **Foundation COMPLETE — F0–F6 COMPLETE (2026-12-31); F7, F8, and F9 COMPLETE (2027-01-01). Phase 0.1 contract artifacts COMPLETE (2027-01-01; [`phase-0.1-contracts.md`](../contracts/phase-0.1-contracts.md)); Phase 0.2 database baseline COMPLETE (2027-01-02; [`phase-0.2-database-baseline.md`](../contracts/phase-0.2-database-baseline.md)); Phase 0.3 persistence primitives COMPLETE (2027-01-02; [`phase-0.3-persistence-primitives.md`](../contracts/phase-0.3-persistence-primitives.md)); Phase 0.4 protocol/configuration contracts next.** F0: kickoff decisions recorded, prerequisites verified, and local Git initialized on `main` after explicit owner confirmation (no remote or commits at F0; see F8 for activation). F1: root workspace files, lockfile, and root devDependencies created/installed; all F1 checks pass inside **WSL 2 Ubuntu 26.04.1** with Linux Node.js **26.15.1** and pnpm **12.31.0** (Turbo 2.11.19, Linux binary; native Windows `turbo.exe` remains blocked by Smart App Control and is not used). F2: `packages/validation` (`@widgetforge/validation`) implements typed Zod environment schemas/loaders for API, web server, web public, test, and Compose variables with redacted fail-fast errors; 39 tests pass and package build/typecheck/lint plus root checks pass in WSL. F3: `infrastructure/docker/compose.yaml` + README define pinned local PostgreSQL 18.6 and Redis 8.10 (loopback-only, named volumes, healthchecks, env-driven credentials); both services verified healthy and running. F4: `packages/database` (`@widgetforge/database`) pins Prisma 7.10.1 client/CLI/adapter, confirms the schema is valid and client generation works **without models** (no placeholder tables), exposes a lazy `createDatabaseClient`/`closeDatabaseClient` factory and `checkDatabaseConnection` `SELECT 1` probe; 9 unit tests and 1 live PostgreSQL integration test pass. F5: `apps/api` (`@widgetforge/api`, NestJS 12.8.0, ESM) provides typed config injection, `/healthz` liveness, `/readyz` readiness against real PostgreSQL + Redis, global validation pipe, Helmet/security headers, explicit CORS allowlist, body-size limits, request timeouts, log-level-aware structured redacting logger, and graceful shutdown; 21 unit tests and 9 Supertest integration tests pass (live ready 200 and unreachable-dependency 503). F6: `apps/web` (`@widgetforge/web`, Next.js 16.5.3 App Router, React 19.3.1, Tailwind CSS 4.3.5, shadcn/ui Button baseline, strict TypeScript) provides a minimal real shell page, validated public/server env separation, baseline security headers/CSP helper, and a client-bundle env-leak check wired into the build; 11 unit tests pass, the production build succeeds with placeholder public env, and the built page renders with the API health link and production security headers. F7: local verification passed on 2027-01-01 with a gitignored root `.env` copied from `.env.example` and healthy Docker PostgreSQL/Redis: frozen install, format, lint, forced-fresh typecheck/test/build (80 unit tests; web build read root `.env`), `db:validate`, 10 integration tests using env sourced from local `.env`, and live API/web smoke (web `/` 200, health link 200, API `/healthz` and `/readyz` 200) all pass; no source changes were needed. F8 COMPLETE: `.github/workflows/ci.yml` and `docs/deployment/ci.md` implement the full §7 pipeline (install, static, unit, build, integration with pinned PostgreSQL/Redis services, security with frozen-lockfile check + `pnpm audit --prod --audit-level=high` + checksum-verified gitleaks 8.30.1 full-history scan, and `ci-gate`), with least-privilege `contents: read`, pinned action commit SHAs, no secrets, and no deploy steps; validated locally with actionlint 1.7.12, gitleaks, audit, and clean-copy commands, then activated on GitHub after explicit owner approval: initial commit `17a842660d051e3a037ef0772856dc78c804e8e5` pushed to public `https://github.com/usmanahmad8/widgetforge` (`main`), GitHub Actions run `53055442487` (push, 2026-12-31T23:27:57Z–23:29:29Z) passed all seven jobs (`install`, `static`, `unit`, `build`, `integration`, `security`, `ci-gate`), and `main` branch protection now requires a PR + strict `ci-gate` (0 required approvals by owner-approved solo-maintainer adjustment) with admins enforced, stale-approval dismissal, conversation resolution, and blocked force-push/deletion; actions SHA pinning required, default workflow permissions read, and native secret scanning/push protection enabled. F9: exit review passed on a fresh GitHub clone at `f610d26` (frozen install, format, lint, typecheck, 80 unit tests, db:validate, build with placeholder public env, 10 live integration tests, audit, gitleaks, clean worktree); all ten exit criteria are checked in §10 and evidence plus the Phase 0.1–0.4 handoff (next: wait-free contract artifacts) are recorded in `docs/architecture/reviews/foundation-exit-review.md`. No domain models/migrations, publishing features, or production deployment code has been created.
- Scope: Repository and engineering foundation that Phase 0 builds on
- Inputs: [`AGENTS.md`](../../../AGENTS.md), the [owner-approved Widget Publishing Architecture](../widget-publishing-design.md), and its [acceptance review, conditions, and human approval record](../reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record)
- Approved architecture reference: ADR-0001…0004, **owner-approved with conditions C-01 through C-12 on 2026-12-31**

---

## Approved foundation kickoff decisions (F0 — 2026-12-31)

The Project Owner approved these foundation kickoff decisions on 2026-12-31. They are
fixed constraints for F1–F9; do not substitute floating `latest`, `lts`, or major-only
versions for Node.js or pnpm.

| Item | Approved decision |
|---|---|
| Repository host | **GitHub** |
| CI provider | **GitHub Actions** |
| Node.js | **26.15.1 LTS**, exact version pin |
| Package manager | **pnpm 12.31.0**, exact version pin |
| Formatting | **Prettier** |
| Linting | **ESLint with TypeScript support** |
| Type checking | **TypeScript strict mode** |
| Repository architecture | **pnpm workspaces + Turborepo** |

**F0 execution status — COMPLETE (2026-12-31):** the decisions above are recorded and the
tool prerequisites are verified — Node.js 26.15.1, npm 11.14.0, pnpm 12.31.0, Git
2.53.0.windows.2, WSL 2 installed (WSL 3.0.5.0; default distro Ubuntu; default version
2), and Docker Desktop running with an accessible engine (`docker info` returns server
29.10.2; Docker Compose v5.8.1). The Project Owner explicitly confirmed Git
initialization; the local repository was initialized on branch `main` with no remote,
no push, and no commits yet.

**F1 status — COMPLETE (2026-12-31, verified inside WSL 2 Ubuntu):** the root workspace
files (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `turbo.json`,
`tsconfig.base.json`, `.npmrc`, `.nvmrc`, `.gitignore`, `.editorconfig`, `.env.example`,
`.prettierrc.json`, `.prettierignore`, `eslint.config.mjs`, `README.md`, `LICENSE`) were
created, root devDependencies were installed, and `pnpm-lock.yaml` was generated.
Inside WSL 2 Ubuntu 26.04.1 (Linux Node.js **26.15.1** exact, pnpm **12.31.0** exact,
Turbo **2.11.19** Linux binary), the following all pass: `pnpm install
--frozen-lockfile`, `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`,
`pnpm test`, `pnpm test:integration` (0 workspace packages, exit 0 with "No tasks were
executed"), and TypeScript base-config option validation. Native Windows `turbo.exe`
remains blocked by Smart App Control, so the Windows-native Turbo commands are not used;
WSL is the working development environment on this host. At F1 completion no `apps/` or
`packages/` existed yet, and no GitHub Actions workflow, GitHub remote, or application
code had been created.

**F2 status — COMPLETE (2026-12-31, verified inside WSL 2 Ubuntu):**
`packages/validation` (`@widgetforge/validation`, ESM, TypeScript strict, `zod` 4.6.7
pinned) implements typed fail-fast environment loaders for API (`parseApiEnv`), web
server (`parseWebServerEnv`), browser-safe public env (`parseWebPublicEnv`, explicit
`NEXT_PUBLIC_*` allowlist), test/integration (`parseTestEnv`, dedicated test DB name and
Redis index safeguards), and local Compose variables (`parseComposeEnv`), plus
`EnvValidationError` with sorted variable/message issues that never include submitted
values. Production references reject loopback/placeholder database and Redis URLs,
non-https or loopback CORS/API URLs, and wildcard/path-bearing CORS origins. Verification
in WSL: package `build`, `typecheck`, `lint` pass; Vitest **3 files / 39 tests passed**;
root `pnpm install --frozen-lockfile`, `format:check`, `lint`, `build`, `typecheck`, and
`test` pass through Turborepo; built-package import smoke test passes.

**F3 status — COMPLETE (2026-12-31, local services verified and running):**
`infrastructure/docker/compose.yaml` and `infrastructure/docker/README.md` define exactly
two local development services, both pinned by tag + multi-arch digest:
`postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b`
(port `127.0.0.1:${POSTGRES_PORT:-5432}`, volume `widgetforge_postgres_data` mounted at
PostgreSQL 18's `/var/lib/postgresql`, `pg_isready` healthcheck) and
`redis:8.10-alpine@sha256:2a58d42216369bf49c5054fd0c6dd01586c1805f84af3ec93a3bcb88f8d119cd`
(port `127.0.0.1:${REDIS_PORT:-6379}`, volume `widgetforge_redis_data` at `/data`,
AOF everysec, `redis-cli ping` healthcheck). Credentials come from root `.env`
(`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`; ports optional); loopback-only
ports; dedicated `widgetforge` bridge network; bounded json-file logging. Verified from
repo root with Docker Desktop CLI/Compose v5.8.1: `compose config` exit 0;
`up -d --wait` started both services healthy; `compose ps` shows `healthy`;
`redis-cli ping` → `PONG`; `pg_isready` → accepting connections; both TCP ports reachable
from WSL at `127.0.0.1`; named volumes created. Services were started with
`--env-file .env.example` placeholder credentials for local verification and left
running healthy for F4. No app schema/migrations, MinIO, Ollama, worker, or production
configuration was added.

**F4 status — COMPLETE (2026-12-31, verified in WSL against local PostgreSQL):**
`packages/database` (`@widgetforge/database`, ESM, TypeScript strict) pins
**Prisma 7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`) and `dotenv` 18.0.10.
`prisma/schema.prisma` uses the `prisma-client` generator (`src/generated/prisma`,
gitignored) with the PostgreSQL datasource and **no models**; `prisma7.config.ts` loads
the gitignored root `.env` when present (never printing it) and configures schema,
migrations, and datasource. **Model-less check resolved:** `prisma validate` and
`prisma generate` both succeed with zero models (no fake tables added); the generated
client is model-less and the Phase 0 baseline migration remains the first real
models/migration. `src/client.ts` exports `createDatabaseClient({ connectionString })`
(lazy `PrismaPg` adapter), `closeDatabaseClient`, and `DatabaseConfigurationError`
(rejects missing/malformed/non-PostgreSQL URLs without echoing values); `src/probe.ts`
exports `checkDatabaseConnection` running `SELECT 1`. `pnpm-workspace.yaml` records
`allowBuilds: {'@prisma/engines': true, prisma: true}` (pnpm 12 build-script approval —
the earlier `onlyBuiltDependencies` key was replaced by `pnpm approve-builds`).
`turbo.json` passes `DATABASE_URL`/test URLs into `test:integration` and `DATABASE_URL`
into `db:migrate:deploy`. Verification in WSL with the running Compose PostgreSQL:
`db:validate` pass; package build/typecheck pass; Vitest unit **1 file / 9 tests passed**;
live PostgreSQL integration probe **1 test passed**; package lint pass; root
`format:check`, `lint`, frozen install, `db:validate`, `db:generate`, `build`,
`typecheck`, `test`, and `test:integration` pass via Turborepo (2 packages); built
`dist/index.js` live probe returned `widgetforge_dev`; no migration or domain table was
created.

**F5 status — COMPLETE (2026-12-31, verified in WSL against live PostgreSQL and Redis):**
`apps/api` (`@widgetforge/api`, **NestJS 12.8.0**, ESM `"type": "module"`, strict
TypeScript, compiled with `tsc` to `dist/`) pins `@nestjs/common`, `@nestjs/core`,
`@nestjs/platform-express` 12.8.0, `reflect-metadata` 0.2.2, `rxjs` 7.8.2, `helmet` 9.0.0,
`class-validator` 0.15.1, `class-transformer` 0.5.1, and `ioredis` 6.2.0; devDependencies
add `supertest` 7.3.2, `@types/supertest` 7.2.1, `@types/express` 5.0.6 (plus root-pinned
TypeScript/Vitest/types). **API is ESM** because the workspace packages are ESM-only; the
first CommonJS build was rejected because `require()` could not resolve
`@widgetforge/*`. `src/main.ts` parses `process.env` once with `parseApiEnv` and fails fast
(exit 1) with a redacted JSON error; `AppModule.register(env)` wires typed config
(`API_ENV`), `PrismaModule`, `RedisModule`, and `HealthModule` using explicit injection
tokens. `createApiApp` configures Helmet, disabled `x-powered-by`, CORS allowlist from
validated env (credentials with explicit origins only), `ValidationPipe` (`whitelist`,
`forbidNonWhitelisted`, `transform`), global prefix `v1` excluding `healthz`/`readyz`,
`512kb` JSON/urlencoded limits, and server timeouts (request 10s, headers 8s, keep-alive
5s). `GET /healthz` returns `200 {status:"ok",service:"widgetforge-api"}` without touching
dependencies. `GET /readyz` runs PostgreSQL `SELECT 1` and Redis `PING` in parallel with
a bounded 1.5s readiness timeout and returns `Cache-Control: no-store` with one safe
shape: `200 {status:"ready",checks:{postgres:"ok",redis:"ok"}}` or `503
{status:"unavailable",checks:{postgres:"error|ok",redis:"error|ok"}}` (no error text,
credentials, hostnames, or stack traces). `PrismaModule`/`RedisModule` create lazy clients
and close them in `onApplicationShutdown`; Redis `closeRedisClient` waits for the socket
to end after `QUIT` (2s bound, then disconnect fallback) and registers an `error` listener
so connection failures never surface as unhandled ioredis events. `JsonLogger` writes
JSON-lines entries, drops unstructured object payloads, truncates oversized text, redacts
URL userinfo/auth schemes/secret assignments, and omits stack traces in production.
`main.ts` calls `enableShutdownHooks()`. No `dev` watcher script is defined yet (build then
`start`). Verification in WSL: package `build`, `typecheck`, `lint` pass; Vitest unit
**2 files / 21 tests passed**; Supertest integration **1 file / 9 tests passed** (live
`/healthz` + `/readyz` 200, security/CORS/preflight headers, 404 outside prefix, 413
oversized body, timeout configuration, shutdown spies on real clients, and 503 + safe
summary with unreachable PostgreSQL/Redis while liveness stays 200); built `node
dist/main.js` smoke returned live health/ready 200 and missing-env exit 1 with structured
redacted JSON. No domain routes, auth, migrations, or production configuration were
added.

**F6 status — COMPLETE (2026-12-31, verified in WSL):** `apps/web`
(`@widgetforge/web`, `"type": "module"`, strict TypeScript with
`moduleResolution: "Bundler"`) pins **Next.js 16.5.3** (App Router, Turbopack,
typed routes, React strict mode), **React/React-DOM 19.3.1**, **Tailwind CSS 4.3.5**
with `@tailwindcss/postcss` 4.3.5 and PostCSS 8.5.35, and **shadcn/ui** initialized in
`components.json` (radix-nova style, RSC, CSS variables, neutral base, lucide icon
configuration) with only the **Button** primitive installed and used; pinned supporting
packages are `radix-ui` 1.10.1, `class-variance-authority` 0.7.1, `cn` 0.5.2,
`tw-animate-css` 1.5.0, and `shadcn` 4.24.1 (for `shadcn/tailwind.css`). `src/app/page.tsx`
is a minimal real server-component shell page with an honest "not built yet" statement,
no mock metrics/dashboard, and a client `HealthLink` Button linking to
`${NEXT_PUBLIC_API_BASE_URL}/healthz`; `src/app/layout.tsx` supplies metadata and imports
Tailwind/shadcn CSS with a system font stack (no build-time font download).
`src/lib/env.ts` wraps `parseWebServerEnv` (`getServerEnv`) and `parseWebPublicEnv`
(`getPublicEnv`); production rules remain strict by default, while `next.config.ts`
and the shell page explicitly pass `{ production: false }` so foundation builds/CI can
use local placeholder public URLs (production domains remain open O-3; real deployments
must supply HTTPS). `next.config.ts` loads the gitignored root `.env` if present via
Node `process.loadEnvFile` without overriding existing env, and applies baseline headers
to all routes: CSP (self-only, API origin in `connect-src`, `'unsafe-inline'` baseline
until nonce/hash work, dev-only `'unsafe-eval'`/`ws: wss:`), COOP/CORP, Permissions-Policy,
Referrer-Policy, nosniff, X-Frame-Options DENY, and production-only HSTS (no preload);
`poweredByHeader: false`, `typedRoutes: true`, `agentRules: false`,
`experimental.agentUpgrade: false` (prevents Next dev from writing `AGENTS.md`).
**Package-format fix:** Next's config loader executes `next.config.ts` as CommonJS, so
`@widgetforge/validation` now also exposes a `require` export condition pointing at its
ESM build (Node 26 `require(esm)` bridge; the package remains ESM). Client-bundle
boundary is enforced by `test/unit/client-boundary.test.ts` (no `'use client'` module
may import `env.ts`/`server-only`) and by `scripts/check-client-bundle.mjs` run after
`next build`, scanning `.next/static` for `API_BASE_URL` (non-public), `DATABASE_URL`,
`REDIS_URL`, `CORS_ALLOWED_ORIGINS`, `POSTGRES_PASSWORD`, and the `server-only` guard.
`turbo.json` `build` declares `NEXT_PUBLIC_API_BASE_URL`/`API_BASE_URL` so Turbo passes
placeholder public env. Verification: web unit tests **3 files / 11 tests passed**;
`lint` and `typecheck` (`next typegen` + `tsc --noEmit`) pass; `next build` with
placeholder public env (`http://localhost:3001`) and server-only canaries succeeded
(`✓ Compiled successfully`, static `/` + `/_not-found`, client-bundle check passed for
11 static files; canaries absent from `.next/static`); `next start` smoke returned `200`
for `/` with title `WidgetForge`, the health link `http://localhost:3001/healthz`, CSS
asset `200`, and production headers (CSP, HSTS, COOP/CORP, Permissions/nosniff/XFO, no
`x-powered-by`); `next dev` smoke returned `200` with dev CSP (`'unsafe-eval'`, `ws:`) and no HSTS, and
confirmed Next no longer writes `apps/web/AGENTS.md`. **Turbo/Prisma race fixed:** the
full root run exposed that Turbo can execute `@widgetforge/database:build` alongside
`typecheck`/`test`, and parallel `prisma generate` runs into the same output directory
fail intermittently with `EEXIST`; `packages/database/scripts/with-generated-client.mjs`
now serializes generate + the package task with an OS-temp lock keyed by package path
(stale locks reclaimed). Verified with two concurrent `db:generate` runs both exiting 0
and forced `turbo run typecheck --force` / `turbo run test --force` passing (**80 unit
tests total: validation 39, database 9, API 21, web 11**; root build 4 tasks, typecheck
6 tasks, lint/format clean, `db:validate` valid, integration 10 tests across database 1
+ API 9). No domain UI, fake data, database access at build, or production domains were
added.

**F7 status — COMPLETE (2027-01-01, verified locally in WSL on the `.env` state):**
Local Docker Desktop services were confirmed healthy before verification:
`widgetforge-postgres-1` and `widgetforge-redis-1` (pinned PostgreSQL 18.6-alpine and
Redis 8.10-alpine images) both `Up ... (healthy)` on `127.0.0.1:5432` and
`127.0.0.1:6379`, with both ports reachable from WSL. A local gitignored `.env` was
created as a copy of `.env.example` (placeholders only; contents never printed, never
tracked). No source/version changes were needed for F7. Verification in WSL Ubuntu
26.04.1 with Linux Node 26.15.1 / pnpm 12.31.0 / Turbo 2.11.19: `pnpm install
--frozen-lockfile` pass (lockfile up to date); `pnpm format:check` pass; `pnpm lint`
pass; forced fresh `turbo run typecheck --force` **6 tasks successful** (web `next
typegen` generated types); forced fresh `turbo run test --force` **6 tasks, 80 unit
tests passed** (validation 39, database 9, API 21, web 11); forced fresh `turbo run
build --force` **4 tasks successful** with no exported web env (root `.env` loaded by
`next.config.ts`; web compiled, client-bundle check scanned 11 static files, server-only
canaries absent); `pnpm db:validate` pass; `pnpm test:integration` with env sourced from
local `.env` (values not printed) **4 tasks, 10 tests passed** (database 1, API 9).
Live local smoke: API started with env from `.env` returned `/healthz` 200 and `/readyz`
200 (PostgreSQL + Redis ok); web `next start` with no exported web env loaded root
`.env`, returned `/` 200 with title `WidgetForge` and health link
`http://localhost:3001/healthz`, and that linked URL returned 200; both processes were
stopped. `git check-ignore .env` confirmed; `git ls-files .env` empty; no destructive
database/volume commands. At F7 completion there were still no commits (all files
untracked; initial commit deferred until owner approval); the tracked-files/clean-
checkout criterion was completed in F8 on 2027-01-01.

**F8 status — COMPLETE (2027-01-01; workflow locally validated, then activated on GitHub
after explicit owner approval):** `.github/workflows/ci.yml` (371 lines) and
`docs/deployment/ci.md` implement the §7 CI plan. Triggers are `pull_request` and `push` to `main` only; top-level
`permissions: contents: read`; `ci-gate` has `permissions: {}`; every checkout sets
`persist-credentials: false`; no `pull_request_target`, no secrets, no deploy/publish
steps, no remote Turbo cache. Jobs: `install`; `static` (format:check, lint, typecheck,
db:validate); `unit` (pnpm test); `build` (pnpm build with only
`NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` and `API_BASE_URL=http://localhost:3001`);
`integration` (pinned `postgres:18.6-alpine@sha256:9ba...` and
`redis:8.10-alpine@sha256:2a58...` service containers, placeholder CI credentials,
test DB `widgetforge_test`, Redis DB 1, `pnpm test:integration`; no migration step until
the Phase 0 baseline); `security` (full-history checkout, frozen lockfile + `git diff
--exit-code -- pnpm-lock.yaml`, `pnpm audit --prod --audit-level=high`, checksum-verified
gitleaks 8.30.1 full-history scan); and `ci-gate` (`if: always()`, needs all six jobs,
fails unless every result is `success`; intended single required branch-protection
check). Third-party actions are pinned to full commit SHAs: `actions/checkout` v7.0.1
`3d3c42e5aac5ba805825da76410c181273ba90b1`, `actions/setup-node` v7.2.0
`8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`, `pnpm/action-setup` v6.1.1
`73e46992e05b19abd31f2f3c20e0e7370d762115` (peeled tag commit), `actions/cache` v6.1.0
`55cc8345863c7cc4c66a329aec7e433d2d1c52a9`; Node 26.15.1 and pnpm 12.31.0 exact;
gitleaks archive SHA-256 `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`.
pnpm store cached via `pnpm/action-setup` (`cache: true`,
`cache_dependency_path: pnpm-lock.yaml`); Turbo cache `.turbo/cache` via `actions/cache`
with job-specific keys including lockfile hash and commit SHA. Local validation:
`actionlint` 1.7.12 on the workflow passes (exit 0; `shellcheck` not installed, so
shellcheck integration was not run); `pnpm audit --prod --audit-level=high` reports no
known vulnerabilities; gitleaks 8.30.1 `git` scan passes on a temporary committed copy
of repository content excluding local `.env`; clean-copy simulation (no `.env`,
`node_modules`, caches, build outputs) passed frozen install, format:check, lint,
typecheck (6 tasks), db:validate, unit tests (80), and build (4 tasks, placeholder
public env only, client-bundle check 11 files). **GitHub activation (after explicit owner
approval):** initial commit `17a842660d051e3a037ef0772856dc78c804e8e5` (author `USMAN
AHMAD <117652461+usmanahmad8@users.noreply.github.com>`, 115 tracked files, no `.env` or
build artifacts) on `main`; remote `origin` =
`https://github.com/usmanahmad8/widgetforge.git` (public); `main` pushed and tracking
`origin/main` (working tree clean; local gitignored `.env` remains untracked). GitHub
Actions run `53055442487` (event `push`, commit `17a8426`, created
`2026-12-31T23:27:57Z`, completed `2026-12-31T23:29:29Z`,
`https://github.com/usmanahmad8/widgetforge/actions/runs/53055442487`) completed
**success**: all seven jobs (`install`, `static`, `unit`, `build`, `integration`,
`security`, `ci-gate`) succeeded with zero failed steps. GitHub settings applied and
verified via API using the owner's existing credential helper (token never printed):
`main` branch protection with a required pull request and strict required status check
`ci-gate`, **0 required approving reviews** (owner-approved solo-maintainer adjustment
from the plan's "plus review" wording because the single owner account cannot approve
its own PR; a second reviewer can be re-enabled later), stale-approval dismissal
setting retained for when reviews are used, required conversation resolution, admins
enforced (no bypass), force pushes and deletions blocked (no required linear history;
code-owner review not required; last-push approval not required); Actions permission
`sha_pinning_required: true`; default workflow permissions already `read` with PR
approval disabled; native secret scanning and push protection already enabled;
Dependabot security updates, non-provider secret patterns, and validity checks remain
disabled (not changed). Activation verification used the push run on `main`; the
docs follow-up PR #1 exercises the `pull_request` trigger. The protection runbook and
current settings are recorded in `docs/deployment/ci.md`.

**F9 status — COMPLETE (2027-01-01):** foundation exit review and Phase 0 handoff are
recorded in
[`docs/architecture/reviews/foundation-exit-review.md`](../reviews/foundation-exit-review.md).
All ten §10 exit criteria were observed and checked (see §10 below); the approved F0
kickoff decisions and remaining pinned versions/providers are verified in that document.
A **fresh clone** of the public GitHub repository at reviewed baseline
`f610d26659f820d69001bc84167ae4e4a8a47d70` (115 tracked files, no `.env`, no tracked
secret env files) was verified in WSL Ubuntu 26.04.1 with Node 26.15.1 / pnpm 12.31.0 /
Turbo 2.11.19: gitleaks 8.30.1 directory scan found no leaks; `pnpm install
--frozen-lockfile` passed; `format:check` and `lint` passed; `typecheck` 6 tasks
successful; `test` 6 tasks / **80 unit tests** passed (validation 39, database 9, API
21, web 11); `db:validate` valid; `build` 4 tasks successful with only placeholder public
env and the 11-file client-bundle check passing; `test:integration` 4 tasks / **10 tests**
passed against real local PostgreSQL + Redis; `pnpm audit --prod --audit-level=high`
found no known vulnerabilities; working tree remained clean. Post-merge `main` CI run
`53058069464` on `f610d26` passed all seven jobs; `pull_request` runs `53056033785` and
`53057368783` passed; branch protection (PR + strict `ci-gate`, 0 approvals
solo-maintainer adjustment, conversation resolution, admins enforced, no
force-push/deletion), Actions SHA pinning, workflow read permissions, and native secret
scanning/push protection were read back and match `docs/deployment/ci.md`. The F9
documentation itself is merged via a follow-up docs PR under the same CI-gated
protection. At F9 completion Phase 0 had not started and the handoff's next step was
**Phase 0.1 — wait-free contract artifacts**; Phase 0.1 has since **completed** on
2027-01-01 (`@widgetforge/shared-types` + `@widgetforge/widget-core`, 133 tests; see
[`docs/architecture/contracts/phase-0.1-contracts.md`](../contracts/phase-0.1-contracts.md)).
O-1/O-2/O-3 and H-08 remain open and must not be invented; ADR-0004 iframe runtime stays
disabled; no production deployment/migration is authorized. **Foundation (F0–F9) is
complete. Phase 0.1 completed 2027-01-01; Phase 0.2 database baseline completed
2027-01-02; Phase 0.3 persistence primitives completed 2027-01-02; Phase 0.4
protocol/configuration contracts is next.**

---

## 1. Purpose and scope

This plan prepares the monorepo foundation required by `AGENTS.md` and the approved
Widget Publishing Architecture: **pnpm workspaces + Turborepo**, a **Next.js** web shell,
a **NestJS** API shell, **PostgreSQL + Prisma**, **Redis**, **Docker** local services,
**environment validation**, and **CI**. It closes with a reproducible, verified,
empty-of-domain-logic baseline that Phase 0 contract work and the first baseline
migration can build on.

**In scope for this plan**

- Root workspace tooling and strict TypeScript configuration.
- `apps/api` (NestJS) and `apps/web` (Next.js) application shells.
- `packages/validation` (environment/config validation for the foundation) and
  `packages/database` (Prisma wiring).
- Local Docker Compose services for PostgreSQL and Redis.
- `.env.example` placeholders and fail-fast environment validation.
- CI stages for install, static checks, unit tests, build, integration checks against
  real PostgreSQL/Redis, and security hygiene.
- A developer README and license/notice baseline (AGPL-3.0-only per `AGENTS.md`).

**Explicitly out of scope (do not create prematurely)**

- Any publishing domain code: widgets, drafts, versions, manifests, publishing,
  delivery, preview, outbox workers, or the baseline publishing migration. Those begin
  in Phase 0 per the acceptance review §9–§10.
- Auth/session UI, dashboard features, AI service, embed SDK/runtime, registry widgets,
  editor, asset upload/scanning, and analytics.
- Enabling iframe runtime, preview, CDN, or Redis live-pointer caching.
- Production Dockerfiles, production Compose overlays, reverse proxy/TLS/DNS, CDN/WAF
  configuration, deployment pipelines, and secret provisioning.
- Any invented asset limits, scanning provider, CDN provider, or production domain
  names. Those remain undecided until their gates (see §2 and §11).

---

## 2. Approved constraints that affect the foundation

The Project Owner approved the architecture with conditions C-01 through C-12 on
2026-12-31. Foundation-relevant adopted decisions (A-1…A-7 in the approval record):

| Decision | Effect on the foundation |
|---|---|
| Live pointer caching: **PostgreSQL initially**; Redis only after load testing demonstrates need | Do **not** add a Redis live-pointer cache or make the API depend on Redis for pointer reads. Redis is still provisioned and wired for its approved stack roles (queues/outbox, rate limits, preview sessions arriving in later phases). Pointer reads default to PostgreSQL. |
| Iframe runtime remains **disabled** until gates + separate human security approval | No frame host, frame shell, iframe adapter, or `iframe_runtime_enabled` runtime wiring in the foundation. Env validation may reserve nothing for it yet. |
| Usage analytics: **post-v1** | No analytics SDK, tracking, or telemetry pipeline in the foundation. |
| Pinned embed versions: **post-v1** | No version-pinning syntax or runtime flag in the foundation. |
| Allowed domains: **soft enforcement v1**; signed tokens deferred | No embed-domain enforcement work in the foundation. |
| Rollback: **workspace admins only**; retention 30-day soft-delete / 12-month audit | These are domain rules for later phases; the foundation provides no domain schema or permissions code, only the stack they will use. |
| Conditions C-01…C-12 remain implementation gates | CI, protocol, and test infrastructure added here must be able to carry the later contract/integration/security tests; foundation completion is not condition closure. |

**Decisions that must stay open (do not invent):**

- **O-1 / Q8:** asset upload limits, allowed media kinds/quotas, scanning provider and
  antivirus pipeline, post-publish quarantine/takedown owner and runbook — required
  before Phase 2/3 exit. The foundation adds **no** asset env vars or limits.
- **O-2:** CDN/WAF provider and capability verification (`CDN-Cache-Control` or
  equivalent, tag/URL purge, origin shield, per-IP rate limits) — required before Phase 2
  exit. The foundation adds **no** CDN client, purge config, or provider env vars.
- **O-3:** concrete production registrable domain names, DNS, and TLS for dashboard,
  API, CDN, asset CDN, preview shell, preview-manifest host, and frame host — required
  before any production domain/preview/iframe exposure. The foundation uses local
  development URLs/placeholders only.
- **Repository host and CI provider — resolved 2026-12-31:** GitHub is the approved
  repository host and GitHub Actions is the approved CI provider. The local repository
  was initialized on branch `main` in F0 after explicit owner confirmation; there are no
  commits or remotes yet, and no GitHub remote or push is created in F0/F1. GitHub
  Actions workflow files belong to F8.
- **Other dependency/image versions — to pin in F1–F4:** Node.js 26.15.1 and pnpm 12.31.0
  are fixed by the F0 approval. Turborepo, Next.js, NestJS, Prisma, the Redis client,
  Docker images, and other tooling are selected from verified stable releases at the
  step that introduces them and pinned in the lockfile/Compose file. Do not claim those
  versions are current here, and do not use floating `latest`/`lts`/major-only pins for
  Node.js or pnpm.

---

## 3. Current repository state (F0/F1 verification, 2026-12-31)

Facts observed during F0 and F1 implementation (environment state can change; re-verify
before later steps):

- **Actual repository root:** `D:\Usman\widgetforge\widgetforge-opencode-system\widgetforge-opencode-system`
  (the directory containing `AGENTS.md`, `README-OPENCODE.md`, `opencode.jsonc`,
  `.opencode/`, and `docs/`). The shell's initial working directory is its parent,
  `D:\Usman\widgetforge`, which contains only the `widgetforge-opencode-system` folder.
- **Workspace after F1 root bootstrap:** the root now contains the F1 workspace files
  (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `turbo.json`,
  `tsconfig.base.json`, `.npmrc`, `.nvmrc`, `.gitignore`, `.editorconfig`,
  `.env.example`, `.prettierrc.json`, `.prettierignore`, `eslint.config.mjs`,
  `README.md`, `LICENSE`) alongside the existing OpenCode engineering bundle and
  architecture documentation. F2 added `packages/validation/` (`@widgetforge/validation`:
  typed environment schemas/loaders, strict TypeScript build config, and 39 Vitest tests).
  F3 added `infrastructure/docker/compose.yaml` and `infrastructure/docker/README.md` for
  local PostgreSQL 18.6-alpine and Redis 8.10-alpine (pinned tag + digest). F4 added
  `packages/database/` (`@widgetforge/database`: Prisma 7.10.1 wiring, model-less
  `prisma/schema.prisma`, `prisma7.config.ts`, client factory/probe, unit + integration
  tests; generated client under gitignored `src/generated/prisma`). F5 added `apps/api/`
  (`@widgetforge/api`: NestJS 12.8.0 ESM shell with typed config, `/healthz`, `/readyz`,
  Prisma/Redis wrappers, global validation/security/CORS/timeouts/logger/shutdown, unit +
  Supertest integration tests, and README). F6 added `apps/web/` (`@widgetforge/web`:
  Next.js 16.5.3 App Router shell, React 19.3.1, Tailwind CSS 4.3.5, shadcn/ui
  radix-nova Button, minimal real shell page, typed env boundary, baseline security
  headers/CSP helper, client-bundle check, unit tests, and README). All foundation
  apps/packages now exist; there are still no domain routes/models/migrations. F8 added
  `.github/workflows/ci.yml` and `docs/deployment/ci.md`, then activated them after
  explicit owner approval: initial commit `17a8426` on `main`, public GitHub remote
  `https://github.com/usmanahmad8/widgetforge.git`, push `origin/main`, green GitHub
  Actions run `53055442487` (all seven jobs), and `main` branch protection/security
  settings applied. F9 added `docs/architecture/reviews/foundation-exit-review.md`
  (fresh GitHub clone at `f610d26` re-verified; all exit criteria checked; Phase 0
  handoff recorded).
  `node_modules/`, package `dist/`, `.next/`, generated `next-env.d.ts`, and
  `*.tsbuildinfo` are gitignored. F7 created the local gitignored root `.env` as a copy
  of `.env.example` (placeholders only) for the local verification pass; it is not
  tracked. Local Docker containers
  `widgetforge-postgres-1` and `widgetforge-redis-1` are running healthy with named
  volumes `widgetforge_postgres_data` and `widgetforge_redis_data` (started with
  placeholder credentials from `--env-file .env.example`; ports bound to `127.0.0.1`).
- **Git (F0 initialized; F8 activated with explicit owner approval on 2027-01-01):**
  local repository initialized with `git init -b main` in F0 after explicit Project
  Owner confirmation. The owner then approved the initial commit, remote, push, CI, and
  settings changes: initial commit
  `17a842660d051e3a037ef0772856dc78c804e8e5` (`chore: initialize WidgetForge foundation
  and CI workflow`, author `USMAN AHMAD
  <117652461+usmanahmad8@users.noreply.github.com>`), remote `origin` =
  `https://github.com/usmanahmad8/widgetforge.git` (public), `main` pushed and tracking
  `origin/main`; working tree clean; `.env` remains gitignored/untracked. GitHub
  Actions runs `53055442487` (initial push), `53056033785`/`53057368783` (docs PR #1),
  and `53058069464` (post-merge `main` at `f610d26`) passed all jobs; `main` branch
  protection and Actions security settings applied (details in the F8 status block and
  `docs/deployment/ci.md`). F9 exit review verified a fresh clone at `f610d26` and its
  documentation is merged through a follow-up docs PR under the same protection.
  `git` 2.53.0.windows.2 is installed.
- **Tool verification (2026-12-31):**
  - `node` **v26.15.1** at `C:\Program Files\nodejs\node.exe` — matches approved pin.
  - `npm` **11.14.0** at `C:\Program Files\nodejs\npm.ps1`.
  - `pnpm` **12.31.0** at `C:\Users\DELL\AppData\Roaming\npm\pnpm.ps1` — matches approved pin.
  - `git` **2.53.0.windows.2** at `C:\Program Files\Git\cmd\git.exe`.
  - `corepack` is **not found on PATH** (not a blocker: pnpm 12.31.0 is installed and
    runnable standalone; Corepack remains optional).
  - **WSL 2 is installed, initialized, and the working toolchain environment:** WSL
    **3.0.5.0** (kernel **6.18.58.1-1**, WSLg **1.0.79**, Windows **10.0.26100.9711**);
    Ubuntu **26.04.1 LTS** (x86_64, Linux user `dell`, OOBE completed 2026-12-31);
    repository mounted at
    `/mnt/d/Usman/widgetforge/widgetforge-opencode-system/widgetforge-opencode-system`.
    Linux **Node.js 26.15.1** (SHA-256 verified from nodejs.org) and **pnpm 12.31.0**
    are installed in the user toolchain (`/home/dell/.local/bin/node`,
    `/home/dell/.local/bin/pnpm`) and take precedence over Windows interop binaries via
    `~/.profile`/`~/.bashrc`. Ubuntu's bundled Linux npm is 11.21.3 (Node bundle);
    Windows npm 11.14.0 remains separate. `wsl.exe` from `C:\Program Files\WSL\wsl.exe`
    is the working CLI; the inbox `C:\Windows\System32\wsl.exe` is outdated.
  - **Docker Desktop 4.103.0 is installed, running, and accessible.** Installed per-user
    under `C:\Users\DELL\AppData\Local\Programs\DockerDesktop` (registry entry
    confirmed); Docker CLI **29.10.2** (`docker.exe --version`), Docker Compose
    **v5.8.1** (`docker compose version`), and the Docker Desktop/backend/build
    processes are running. `docker info --format '{{.ServerVersion}}'` exits 0 and
    returns **29.10.2** via the direct binary at
    `C:\Users\DELL\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe`.
    The user PATH registry entry contains that bin directory; the current
    OpenCode/agent shell's inherited PATH does not include it yet (a newly opened
    PowerShell window picks it up; verified by reconstructing the user/machine PATH).
  - **F1 root tooling installed:** `turbo` 2.11.19, `typescript` 6.0.3, `prettier` 3.10.3,
    `eslint` 10.17.0, `typescript-eslint` 8.79.0, `@eslint/js` 10.0.1,
    `eslint-config-prettier` 10.3.0, `globals` 17.15.1, `vitest` 5.1.2,
    `@types/node` 26.6.12. Under WSL Linux, `pnpm install --frozen-lockfile` added the
    Linux optional native packages (including `@turbo/linux-64@2.11.19`) and all F1
    commands pass: `format:check`, `lint`, `build`, `typecheck`, `test`,
    `test:integration` (0 packages, exit 0), and TypeScript base-config option
    validation.
  - **Native Windows Turbo remains blocked — WSL workaround used:** Smart App Control is
    enforcing on Windows (`VerifiedAndReputablePolicyState = 1`); Code Integrity events
    **3033/3077** block the Windows `turbo.exe`
    (`node_modules\.pnpm\@turbo+windows-64@2.11.19\...\turbo.exe`, Policy ID
    `{0283ac0f-fff1-49ae-ada1-8a933130cad6}`), producing `spawn UNKNOWN` for Windows-native
    Turbo scripts. Windows security was not modified or bypassed. Running Turborepo as
    the Linux binary inside WSL avoids the Windows policy block; verified
    `pnpm exec turbo --version` → **2.11.19** and Turbo-driven root scripts exit 0.
    **Use WSL for project commands on this host.**
  - **F2 validation package verified in WSL:** `@widgetforge/validation` depends on
    `zod` **4.6.7** (exact; lockfile updated); implementation files under
    `packages/validation/src/` and tests under `packages/validation/test/`. `pnpm
    --filter @widgetforge/validation build`, `typecheck`, `lint`, and `test` pass
    (**3 test files, 39 tests passed**); root Turbo `build`, `typecheck`, and `test`
    run the package successfully (1 task successful); `format:check` and `lint` pass;
    importing the built `dist/index.js` smoke-tests correctly.
  - **F3 local Docker services verified:** pinned images pulled by digest
    (`postgres:18.6-alpine`, `redis:8.10-alpine`); `docker compose --env-file
    .env.example -f infrastructure/docker/compose.yaml config` exit 0; `up -d --wait`
    reported both containers **Healthy**; `compose ps` shows `widgetforge-postgres-1` on
    `127.0.0.1:5432` and `widgetforge-redis-1` on `127.0.0.1:6379`; `redis-cli ping` →
    `PONG`; `pg_isready` → accepting connections; both ports reachable from WSL at
    `127.0.0.1`; volumes `widgetforge_postgres_data` and `widgetforge_redis_data`
    created. The Docker CLI on this Windows host required its per-user bin directory on
    the PowerShell `PATH` so the Docker credential helper could resolve. Services remain
    running locally for F4+.
  - **F4 database package verified in WSL with live PostgreSQL:** `prisma` /
    `@prisma/client` / `@prisma/adapter-pg` **7.10.1** and `dotenv` 18.0.10 installed;
    `pnpm-workspace.yaml` allows build scripts for `@prisma/engines` and `prisma`
    (`allowBuilds`). **Model-less Prisma check passed:** `prisma validate` and
    `prisma generate` succeed with zero models (no placeholder tables); generated client
    output is gitignored. `pnpm --filter @widgetforge/database db:validate`, `build`,
    `typecheck`, `test` (**9 unit tests passed**), `test:integration` (**1 live
    PostgreSQL test passed** against `widgetforge_dev`), and `lint` all pass. Root
    `format:check`, `lint`, `install --frozen-lockfile`, `db:validate`, `db:generate`,
    `build` (2 packages), `typecheck`, `test` (48 tests total across validation +
    database unit), and `test:integration` (1 test, with `DATABASE_URL` passed through
    Turbo's env allowlist) pass. Built `dist/index.js` live probe returned database
    `widgetforge_dev`. No migration or domain table was created.
  - **F5 API shell verified in WSL with live PostgreSQL and Redis:** `apps/api`
    (`@widgetforge/api`) pins NestJS 12.8.0, helmet 9.0.0, class-validator 0.15.1,
    class-transformer 0.5.1, ioredis 6.2.0, reflect-metadata 0.2.2, rxjs 7.8.2, and
    Supertest 7.3.2 (dev), all exact; API is ESM and compiles to `dist/`. Package
    `build`, `typecheck`, `lint`, unit tests (**2 files / 21 tests**), and Supertest
    integration tests (**1 file / 9 tests**) pass against the running local PostgreSQL
    and Redis. Integration covers live `/healthz` (200), `/readyz` (200), security and
    CORS allowlist headers, `/v1` prefix exclusion, `512kb` body rejection (413), server
    timeouts, shutdown hooks closing real clients, and `503` with a safe summary when
    PostgreSQL and Redis are unreachable while `/healthz` stays 200. Built
    `node dist/main.js` smoke served `/healthz` and `/readyz` 200 and exited 1 with a
    structured redacted JSON error when env was missing. No domain routes or migrations
    were added.
  - **F6 web shell verified in WSL:** `apps/web` (`@widgetforge/web`) pins Next.js
    16.5.3, React/React-DOM 19.3.1, Tailwind CSS/@tailwindcss/postcss 4.3.5, PostCSS
    8.5.35, TypeScript 6.0.3, and shadcn/ui radix-nova baseline packages (`radix-ui`
    1.10.1, `class-variance-authority` 0.7.1, `cn` 0.5.2, `tw-animate-css` 1.5.0,
    `shadcn` 4.24.1); `components.json` and only the Button primitive are present.
    `pnpm --filter @widgetforge/web test` passes **3 files / 11 tests**; `lint` and
    `typecheck` (`next typegen && tsc --noEmit`) pass. Production build with placeholder
    public env succeeds (static `/` and `/_not-found`, 11 static files scanned, no
    server-only env references; server-only canaries absent from `.next/static`).
    `next start` page smoke returned 200 with the API health link and production
    security headers; `next dev` smoke returned 200 with development CSP and no HSTS.
    `@widgetforge/validation` gained a `require` export condition for Next's CommonJS
    config loader using Node 26 `require(esm)`.
  - **F7 local verification pass passed (2027-01-01):** Docker Compose PostgreSQL and
    Redis healthy; local gitignored `.env` created from `.env.example` placeholders
    (contents not printed/tracked). Frozen install, format, lint, forced typecheck
    (6 tasks), forced unit tests (6 tasks / 80 tests), forced build (4 tasks; web loaded
    root `.env`, client-bundle check 11 static files), `db:validate`, integration tests
    with env from `.env` (4 tasks / 10 tests), and live API + web smoke (`/`, linked
    `/healthz`, `/readyz` all 200) all passed. No source changes were needed.
  - **F8 CI workflow validated and activated (2027-01-01):** `.github/workflows/ci.yml`
    authored with pinned action SHAs, exact Node/pnpm, cached pnpm/Turbo stores, pinned
    PostgreSQL/Redis service containers, a security job (frozen lockfile check,
    `pnpm audit --prod --audit-level=high`, checksum-verified gitleaks 8.30.1
    full-history secret scan), and `ci-gate`. `actionlint` 1.7.12 passes; audit reports
    no known vulnerabilities; gitleaks passes on a temporary committed copy without
    local `.env`; clean-copy command simulation (no `.env`/caches/build outputs) passes
    install, format, lint, typecheck (6 tasks), db:validate, tests (80), and build
    (4 tasks, placeholder public env only). After explicit owner approval: initial
    commit `17a8426` pushed to public `https://github.com/usmanahmad8/widgetforge` on
    `main`; GitHub Actions run `53055442487` passed all seven jobs (`install`, `static`,
    `unit`, `build`, `integration`, `security`, `ci-gate`); `main` branch protection
    applied/verified (PR required, strict `ci-gate`, 0 required approvals by
    owner-approved solo-maintainer adjustment, stale-approval dismissal retained,
    conversation resolution, admins enforced, force-push/deletion blocked); Actions
    SHA-pinning required; default workflow permissions read; native secret scanning and
    push protection enabled. Follow-up docs PR #1 passed `pull_request` runs
    `53056033785`/`53057368783`, was merged as `f610d26`, and post-merge `main` run
    `53058069464` passed all seven jobs. Details in `docs/deployment/ci.md`.
  - **F9 exit review verified on fresh GitHub clone (2027-01-01):** cloned public
    `main` at `f610d26` (115 tracked files, no `.env`, no tracked secret env files);
    gitleaks 8.30.1 directory scan no leaks; `pnpm install --frozen-lockfile` pass;
    `format:check` pass; `lint` pass; `typecheck` 6 tasks; `test` 6 tasks / 80 unit tests
    (validation 39, database 9, API 21, web 11); `db:validate` valid; `build` 4 tasks
    with placeholder public env only and 11-file client-bundle check; `test:integration`
    4 tasks / 10 tests against real local PostgreSQL + Redis; `pnpm audit --prod
    --audit-level=high` no known vulnerabilities; clean worktree afterward; 5 manifests
    AGPL-3.0-only and LICENSE present. Exit review + Phase 0 handoff recorded in
    `docs/architecture/reviews/foundation-exit-review.md`; all §10 checkboxes checked.
    At F9 completion no production changes had been made and Phase 0 had not started
    (Phase 0.1 completed afterward on 2027-01-01).
- F0 created no workspace files or package installs. F1 created the root files listed
  above, generated `pnpm-lock.yaml`, and installed root devDependencies in WSL (shared
  workspace `node_modules/`). F2 added `packages/validation` and its lockfile entry. F3
  pulled two pinned images, created local Compose network/volumes, and started the two
  local services. F4 added `packages/database`, Prisma 7.10.1 packages, and `allowBuilds`
  approvals; no domain models/migrations were created. F5 added `apps/api` and its
  NestJS/Express/Redis/security/test packages; API was built as ESM to consume the ESM
  workspace packages. F6 added `apps/web` and its Next.js/React/Tailwind/shadcn/ui
  packages; `@widgetforge/validation` gained a `require` export condition for Node 26
  `require(esm)` compatibility with Next's CommonJS config loader. F7 added no source
  changes; it created the local gitignored root `.env` from `.env.example` and verified
  the full local workflow against healthy Compose services. F8 added the CI workflow and
  runbook, then (after explicit owner approval) created initial commit `17a8426`, added
  the public GitHub remote, pushed `main`, verified green GitHub Actions run
  `53055442487`, and applied/verified `main` branch protection, Actions SHA pinning, and
  security settings; owners approved the solo-maintainer 0-approval adjustment, PR #1
  passed `pull_request` runs and merged as `f610d26`, and post-merge `main` run
  `53058069464` passed. F9 verified a fresh GitHub clone at `f610d26`, checked all ten
  exit criteria, and recorded the foundation exit review and Phase 0 handoff in
  `docs/architecture/reviews/foundation-exit-review.md`; no production pulls/deployments,
  Phase 0 code, or destructive commands were performed.

Environment prerequisites are not architecture decisions. **F0–F9 are complete
(2027-01-01; F0–F6 on 2026-12-31). The foundation is closed; Phase 0.1 completed
2027-01-01; Phase 0.2 database baseline completed 2027-01-02; Phase 0.3 persistence
primitives completed 2027-01-02; Phase 0.4 is next.**

---

## 4. Tooling and version policy

- **Node.js (approved 2026-12-31):** pin **26.15.1 LTS exactly** in `.nvmrc` /
  `.node-version`, root `package.json` `engines.node`, and CI (no floating `latest`,
  `lts`, or major-only versions). Document the exact version in the foundation README.
- **pnpm (approved 2026-12-31):** pin **12.31.0 exactly** via root `packageManager`
  (`"pnpm@12.31.0"`), install/activate that exact version in CI and developer setup
  (standalone install or optional Corepack; Corepack is not currently on PATH), commit
  `pnpm-lock.yaml`, and enforce `engine-strict=true` and a frozen lockfile in CI
  (`pnpm install --frozen-lockfile`). Workspace packages use the `workspace:*` protocol.
  Configure `onlyBuiltDependencies` / pnpm build-script policy so install scripts run
  only for explicitly allowed packages (e.g. Prisma engines, esbuild if required by the
  chosen versions). No other pnpm version may satisfy the pin.
- **Turborepo:** pin `turbo` as a root devDependency; define tasks in `turbo.json`:
  `build`, `lint`, `typecheck`, `test`, `test:integration`, `dev`, and database scripts
  as needed. Use `dependsOn: ["^build"]` for build/test where outputs require upstream
  builds; declare `outputs` and `inputs`/`env` deliberately; keep remote caching off by
  default (optional later decision; never cache secrets). CI sets
  `TURBO_TELEMETRY_DISABLED=1` unless telemetry is explicitly approved.
- **TypeScript (approved 2026-12-31):** strict mode is mandatory. One
  `tsconfig.base.json` with `strict: true`, `noUncheckedIndexedAccess`,
  `noImplicitOverride`, `exactOptionalPropertyTypes` (evaluate pragmatically at F1),
  consistent module/target for Node vs Next.js; every package extends it and is included
  in `pnpm typecheck`. Avoid `any`; use `unknown` + runtime validation at boundaries.
- **Formatting (approved 2026-12-31): Prettier.** Pin the exact Prettier version in F1;
  configure root `.prettierrc`/ignore and scripts `format` and `format:check`. No
  conflicting editor formatting settings are committed.
- **Linting (approved 2026-12-31): ESLint with TypeScript support.** Pin ESLint and its
  TypeScript/Next.js/NestJS-compatible plugins in F1; use flat config as appropriate for
  the pinned version; root script `lint`. Formatting is not a substitute for lint,
  typecheck, or tests.
- **License/notices:** add root `LICENSE` (AGPL-3.0-only per `AGENTS.md`), set
  `license` in package manifests, preserve third-party notices, and keep original
  branding/text/assets (no Elfsight copying).
- **Dependency policy:** runtime dependencies must be justified in the change/PR; pin
  exact versions in the lockfile; no secrets in manifests; run dependency and secret
  checks in CI. Prefer Node built-ins and existing stack packages over new frameworks.
- **Version pin timing:** Node.js **26.15.1** and pnpm **12.31.0** are fixed by the
  2026-12-31 F0 approval. Exact versions of Turborepo, Next.js, React, NestJS, Prisma,
  Redis client, Docker images, and dev tooling are chosen from verified stable releases
  at the step that introduces them (F1–F4) and pinned in the lockfile/compose file.
  This plan does not claim those other version numbers are current. Repository
  architecture is approved as **pnpm workspaces + Turborepo**.

---

## 5. Target repository layout (foundation slice)

```text
<repository-root>/
├── AGENTS.md                      (existing)
├── opencode.jsonc                 (existing)
├── README-OPENCODE.md             (existing)
├── LICENSE                        (new: AGPL-3.0-only)
├── README.md                      (new: developer quickstart)
├── package.json                   (new: private root, scripts, engines, packageManager)
├── pnpm-workspace.yaml            (new: apps/*, packages/*)
├── pnpm-lock.yaml                 (generated and committed at implementation)
├── turbo.json                     (new)
├── tsconfig.base.json             (new)
├── .npmrc                         (new)
├── .nvmrc                         (new; exact chosen Node LTS major/version)
├── .gitignore                     (new; includes .env, .env.*, node_modules, dist, .next, .turbo, coverage, generated client)
├── .editorconfig                  (new)
├── .env.example                   (new: placeholders only, grouped by variable)
├── apps/
│   ├── api/                       (new: NestJS skeleton; no publishing modules)
│   └── web/                       (new: Next.js App Router skeleton; no mock dashboard)
├── packages/
│   ├── validation/                (new: typed environment/config schemas + tests)
│   └── database/                  (new: Prisma package and scripts; baseline domain migration arrives in Phase 0)
├── infrastructure/
│   └── docker/
│       ├── compose.yaml           (new: local PostgreSQL + Redis only)
│       └── README.md              (new: local service quickstart; destructive-command warnings)
└── docs/                          (existing architecture docs; deployment/security/widgets docs added when content exists)
```

Later phases add, using the same workspace globs without root restructuring:
`apps/worker`, `apps/embed`, `apps/ai-service`, `packages/widget-core`,
`packages/widget-renderers`, `packages/editor-core`, `packages/editor-controls`,
`packages/shared-types`, `packages/security`, `packages/api-client`,
`packages/design-system`, `packages/utilities`, and `infrastructure` production/CDN
definitions. Do not create empty placeholder packages before their phase.

---

## 6. Foundation components

### 6.1 Root workspace and Turborepo

- Root `package.json` is private; defines package manager, Node engine, and scripts:
  `dev`, `build`, `lint`, `format`, `format:check`, `typecheck`, `test`,
  `test:integration`, `db:validate`, `db:generate`, `db:migrate:deploy`, `clean`.
  Scripts call `turbo run <task>` where applicable.
- `pnpm-workspace.yaml` includes `apps/*` and `packages/*`. The foundation creates only
  `apps/api`, `apps/web`, `packages/validation`, and `packages/database`.
- `turbo.json` defines the pipeline with explicit inputs/outputs/env. Build outputs:
  `dist/**`, `.next/**` (excluding `.next/cache/**`), generated client output. Test
  tasks depend on upstream builds where required. Integration tests are excluded from
  the default `test` task or clearly tagged, because they require PostgreSQL/Redis.
- Root README documents prerequisites (pinned Node, pnpm, Docker/Compose), first-run
  setup (copy `.env.example` to `.env`, fill local placeholders, start local services),
  commands, and the warning that destructive commands (`docker compose down -v`,
  `prisma migrate reset`, etc.) require explicit approval per `AGENTS.md`.

### 6.2 `packages/validation` — environment validation

Use one runtime validation library consistently (prefer **Zod**, already contemplated
by the architecture for strict boundary validation; pin it). Export typed loaders, not
raw `process.env` reads:

- **API/worker server env schema:** `NODE_ENV` (`development|test|production`),
  `API_PORT`, `DATABASE_URL` (PostgreSQL URL), `REDIS_URL` (Redis URL),
  `CORS_ALLOWED_ORIGINS` (explicit comma/list of https origins in production; no
  wildcard when credentials are allowed), `LOG_LEVEL`, plus any foundation-only
  variables actually used by code (no unused placeholders).
- **Web env schemas:**
  - server-only: `API_BASE_URL` (server-side calls), `NODE_ENV`;
  - public: an explicit `NEXT_PUBLIC_*` allowlist only (for example
    `NEXT_PUBLIC_API_BASE_URL` as a non-secret browser-visible API root). **No server
    secret may ever use a `NEXT_PUBLIC_` name.**
- **Test/integration env schema:** `TEST_DATABASE_URL`, `TEST_REDIS_URL` or explicit
  test overrides, separate database/index names so tests never touch development data.
- **Local Compose variables:** `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
  (placeholder values in `.env.example`; real local values live in gitignored `.env`).
- **Validation behavior:** parse once at process start (API/worker) and at Next.js
  build/start for server env; fail fast with a clear, redacted error naming the missing
  or invalid variable (never its secret value); apply defaults only for non-secret,
  local-safe values (ports, log level); in `production`, reject placeholders/localhost
  DB URLs and require explicit HTTPS CORS origins. Access validated config via injected
  providers/imports, not scattered `process.env`.
- **Tests (Vitest):** valid minimal env, missing required vars, malformed URLs, wildcard
  CORS rejected in production, server secret never exported in client schema, error
  output contains no secret values, `NEXT_PUBLIC_`/server separation.

No auth, CDN, asset, AI, or iframe env variables are introduced in the foundation;
each arriving phase adds them to its schema and `.env.example` with validation tests
when the feature is implemented (e.g. CDN purge credentials only after O-2/provider
decision; asset limits only after O-1).

### 6.3 `packages/database` — PostgreSQL + Prisma

- PostgreSQL is a first-class local dependency in Compose; the package pins the Prisma
  CLI/client versions and owns `schema.prisma`, generated client output, migrations,
  and database scripts. Only this package runs Prisma commands; apps import its client
  factory.
- `schema.prisma` has the PostgreSQL datasource (`DATABASE_URL` from validated env)
  and client generator with a package-local output directory (generated files
  gitignored). **Do not invent domain tables in the foundation.** The first domain
  models and migration are the Phase 0 baseline described in design §8.2 (widgets,
  drafts, versions, assets, pins, audit, outbox, idempotency, etc., with raw-SQL
  composite FKs, checks, triggers, and partial indexes).
- If Prisma `generate`/`validate` requires at least one model for the foundation smoke
  check, do not add a fake business table: either confirm a model-less schema works with
  the pinned Prisma version or advance the Phase 0 baseline migration into the immediate
  next milestone and activate the migration CI gate there. Record which path was taken.
- Foundation DB verification uses a real connectivity probe (`SELECT 1` through the
  Prisma client or Prisma engine) in the API readiness check and an integration test.
  Client factory handles connection lifecycle and graceful shutdown.
- Scripts in `packages/database`: `prisma:validate`, `prisma:generate`,
  `db:migrate:dev`, `db:migrate:deploy`, `db:studio` (documented as local-only).
  Migration rules: committed and reviewed; never edit an applied/shared migration;
  expand/contract for changes; production migrations require explicit approval.
  `db:migrate:reset` is not exposed as a default script and is never run without
  explicit owner approval.
- CI integration job provides a fresh pinned PostgreSQL service, applies migrations
  when they exist (`prisma migrate deploy`), and checks drift/fresh-database success.
  Foundation has no migration to apply until Phase 0; CI runs `prisma validate` and the
  connectivity smoke first, then the migration gate is enabled with the Phase 0
  baseline.

### 6.4 Redis

- Redis is part of the stack (queues/outbox, rate limits, preview sessions). Per the
  owner decision, **do not** wire a Redis live-pointer cache; pointer reads will use
  PostgreSQL initially.
- Foundation adds the Redis client wrapper in the API (BullMQ-compatible client, e.g.
  the Redis client BullMQ uses, pinned; lazy connect, connect timeout, retry/backoff,
  graceful shutdown). `apps/worker` and BullMQ job processors are added in the phase
  that introduces outbox/worker jobs, not in this foundation.
- Local Redis runs in Compose with pinned image, healthcheck (`redis-cli ping`), named
  volume or explicit ephemeral policy, and localhost-only port binding. It is never a
  source of truth; dev/test volumes may be disposable but `down -v` remains destructive
  and requires approval.
- `/readyz` reports Redis health via `PING`; `/healthz` is process liveness only and
  does not require dependencies. Redis outage must not make liveness fail. No health
  endpoint returns fake statistics or secrets.

### 6.5 `apps/api` — NestJS shell

- NestJS application with strict TypeScript: `src/main.ts`, `AppModule`, typed config
  provider backed by `packages/validation`, and a `HealthModule` exposing:
  - `GET /healthz` — liveness (process up, no dependency calls; 200);
  - `GET /readyz` — readiness (PostgreSQL `SELECT 1` + Redis `PING`; 200 ready, 503 with
    a safe dependency summary when a dependency is unavailable; no stack traces/secrets).
- Global setup: API business routes later mount under `/v1`; health endpoints stay
  outside the versioned business namespace. Enable a global `ValidationPipe`
  (`whitelist`, `forbidNonWhitelisted`, `transform` as appropriate), security headers
  (Helmet or equivalent), explicit CORS allowlist from validated env (no wildcard with
  credentials), request body size limits, request timeouts, graceful shutdown hooks
  (`enableShutdownHooks`), and a structured logger with redaction. Production must not
  expose stack traces. OpenAPI wiring can be added when the first API contracts land in
  Phase 0; foundation may include a non-production-only placeholder if it adds no fake
  endpoints.
- Module layout: `src/config/`, `src/health/`, `src/infra/prisma/`,
  `src/infra/redis/`; later phases add `src/modules/publishing` etc. Do not create
  empty widget/publishing modules now.
- Tests: Vitest unit tests for config/health mapping; Supertest integration tests for
  `/healthz` and `/readyz` with real PostgreSQL/Redis (ready 200, and 503 behavior when
  a dependency is stopped/unreachable or a test double proves the failure path without
  leaking details). A health test must not require production credentials.

### 6.6 `apps/web` — Next.js shell

- Next.js App Router + React + strict TypeScript + Tailwind CSS + shadcn/ui baseline
  (initialize shadcn/ui and add only the minimal foundation primitives actually used;
  no fake dashboard components, charts, metrics, or success states).
- `src/app/layout.tsx`, `src/app/page.tsx` (minimal real shell page; no mock data,
  no invented status metrics), `src/app/globals.css`, shared `src/lib/env.ts` (server
  and public schemas imported only where allowed). Server/client component boundaries
  intentional; server-only env imports never reach client bundles.
- Next config: headers helper for baseline security headers (CSP to be completed when
  concrete app routes/origins exist; coordinate with preview `frame-src` exceptions
  later; no premature domain names beyond local env config), `typedRoutes` if suitable
  for the pinned version, `transpilePackages` for source-shared packages only if needed.
- Build must succeed with placeholder public env values and no database access at build
  time. Server-only code must not be imported into client components; verify with a
  client-bundle env-leak test or static check in foundation CI.
- Scripts: `dev`, `build`, `start`, `lint`, `typecheck`, `test`.

### 6.7 Local Docker services (`infrastructure/docker/compose.yaml`)

- Compose file with exactly two foundation services:
  - `postgres`: pinned PostgreSQL image (exact tag/digest selected and pinned in F3), named
    volume, `healthcheck` using `pg_isready`, `restart: unless-stopped` for local dev,
    ports bound to `127.0.0.1:${POSTGRES_PORT:-5432}:5432`, credentials from env
    variables, no secrets baked into the file.
  - `redis`: pinned Redis image, healthcheck (`redis-cli ping`), localhost-bound
    `127.0.0.1:${REDIS_PORT:-6379}:6379`, explicit persistence/volume policy, no
    default password assumed for loopback-only dev (document that any non-local
    deployment requires auth/TLS per hardened production config).
- Private network; no host-published admin ports beyond localhost; pinned images; named
  volumes. Optional later profiles are reserved (not created now): MinIO for asset
  phases, Ollama for AI phases, worker if containerized later.
- No production deployment definitions. Production Compose/Kubernetes/reverse
  proxy/TLS/CDN is a separate hardened configuration and requires explicit approval.
- Document Docker Desktop/WSL 2 on Windows as a prerequisite. On the current host Docker
  Desktop 4.103.0 is running with an accessible engine and WSL 2 Ubuntu 26.04.1 is
  initialized; project commands run **inside WSL Ubuntu** because native Windows
  `turbo.exe` is blocked by Smart App Control (§3, §11). `docker compose down -v` and
  volume deletion are destructive and are not run without explicit approval.

### 6.8 Environment files

- `.env.example` documents only the foundation variables with safe placeholders:
  `NODE_ENV`, `API_PORT`, `WEB_PORT`/`PORT` (as used by Next), `LOG_LEVEL`,
  `DATABASE_URL`, `REDIS_URL`, `CORS_ALLOWED_ORIGINS`, `API_BASE_URL`,
  `NEXT_PUBLIC_API_BASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
  `POSTGRES_PORT`, `REDIS_PORT`, plus test database/Redis URLs if separate. Values are
  placeholders/local-only (e.g. `postgresql://widgetforge:change-me-local-only@localhost:5432/widgetforge_dev`).
  Never put real secrets, production hostnames, provider credentials, or asset/CDN
  decisions in the example.
- `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), keys, coverage,
  build outputs, generated Prisma client, and local volumes. `AGENTS.md` rules apply:
  never read/print real `.env`, keys, or credentials.

### 6.9 Tests and local verification harness

- Vitest configured at root/shared config; each package/app owns its tests and
  `test`/`test:integration` scripts. Supertest used for API tests. Playwright is added
  only when there is browser behavior to test (Phase 1/2 web flows); foundation can
  scaffold configuration only if a real smoke test exists — no placeholder passing
  tests that assert nothing.
- Integration tests use real PostgreSQL and Redis (local Compose or CI service
  containers), dedicated test database/index, migrations when present, and clean up
  their own data. No mocks of database constraints for constraint tests; health
  integration uses real services.
- Foundation test coverage is deliberately small and real: env validation, health
  mapping, API liveness/readiness, database connectivity, Redis connectivity, and web
  build/typecheck. No coverage threshold is fabricated; per-change tests are required
  by `AGENTS.md`.

---

## 7. CI plan

**CI provider (approved 2026-12-31): GitHub Actions; repository host: GitHub.** When F8
is reached, implement these stages as GitHub Actions workflow(s) under
`.github/workflows/` (for example `.github/workflows/ci.yml`) with least-privilege
`permissions: contents: read`, third-party actions pinned to full commit SHAs, and no
`pull_request_target`. Record workflow details in `docs/deployment/ci.md` when created.
Do not create workflow files before F8, and do not create a GitHub repository/remote in
F0.

### 7.1 Triggers and required stages

Triggers: pull requests and pushes to the default branch. No deployment, publish, or
release automation in the foundation.

| Stage | What it runs | Notes / failure policy |
|---|---|---|
| **install** | Exact Node.js **26.15.1**, exact pnpm **12.31.0** (standalone or optional Corepack), `pnpm install --frozen-lockfile`; cache pnpm store + Turbo cache keyed on lockfile hash | No lockfile drift; no floating Node/pnpm versions; no install scripts outside the pnpm allowlist |
| **static** | `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @widgetforge/database exec prisma validate` (or root `db:validate`) | All must pass; full repo required at foundation size (affected-only optimization optional later) |
| **unit** | `pnpm test` (Vitest, excluding integration) | Includes environment-validation tests and health mapping tests |
| **build** | `pnpm build` (Turbo: API compile, Next.js production build, package builds) | Web build receives only placeholder public env; no server secrets; no DB needed at build |
| **integration** | Fresh PostgreSQL + Redis service containers (pinned images); `pnpm test:integration` (Supertest health/ready checks against real services; `prisma migrate deploy` once the Phase 0 baseline migration exists) | Ephemeral service data; no production URLs or secrets; no destructive commands against shared resources |
| **security** | Secret scanning (GitHub-native and/or a pinned scanner selected and pinned in F8), `pnpm audit --prod` (or chosen OSV audit) with documented high/critical policy, dependency lockfile check | Do not log secret values; allowlist process requires review; tool choice recorded in `docs/deployment/ci.md` |
| **ci-gate** | Aggregates required jobs into one required status check for branch protection | Branch protection requires this gate plus review; no direct pushes to default branch |

### 7.2 Future test stages (not foundation)

Phase 0+ enables migration/constraint/fixture gates (C-01/C-02/C-03/C-10/C-12);
Phase 2 adds Playwright SRI/CSP/cache tests; Phase 1–3 add browser/accessibility/E2E;
Phase 4 adds the iframe attack suite, k6 load tests, and ZAP baseline. These are
already defined in the acceptance review §9–§10 and design §19; the foundation CI
structure must leave room for them without adding fake or placeholder jobs now.

### 7.3 CI hygiene rules

- No deploy, publish, production migration, or secret-rotation steps.
- Never run `prisma migrate reset`, `docker compose down -v`, or similar destructive
  commands in CI or local scripts; CI integration uses disposable service containers and
  fresh test databases only.
- Least-privilege job permissions; secrets not available to pull requests from forks;
  build logs contain no environment dumps or secret values.
- Remote Turbo cache stays off until a reviewed decision; if enabled later, no secrets
  or sensitive outputs are uploaded.
- CI must pass on a clean checkout before the foundation is considered complete.

---

## 8. Security and compliance baseline for the foundation

- No secrets in source, `.env.example`, fixtures, logs, or client bundles; `.env` is
  gitignored; secret scanning is in CI.
- API: global validation whitelist, security headers, explicit CORS allowlist (no
  credentialed wildcard), body size limits, timeouts, safe error responses, graceful
  shutdown, structured logs without sensitive data.
- Web: no server secrets in `NEXT_PUBLIC_*` or client bundles; baseline security
  headers helper; no fake data/metrics; accessible, responsive base components once UI
  is added.
- PostgreSQL/Redis: localhost-only binds in local Compose; credentials from env;
  least-privilege CI services; no production network exposure or admin consoles
  published.
- License: AGPL-3.0-only (`LICENSE`, package metadata); no copied third-party branding,
  text, or assets.
- No analytics (post-v1), no iframe runtime, no CDN provider config, no asset limits
  or scanning provider, and no invented production domains.

---

## 9. Foundation implementation steps (exact order)

These steps are to be executed **only after** the owner confirms the kickoff
prerequisites. No step includes deployment.

1. **F0 — Kickoff prerequisites and decisions (COMPLETE 2026-12-31).**
   - Approved decisions recorded 2026-12-31: repository host **GitHub**; CI provider
     **GitHub Actions**; Node.js **26.15.1 LTS** exact; pnpm **12.31.0** exact; formatting
     **Prettier**; linting **ESLint with TypeScript support**; type checking **TypeScript
     strict mode**; repository architecture **pnpm workspaces + Turborepo**.
   - Git initialization: the actual repository root was confirmed at
     `D:\Usman\widgetforge\widgetforge-opencode-system\widgetforge-opencode-system`.
     The Project Owner gave explicit confirmation, and `git init -b main` was run
     successfully. No GitHub remote was created and nothing was pushed; no commits exist
     yet.
   - Prerequisites verified on the current Windows host: Node.js v26.15.1, npm 11.14.0,
     pnpm 12.31.0, Git 2.53.0.windows.2, WSL 2 (WSL 3.0.5.0; default Ubuntu, default
     version 2), and Docker Desktop 4.103.0 running with an accessible engine (CLI
     29.10.2; Compose v5.8.1; `docker info` exits 0). Corepack is absent and optional.
   - No asset/CDN/domain decisions are needed for foundation; O-1/O-2/O-3 remain open.
2. **F1 — Root workspace bootstrap (COMPLETE 2026-12-31; verified in WSL Ubuntu).**
   - Created: `LICENSE` (AGPL-3.0-only), root `package.json`, `pnpm-workspace.yaml`,
     `turbo.json`, `tsconfig.base.json`, `.npmrc`, `.nvmrc`, `.gitignore`, `.editorconfig`,
     `.env.example`, `.prettierrc.json`, `.prettierignore`, `eslint.config.mjs`,
     `README.md`, and `pnpm-lock.yaml`; pinned `packageManager` (`pnpm@12.31.0`),
     `engines` (Node 26.15.1 / pnpm 12.31.0), and exact root devDependencies.
   - WSL environment: Ubuntu 26.04.1 LTS (user `dell`) with verified Linux Node.js
     **26.15.1** and pnpm **12.31.0** installed under `/home/dell/.local/bin`; repo
     mounted at `/mnt/d/Usman/widgetforge/widgetforge-opencode-system/widgetforge-opencode-system`.
   - Verified inside WSL: `pnpm install --frozen-lockfile` (added
     `@turbo/linux-64@2.11.19`), `pnpm exec turbo --version` → 2.11.19, `pnpm
     format:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`, and
     `pnpm test:integration` (0 workspace packages; Turbo exits 0), plus TypeScript
     base-config option validation.
   - Native Windows `turbo.exe` remains blocked by Smart App Control and is not used;
     Windows security was not modified or bypassed. Use WSL for project commands on this
     host. The lockfile is generated but not committed (commits require an explicit owner
     request per `AGENTS.md`).
3. **F2 — `packages/validation` (COMPLETE 2026-12-31; verified in WSL Ubuntu).**
   - Implemented `@widgetforge/validation`: `parseApiEnv`, `parseWebServerEnv`,
     `parseWebPublicEnv`, `parseTestEnv`, `parseComposeEnv`, exported schemas/constants
     and `EnvValidationError`; Zod 4.6.7 pinned; strict ESM TypeScript build
     (`tsconfig.build.json`) plus typecheck config; tests under `packages/validation/test`.
   - Verified: package `build`, `typecheck`, `lint`, and Vitest (3 files / 39 tests
     passed); root `pnpm install --frozen-lockfile`, `format:check`, `lint`, `build`,
     `typecheck`, and `test` pass under WSL/Turbo; built-package import smoke test passes.
   - No secrets or raw input values appear in validation errors (tested); public web
     schema returns only `NEXT_PUBLIC_API_BASE_URL`.
4. **F3 — Local Docker services (COMPLETE 2026-12-31; verified and running).**
   - Added `infrastructure/docker/compose.yaml` and `infrastructure/docker/README.md`:
     `postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b`
     and `redis:8.10-alpine@sha256:2a58d42216369bf49c5054fd0c6dd01586c1805f84af3ec93a3bcb88f8d119cd`
     only; loopback-only ports `127.0.0.1:${POSTGRES_PORT:-5432}` and
     `127.0.0.1:${REDIS_PORT:-6379}`; named volumes (`widgetforge_postgres_data` at
     `/var/lib/postgresql` for PostgreSQL 18 layout; `widgetforge_redis_data` at `/data`
     with AOF everysec); healthchecks (`pg_isready`, `redis-cli ping`); env-driven
     credentials from root `.env`/`.env.example`; dedicated `widgetforge` bridge network;
     bounded json-file logging; README includes destructive-command warning for
     `down -v`.
   - Verified from repo root (Docker Desktop 29.10.2 / Compose v5.8.1, Docker bin on
     PowerShell PATH for credential helper): `docker compose --env-file .env.example -f
     infrastructure/docker/compose.yaml config` exit 0; `up -d --wait` started both
     containers healthy; `compose ps` confirmed `healthy`; `redis-cli ping` → `PONG`;
     `pg_isready` → accepting connections; WSL reaches `127.0.0.1:5432` and
     `127.0.0.1:6379`; volumes created. Services left running for F4.
   - No MinIO/Ollama/worker/production configuration added; no destructive command run.
5. **F4 — `packages/database` (COMPLETE 2026-12-31; verified in WSL with live PostgreSQL).**
   - Added `@widgetforge/database` with pinned **Prisma 7.10.1** (`prisma`,
     `@prisma/client`, `@prisma/adapter-pg`) and `dotenv` 18.0.10; model-less
     `prisma/schema.prisma` (`prisma-client` generator output `src/generated/prisma`,
     gitignored; PostgreSQL provider); `prisma7.config.ts` loading gitignored root `.env`
     when present; scripts for build/typecheck/test/integration/lint and
     `db:validate`/`db:generate`/`prisma:validate`/`prisma:generate`/`db:migrate:dev`/
     `db:migrate:deploy`/`db:studio`; README with env/scripts/migration rules.
   - **Model-less Prisma path confirmed:** `prisma validate` and `prisma generate` both
     succeed with no models, so no fake table was needed and the Phase 0 baseline
     migration remains the first real schema/migration. Generated client compiles in
     strict ESM build.
   - Exports `createDatabaseClient({ connectionString })` (lazy `PrismaPg` adapter),
     `closeDatabaseClient`, `DatabaseConfigurationError` (safe redacted messages), and
     `checkDatabaseConnection` (`SELECT 1`); unit tests cover safe config rejection and
     probe contract; integration test connects to the running local PostgreSQL.
   - `pnpm approve-builds @prisma/engines prisma` recorded
     `allowBuilds: {'@prisma/engines': true, prisma: true}` in `pnpm-workspace.yaml`;
     `turbo.json` passes `DATABASE_URL`/test URLs into `test:integration` and
     `DATABASE_URL` into `db:migrate:deploy` (Turbo strict env mode otherwise strips
     them).
   - Verified: `db:validate`, build, typecheck, lint, **9 unit tests**, **1 live
     PostgreSQL integration test**, and root Turbo `build`/`typecheck`/`test`/
     `test:integration`/`db:validate`/`db:generate`/`format:check`/`lint` pass; built
     package probe against `widgetforge_dev` succeeds. No domain tables or migrations
     created; no destructive DB commands run.
6. **F5 — `apps/api` NestJS shell (COMPLETE 2026-12-31; verified in WSL with live
   PostgreSQL and Redis).**
   - Added `@widgetforge/api` (`"type": "module"`, compiled via `tsc` to `dist/`) with
     pinned NestJS 12.8.0 (`@nestjs/common`, `@nestjs/core`,
     `@nestjs/platform-express`), reflect-metadata 0.2.2, rxjs 7.8.2, helmet 9.0.0,
     class-validator 0.15.1, class-transformer 0.5.1, ioredis 6.2.0; devDependencies
     supertest 7.3.2, @types/supertest 7.2.1, @types/express 5.0.6.
   - `src/main.ts` parses `process.env` once with `parseApiEnv`, fails fast (exit 1) with
     a redacted JSON error, calls `enableShutdownHooks()`, and listens on `API_PORT`.
     `AppModule.register(env)` wires `ApiConfigModule` (`API_ENV`), `PrismaModule`,
     `RedisModule`, and `HealthModule` with explicit injection tokens.
   - `createApiApp` applies Helmet and `x-powered-by` disable, explicit CORS allowlist
     (credentials only for configured origins), global `ValidationPipe` (`whitelist`,
     `forbidNonWhitelisted`, `transform`), `/v1` global prefix excluding
     `healthz`/`readyz`, `512kb` body limits, and server timeouts (request 10s, headers
     8s, keep-alive 5s).
   - `GET /healthz` is dependency-free liveness (`200 {status:"ok",
     service:"widgetforge-api"}`); `GET /readyz` runs PostgreSQL `SELECT 1` + Redis
     `PING` with a 1.5s readiness timeout and `Cache-Control: no-store`, returning `200`
     ready or `503` with the same safe `{status, checks}` shape and no error text,
     credentials, hosts, or stack traces.
   - `PrismaModule` wraps `@widgetforge/database` (lazy client; closed on shutdown).
     `RedisModule` wraps `ioredis` (lazy connect, offline queue disabled, 2s connect
     timeout, bounded retry backoff, `error` listener, shutdown waits for socket end after
     `QUIT` with 2s disconnect fallback). `JsonLogger` honors the validated `LOG_LEVEL`
     threshold (`silent` disables output), emits JSON-lines, drops
     unstructured objects, truncates long text, redacts URL userinfo/auth schemes/secret
     assignments, and omits stack traces in production.
   - Added unit tests (health mapping/fail-closed/missing checks/timeouts; logger
     structure/redaction/production trace omission/truncation) and Supertest integration
     tests against live PostgreSQL/Redis plus an unreachable-dependency `503` case. Added
     `apps/api/README.md` (endpoints, env, global setup, scripts, local smoke steps).
   - Verified: package build/typecheck/lint pass; **21 unit tests** and **9 integration
     tests** pass; root Turbo `format:check`, `lint`, `build` (3 packages), `typecheck`,
     `test`, and `test:integration` pass with env supplied; built `node dist/main.js`
     smoke returned health/ready 200 and missing-env exit 1 with redacted JSON. First
     CommonJS build was discarded because `require()` could not resolve ESM-only
     workspace packages; ESM API build was verified under Node. No domain routes or
     migrations added; no `dev` watcher script yet.
7. **F6 — `apps/web` Next.js shell (COMPLETE 2026-12-31; verified in WSL).**
   - Added `@widgetforge/web` (`"type": "module"`, strict TypeScript, App Router)
     with pinned Next.js 16.5.3, React/React-DOM 19.3.1, Tailwind CSS +
     `@tailwindcss/postcss` 4.3.5, PostCSS 8.5.35, and shadcn/ui radix-nova baseline
     (`components.json`, only Button; `radix-ui` 1.10.1, class-variance-authority
     0.7.1, cn 0.5.2, tw-animate-css 1.5.0, shadcn 4.24.1). Removed the unused
     lucide-react dependency the CLI added and pinned every version exactly.
   - Minimal real shell page: `src/app/layout.tsx` (metadata, system font stack),
     `src/app/page.tsx` (server component, honest "not built yet" copy, no mock
     dashboard/metrics) and `src/components/health-link.tsx` (`'use client'` Button
     link receiving `${NEXT_PUBLIC_API_BASE_URL}/healthz` as a prop).
   - `src/lib/env.ts` wraps `parseWebServerEnv`/`parseWebPublicEnv`; strict production
     rules remain the default, while `next.config.ts` and the shell page pass
     `{ production: false }` for foundation builds/render with local placeholders
     (production domains remain open O-3). `next.config.ts` loads root `.env` when
     present without overriding existing env and applies baseline security headers
     (CSP, COOP/CORP, Permissions-Policy, Referrer-Policy, nosniff, X-Frame-Options,
     production-only HSTS) to all routes; `poweredByHeader: false`, `typedRoutes: true`,
     `reactStrictMode: true`, and Next agent-file generation disabled.
   - Boundary enforcement: `test/unit/client-boundary.test.ts` fails if a `'use client'`
     module imports `env.ts`/`server-only`; `scripts/check-client-bundle.mjs` runs after
     `next build` and scans `.next/static` for server-only env references and the
     `server-only` guard. `turbo.json` `build` env passes `NEXT_PUBLIC_API_BASE_URL` and
     `API_BASE_URL`; `.gitignore` ignores generated `next-env.d.ts`.
   - Next's CommonJS config loader could not resolve ESM-only
     `@widgetforge/validation`; added a `require` export condition pointing to the ESM
     build, verified through Node 26 `require(esm)` (package remains ESM).
   - Added `packages/database/scripts/with-generated-client.mjs`: wraps
     `prisma generate` + the package task (build/typecheck/test/test:integration) in a
     cross-process OS-temp lock keyed by package path, because Turbo can run
     `database:build` concurrently with `database:typecheck`/`database:test` and parallel
     `prisma generate` runs into the same output fail intermittently with `EEXIST`.
     Direct package commands stay self-contained; stale locks from dead PIDs are
     reclaimed. Verified two concurrent `db:generate` runs both exit 0 and forced
     `turbo run typecheck --force` / `turbo run test --force` pass.
   - Added `apps/web/README.md` (env, headers, boundary, scripts, shadcn usage).
   - Verified: web unit tests **3 files / 11 tests**, lint, typecheck (`next typegen` +
     `tsc --noEmit`), production build with placeholder public env, post-build bundle
     scan, canary absence from `.next/static`, `next start` 200 page/headers/CSS, and
     `next dev` 200 with development CSP and no regenerated `AGENTS.md`; root
     `install --frozen-lockfile`, `format:check`, `lint`, `build` (4 tasks),
     `typecheck` (6 tasks), `test` (80 unit tests across 4 packages), `db:validate`, and
     `test:integration` (10 tests, DB 1 + API 9) pass. No fake data, DB access at build,
     or production domains; `lucide-react` is not installed.
8. **F7 — Local verification pass (COMPLETE 2027-01-01; verified in WSL on `.env`
   state).**
   - Confirmed Docker Desktop engine 29.10.2 and pinned Compose services healthy:
     `widgetforge-postgres-1` and `widgetforge-redis-1`, ports `127.0.0.1:5432` and
     `127.0.0.1:6379` reachable from WSL; images unchanged (PostgreSQL 18.6-alpine,
     Redis 8.10-alpine).
   - Created local gitignored `.env` as a copy of `.env.example` (placeholder/local-only
     values; contents not printed; not tracked). No source, dependency, or version
     changes were required.
   - Ran without exporting extra env: `pnpm install --frozen-lockfile` (lockfile up to
     date), `pnpm format:check`, `pnpm lint`, `pnpm exec turbo run typecheck --force`
     (6 tasks, web types generated), `pnpm exec turbo run test --force` (6 tasks,
     **80 unit tests**: validation 39, database 9, API 21, web 11), `pnpm exec turbo run
     build --force` (4 tasks; web loaded root `.env` itself, client-bundle scan passed
     for 11 static files), and `pnpm db:validate` (schema valid).
   - Ran `pnpm test:integration` with env sourced from local `.env` in a subshell (no
     values printed): 4 tasks, **10 tests** passed (database 1, API 9).
   - Live smoke: API started with `.env` env served `/healthz` 200 and `/readyz` 200;
     web `next start` (no exported web env, so root `.env` loaded by `next.config.ts`)
     served `/` 200 with title `WidgetForge` and health link
     `http://localhost:3001/healthz`; the linked API URL returned 200; both processes
     stopped afterward.
   - `git check-ignore .env` yes and `git ls-files .env` empty; no destructive DB/volume
     commands. No commits were created (files remain untracked until owner requests an
     initial commit); F8 CI workflow remains next.
9. **F8 — CI workflow and branch protection (COMPLETE 2027-01-01; workflow locally
   validated, activated on GitHub after explicit owner approval).**
   - Added `.github/workflows/ci.yml` implementing all §7 stages as separate jobs:
     `install`, `static`, `unit`, `build`, `integration`, `security`, and `ci-gate`
     (`if: always()`, needs all six, succeeds only if every result is `success`).
     Triggers: `pull_request` and `push` to `main`; no `pull_request_target`; no deploy,
     publish, release, or production-migration steps. Top-level
     `permissions: contents: read`; `ci-gate` `permissions: {}`; every checkout uses
     `persist-credentials: false`; no secrets referenced; telemetry disabled; remote
     Turbo cache disabled.
   - Pinned tools/actions: Node 26.15.1, pnpm 12.31.0 (via `pnpm/action-setup` v6.1.1
     `73e46992e05b19abd31f2f3c20e0e7370d762115`), `actions/checkout` v7.0.1
     `3d3c42e5aac5ba805825da76410c181273ba90b1`, `actions/setup-node` v7.2.0
     `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`, `actions/cache` v6.1.0
     `55cc8345863c7cc4c66a329aec7e433d2d1c52a9`; gitleaks 8.30.1 archived with SHA-256
     `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`; service images
     pinned by digest (`postgres:18.6-alpine`, `redis:8.10-alpine`).
   - Caching: pnpm store via `pnpm/action-setup` (`cache: true`,
     `cache_dependency_path: pnpm-lock.yaml`); Turbo `.turbo/cache` via `actions/cache`
     with job-specific key including runner OS, lockfile hash, and commit SHA, plus
     restore prefixes. Every job runs `pnpm install --frozen-lockfile`.
   - Build job env is placeholder-public only (`NEXT_PUBLIC_API_BASE_URL` and
     `API_BASE_URL` = `http://localhost:3001`), no database/Redis/secret env; web
     client-bundle check runs inside `pnpm build`.
   - Integration job starts fresh pinned PostgreSQL 18.6-alpine + Redis 8.10-alpine
     service containers with healthchecks, literal CI-only placeholder credentials,
     database `widgetforge_test`, Redis DB index 1; runs `pnpm test:integration`. No
     migration step yet; Phase 0 enables `prisma migrate deploy` + fresh-database/drift
     gate with the baseline migration. No destructive commands.
   - Security job: full-history checkout (`fetch-depth: 0`), frozen install then
     `pnpm install --frozen-lockfile` + `git diff --exit-code -- pnpm-lock.yaml`,
     `pnpm audit --prod --audit-level=high` (fail on high/critical; registry errors fail
     closed; currently no known vulnerabilities), checksum-verified gitleaks 8.30.1
     install, and `gitleaks git --no-banner --redact --exit-code 1 .` (default rules, no
     allowlist/baseline; no secrets printed). GitHub-native secret scanning and push
     protection remain a repository-settings step to enable when the remote exists.
   - Added `docs/deployment/ci.md` recording scope, pins, caching, job behavior, security
     policy, branch-protection runbook, and activation checklist. Intended required
     branch-protection check: `ci-gate` (with PR review, stale-approval dismissal,
     conversation resolution, up-to-date branch, blocked force-push/deletion, no bypass).
   - Local validation: `actionlint` 1.7.12 exits 0 on the workflow (shellcheck binary is
     not installed on this host, so its optional shellcheck integration did not run);
     `pnpm audit --prod --audit-level=high` reports "No known vulnerabilities found";
     gitleaks 8.30.1 full-history scan passes on a temporary committed copy excluding the
     local `.env` (1 commit, 115 files, no leaks); clean-copy simulation (no `.env`,
     `node_modules`, caches, or build outputs) passes frozen install, format:check, lint,
     typecheck (6 tasks), db:validate, 80 unit tests, and build (4 tasks, placeholder
     public env only, 11-file client-bundle check).
   - GitHub activation (2027-01-01, after explicit owner approval): initial commit
     `17a842660d051e3a037ef0772856dc78c804e8e5` (`chore: initialize WidgetForge
     foundation and CI workflow`; author `USMAN AHMAD
     <117652461+usmanahmad8@users.noreply.github.com>`; 115 files; no `.env` or build
     artifacts staged) on `main`; remote `origin` added as
     `https://github.com/usmanahmad8/widgetforge.git` (public); `main` pushed with
     upstream tracking `origin/main` (working tree clean; local gitignored `.env`
     untracked). GitHub Actions run `53055442487` (event `push`, commit `17a8426`,
     created `2026-12-31T23:27:57Z`, completed `2026-12-31T23:29:29Z`,
     `https://github.com/usmanahmad8/widgetforge/actions/runs/53055442487`) completed
     **success**; `install` (11 steps), `build` (12), `security` (15), `unit` (12),
     `static` (15), `integration` (14), and `ci-gate` (3) all succeeded with zero failed
     steps. Using the owner's existing credential helper via GitHub API (token never
     printed): `main` branch protection applied and read back — required pull request,
     required status check `ci-gate` with `strict: true`, **0 required approving
     reviews** (owner-approved solo-maintainer adjustment on 2027-01-01 from the
     original 1-review setting because the single owner account cannot approve its own
     PR; second reviewer can be re-enabled if a collaborator is added), dismiss stale
     reviews setting retained, code-owner review not required, last-push approval not
     required, required conversation resolution, admins enforced (no bypass), force
     pushes and deletions blocked, no required linear history; Actions permission
     `sha_pinning_required: true`; workflow default permissions already `read` with PR
     approval disabled; native secret scanning and push protection already `enabled`.
     Not changed: Dependabot security updates, non-provider secret patterns, and
     validity checks remain disabled. Activation verification used the `main` push run
     (run `53055442487`); follow-up docs PR #1 (branch `docs/f8-activation`) exercised
     the `pull_request` trigger with run `53056033785` (all seven jobs success) and was
     merged under the solo-maintainer protection. F8 is complete; F9 is next.
10. **F9 — Foundation exit review and handoff (COMPLETE 2027-01-01; no production
    changes).**
    - Added `docs/architecture/reviews/foundation-exit-review.md`: PASS result, all ten
      §10 exit criteria checked with evidence, approved F0 kickoff decisions verified,
      remaining pinned versions/providers/actions/service images recorded, Prisma path
      (model-less schema + no placeholder tables + Phase 0 baseline migration
      requirements) recorded, and Phase 0 handoff in acceptance-review §10 order.
    - Fresh GitHub clone at reviewed baseline `f610d26` (115 tracked files, no `.env`,
      no tracked secret env files) verified in WSL: gitleaks 8.30.1 dir no leaks;
      `pnpm install --frozen-lockfile`; `format:check`; `lint`; `typecheck` (6 tasks);
      `test` (6 tasks / 80 unit tests: validation 39, database 9, API 21, web 11);
      `db:validate`; `build` (4 tasks, placeholder public env only, 11-file client-bundle
      check); `test:integration` (4 tasks / 10 tests against real local PostgreSQL +
      Redis); `pnpm audit --prod --audit-level=high` no known vulnerabilities; clean
      worktree after checks. LICENSE present; root + 4 package manifests AGPL-3.0-only.
    - Live GitHub checks read back: post-merge `main` run `53058069464` on `f610d26`
      passed all seven jobs; PR #1 runs `53056033785`/`53057368783` passed; PR #1 merged
      (`f610d26`); branch protection/security settings as recorded in
      `docs/deployment/ci.md` (solo-maintainer 0 approvals, strict `ci-gate`, etc.).
      The F9 documentation is merged through a docs-only PR under the same protection.
    - Recorded known non-blocking caveats/follow-ups in the exit review: solo-maintainer
      review policy, audit/gitleaks scope, provider-managed `ubuntu-latest` runner
      image, baseline CSP `'unsafe-inline'`, foundation placeholder public-env policy,
      no API dev watcher, Prisma Node-26 install notice, no production infrastructure,
      and open O-1/O-2/O-3/H-08/H-09 gates.
    - Handoff at F9: Phase 0 had not started; next action was **Phase 0.1 — wait-free
      contract artifacts**. **Post-F9 update (2027-01-01): Phase 0.1 is complete** in
      `packages/shared-types` (121 tests) + `packages/widget-core` (12 tests); see
      [`phase-0.1-contracts.md`](../contracts/phase-0.1-contracts.md). Next is **Phase
      0.2 — database baseline**, then Phase 0.3 persistence primitives and Phase 0.4
      protocol/config contracts. No deploy job, production change, or domain migration
      was added.

---

## 10. Foundation exit criteria (definition of done)

All ten criteria below were observed and reported at the F9 exit review on 2027-01-01;
evidence is recorded in
[`foundation-exit-review.md`](../reviews/foundation-exit-review.md).

- [x] Git repository/branch exists as confirmed by the owner; foundation files are
      tracked; no secrets or real `.env` files are tracked.
- [x] `pnpm install --frozen-lockfile` succeeds from a clean checkout with the pinned
      Node LTS and pnpm version; lockfile is committed.
- [x] `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`
      pass locally and in CI on a clean checkout.
- [x] Environment validation fails fast on missing/invalid variables with redacted error
      messages; tests prove no secret value is included and `NEXT_PUBLIC_*` separation
      holds.
- [x] Local PostgreSQL and Redis start with the pinned Compose services; API `/healthz`
      returns 200; `/readyz` verifies real PostgreSQL and Redis and returns 503 safely
      when a dependency is unavailable; Supertest integration tests pass.
- [x] Next.js production build succeeds with placeholder public env only; minimal page
      renders; no fake dashboard metrics/data; no server secrets in client output.
- [x] `packages/database` validates and connects; the Phase 0 baseline migration path
      is recorded (and not replaced by invented domain tables).
- [x] CI pipeline passes on a fresh checkout with all required stages and no deploy
      steps; branch protection/required checks configured (if repository host supports
      it); provider/version decisions recorded.
- [x] No publishing domain code, iframe runtime, analytics, CDN provider, asset/scanning
      limits, production domains, or production deployment exists yet.
- [x] Foundation README documents local setup/commands and destructive-command policy;
      `LICENSE` (AGPL-3.0-only) and package license metadata are present.

---

## 11. Risks, prerequisites, and open items tracked by this plan

| Item | Type | Handling |
|---|---|---|
| Docker Desktop 4.103.0 running and accessible (CLI 29.10.2, Compose v5.8.1, server 29.10.2); WSL 3.0.5.0 installed (Ubuntu default, version 2) | Environment prerequisite — **verified 2026-12-31** | Current OpenCode shell's inherited PATH lacks the Docker bin directory; a fresh PowerShell window should load it from the user PATH. Re-verify `docker info` before F3/F7. |
| Node.js 26.15.1, npm 11.14.0, pnpm 12.31.0, Git 2.53.0.windows.2 on this host; Corepack absent (optional) | Verified 2026-12-31 | Pin exact Node/pnpm versions in `.nvmrc`, CI, `packageManager`; standalone pnpm install is acceptable; re-verify before later steps |
| Git repository initialized locally on `main` in F0 after owner confirmation; no commits and no remote; GitHub/Actions approved | **Resolved at F8 (2027-01-01)** | After explicit owner approval: initial commit `17a842660d051e3a037ef0772856dc78c804e8e5` on `main`, public GitHub remote `https://github.com/usmanahmad8/widgetforge.git`, push tracking `origin/main`, working tree clean, `.env` ignored/untracked. GitHub Actions runs `53055442487` (push) and `53056033785` (PR #1) passed all seven jobs; `main` branch protection (PR required, strict `ci-gate`, 0 required approvals, admins enforced, no force-push/deletion), Actions SHA pinning required, default workflow read permissions, and native secret scanning/push protection are live. |
| Solo-maintainer merges with required review + no bypass | Resolved at F8 by owner-approved adjustment | The owner initially approved 1 required approving review, which blocked the single-account owner from merging PR #1. On 2027-01-01 the owner approved the solo-maintainer adjustment: required approving reviews set to 0 while keeping a pull request, strict `ci-gate`, conversation resolution, admin enforcement (no bypass), and blocked force-pushes/deletions. PR #1 was merged under this policy. A second reviewer can be re-enabled if a collaborator is added later. |
| **Native Windows `turbo.exe` (`@turbo/windows-64@2.11.19`) blocked by Smart App Control / Code Integrity policy** — `spawn UNKNOWN` / event IDs 3033, 3077; `VerifiedAndReputablePolicyState=1` | **Worked around via WSL (F1 verified complete); native Windows Turbo remains unavailable** | Windows security was not modified or bypassed. Linux Node 26.15.1 + pnpm 12.31.0 are installed in WSL Ubuntu 26.04.1; Linux Turbo 2.11.19 runs successfully there. **All project commands on this host must run inside WSL**, not Windows-native PowerShell. If native Windows execution is ever required, owner/IT must resolve the Application Control policy. |
| Root and package tooling installed through F6: Turbo 2.11.19, TypeScript 6.0.3 (compatible with typescript-eslint 8.79.0 and Next 16's ESLint config peer; TypeScript 7.1.2 is outside those ranges), Prettier 3.10.3, ESLint 10.17.0, Vitest 5.1.2, Zod 4.6.7, Prisma 7.10.1 (`prisma`/`@prisma/client`/`@prisma/adapter-pg`), dotenv 18.0.10, NestJS 12.8.0 (`common`/`core`/`platform-express`), helmet 9.0.0, class-validator 0.15.1, class-transformer 0.5.1, ioredis 6.2.0, reflect-metadata 0.2.2, rxjs 7.8.2, supertest 7.3.2, Next.js 16.5.3, React/React-DOM 19.3.1, Tailwind CSS/@tailwindcss/postcss 4.3.5, PostCSS 8.5.35, radix-ui 1.10.1, class-variance-authority 0.7.1, cn 0.5.2, tw-animate-css 1.5.0, shadcn 4.24.1; lockfile exact pins; Linux optional packages installed under WSL; pnpm 12 `allowBuilds` permits `@prisma/engines` and `prisma` build scripts | **Implemented/verified in WSL 2026-12-31** | Version choices are exact-pinned in package manifests/lockfile. lucide-react was removed because no icon is used. Docker images are pinned in Compose (F3). |
| Next.js config loader (CommonJS) vs ESM-only workspace packages | Resolved at F6 | `next.config.ts` requires `@widgetforge/validation`; adding a `require` export condition to its ESM build works via Node 26's built-in `require(esm)`. `next typegen` and builds pass. Keep this bridge in mind if another ESM package is imported from a CJS-loaded config/tool. |
| Foundation web build/render with placeholder public env vs strict production URL rules | Deliberate foundation policy | `parseWebPublicEnv`/`getPublicEnv` remain strict in production by default (tested), but `next.config.ts` and the shell page explicitly use `{ production: false }` so `.env.example` local placeholders build and render. Production domains remain open (O-3); real deployments must provide HTTPS public URLs and tighten the shell call. |
| Next.js 16 auto-generates `AGENTS.md` agent rules during dev/build | Disabled in F6 | `agentRules: false` and `experimental.agentUpgrade: false` in `next.config.ts`; the generated `apps/web/AGENTS.md` was removed and dev smoke confirmed no recreation. |
| Next.js App Router CSP needs inline bootstrap allowances in the foundation | Baseline CSP documented | CSP uses `'unsafe-inline'` for scripts/styles (dev also `'unsafe-eval'`, `ws: wss:`), no third-party origins/wildcards; tighten with nonce/hash when concrete app routes land. `frame-ancestors 'none'`, `frame-src` preview exceptions belong to later preview work. |
| Prisma 7.10.1 `preinstall` prints an unsupported-Node notice on Node 26.15.1 (its engines list 20.19/22.12/24) | Known warning; verified working | `prisma validate`, `prisma generate`, CLI commands, and live PostgreSQL integration all succeed on Node 26.15.1. Do not silently upgrade Prisma (8.x is a major change) or Node; re-check when Prisma publishes Node 26 support. |
| API package format must match ESM-only workspace packages | Resolved at F5 | `apps/api` is `"type": "module"` and compiles with `tsc` to ESM; CommonJS `require()` fails to resolve `@widgetforge/*` under their ESM exports, so keep API ESM unless packages add a CJS-compatible export strategy. Explicit DI tokens avoid reliance on ESM decorator metadata emit. |
| API has no `dev` watcher script | Follow-up | F5 exposes `build` + `start`; root `pnpm dev` starts only the web Next.js dev server (F6). A watcher choice for the API (e.g. a pin-approved TS runner) can be added later without changing the compiled runtime. |
| Prisma model-less schema behavior | **Resolved at F4** | Prisma 7.10.1 `validate` and `generate` succeed with zero models; generated client is model-less and compiles. No placeholder table added; Phase 0 baseline migration remains the first domain schema/migration. |
| Parallel `prisma generate` into the same output (`database:build` racing `database:typecheck`/`database:test` under Turbo) | Resolved at F6 | Confirmed `EEXIST` collisions on concurrent generation. `packages/database/scripts/with-generated-client.mjs` serializes generate + task with an OS-temp lock (keyed by package path, dead-PID/stale recovery). Verified two concurrent `db:generate` runs both exit 0 and forced Turbo typecheck/test pass. Do not bypass the wrapper for concurrent task scripts. |
| Turbo strict env mode strips `DATABASE_URL` from integration tasks unless declared | Resolved at F4 | `turbo.json` declares `DATABASE_URL`/`TEST_DATABASE_URL`/`REDIS_URL`/`TEST_REDIS_URL` for `test:integration` and `DATABASE_URL` for `db:migrate:deploy`; verified root `pnpm test:integration` passes with env supplied. |
| Win32 + WSL split `node_modules`/generated client | Developer environment | Project commands run in WSL; Windows-native pnpm cannot be relied on for Turbo or WSL-created symlinks. Generated Prisma client lives under `packages/database/src/generated/` and is gitignored. |
| Windows development host (`D:\` paths, Docker Desktop/WSL 2) | Developer environment | Use **WSL Ubuntu 26.04.1** (`/home/dell/.local/bin/node` 26.15.1, pnpm 12.31.0; repo at `/mnt/d/...`) for all project commands because native Windows `turbo.exe` is blocked by Smart App Control. Node-based scripts, no Windows-only script syntax; keep Docker Desktop (WSL 2 engine) running for F3+. |
| No production infrastructure or secrets in foundation | Deliberate exclusion | Production Docker/proxy/TLS/CDN/deployment is a later hardened phase with explicit human approval |
| Asset upload limits/scanning provider (O-1), CDN/WAF provider (O-2), production domain names/DNS/TLS (O-3) | Owner decisions still open | Not needed for foundation; do not add env vars/config/defaults for them until recorded; required before Phase 2/3/4 gates |
| Iframe runtime enabled accidentally | Security gate | No iframe runtime code/flags in foundation; C-11 separate human security approval remains mandatory before Phase 4 activation |
| Live-pointer Redis cache added prematurely | Violates owner decision A-4 | Pointer reads use PostgreSQL; only add Redis pointer cache after load testing demonstrates need and approval |

---

## 12. Handoff to Phase 0

When the foundation exit criteria pass, continue with the acceptance review §10 order:
Phase 0 contract artifacts (pointer/manifest/preview JSON schemas, identifiers,
JCS/hashing vectors, DTOs/error taxonomy, idempotency fingerprint vectors, registry
fixture) → baseline Prisma migration with raw-SQL composite FKs/checks/triggers/indexes
→ persistence primitives (idempotency/outbox/audit/locking) → protocol/CSP/topology
configuration/validators → Phase 0 exit. The foundation deliberately stops before
publishing domain logic; no production deployment or condition closure is implied.
