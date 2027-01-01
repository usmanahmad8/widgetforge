# WidgetForge Architecture Documentation

Store system designs, architecture overviews, integration designs, and operational constraints
here. Keep decisions in `decisions/` and use `templates/system-design-template.md` for new
designs. Update docs when an accepted architecture changes.

## System designs

| Design | Status | Date | Summary |
|---|---|---|---|
| [Widget Publishing Architecture](./widget-publishing-design.md) | **Accepted — owner-approved with conditions C-01–C-12** (2026-12-31) | 2026-12-31 | Draft → immutable versions → live pointer → cached public manifest → Shadow DOM / sandboxed iframe runtime, with atomic publish, pointer rollback, preview parity, audit, and phased delivery |
| [System design template](./templates/system-design-template.md) | Template | — | Standard 20-section structure for new designs |

## Acceptance reviews and approvals

| Record | Verdict | Date | Notes |
|---|---|---|---|
| [Widget Publishing Architecture — Final Acceptance Review and Owner Approval](./reviews/widget-publishing-acceptance-review.md) | **Approved with conditions C-01–C-12 — Project Owner** | 2026-12-31 | Contains the human architecture approval record (adopted decisions A-1–A-7), issue log across the 12 critical areas, acceptance matrix, conditions register, decisions still required (asset limits/scanning, CDN/WAF provider, production domains), Phase 0 requirements, and exact implementation order. ADR-0004 iframe runtime remains disabled until all activation gates and a **separate human security approval** are completed. |

### Owner-approved decisions recorded 2026-12-31

- Rollback permission: workspace admins only.
- Allowed domains: soft enforcement for v1; signed embed tokens deferred (post-v1).
- Retention: 30-day soft-delete grace period and 12-month audit retention.
- Live pointer caching: PostgreSQL initially; Redis only after load testing demonstrates need.
- Usage analytics: post-v1.
- Pinned embed versions: post-v1.
- Iframe runtime: disabled until all security activation gates and separate human security approval.

Not yet decided (do not invent; required before the stated gates): asset upload limits,
scanning provider and quarantine/takedown ownership; CDN/WAF provider and capability
verification; concrete production domain names, DNS, and TLS. See the acceptance review
for the gate and owner of each.

## Implementation plans

| Plan | Status | Date | Summary |
|---|---|---|---|
| [Repository Foundation Implementation Plan](./plans/repository-foundation-plan.md) | **F0–F9 COMPLETE — foundation closed** | 2027-01-01 | Root pnpm + Turborepo workspace, lockfile, `packages/validation` (39 tests), local `infrastructure/docker/compose.yaml` (pinned PostgreSQL 18.6-alpine + Redis 8.10-alpine, running healthy), `packages/database` (Prisma 7.10.1, model-less schema confirmed, lazy client factory + `SELECT 1` probe; 9 unit tests + 1 live PostgreSQL integration test), `apps/api` (NestJS 12.8.0 ESM shell with `/healthz` + real-dependency `/readyz`, CORS/Helmet/timeouts/validation/log-level-aware redacting logger/graceful shutdown; 21 unit tests + 9 Supertest integration tests), and `apps/web` (Next.js 16.5.3 App Router, React 19.3.1, Tailwind CSS 4.3.5, shadcn/ui radix-nova Button, minimal real shell page with API health link, env boundary, baseline security headers/CSP, client-bundle leak check; 11 unit tests). F1–F7 checks pass in WSL Ubuntu 26.04.1 with exact Linux Node 26.15.1 / pnpm 12.31.0 / Turbo 2.11.19; web production build succeeds with placeholder public env, and F7 local verification passed on 2027-01-01 with a gitignored `.env` copied from `.env.example` and healthy Compose services (80 unit + 10 integration tests, forced-fresh build, live API/web smoke). F8 added `.github/workflows/ci.yml` and `docs/deployment/ci.md` (all §7 stages, pinned action SHAs, pinned services, audit/gitleaks, `ci-gate`; validated with actionlint 1.7.12, audit, gitleaks, and clean-copy command simulation), then after explicit owner approval: initial commit `17a8426`, public GitHub remote `https://github.com/usmanahmad8/widgetforge.git`, push to `main`, green GitHub Actions run `53055442487` (all seven jobs including `ci-gate`), and `main` branch protection/security settings applied (PR required, strict `ci-gate`, 0 required approvals as an owner-approved solo-maintainer adjustment, stale-approval dismissal, conversation resolution, admins enforced, no force-push/deletion, Actions SHA pinning required, default workflow read, native secret scanning/push protection enabled). F9 exit review passed on a fresh GitHub clone at `f610d26` (frozen install, format, lint, typecheck, 80 unit tests, db:validate, placeholder-env build, 10 live integration tests, audit, gitleaks, clean worktree); all ten §10 criteria checked and Phase 0.1 handoff recorded in [Foundation Exit Review and Phase 0 Handoff](./reviews/foundation-exit-review.md). Native Windows `turbo.exe` remains blocked by Smart App Control and is not used. |
| [Phase 0.1 — Wait-Free Contract Artifacts](./contracts/phase-0.1-contracts.md) | **COMPLETE (2027-01-01)** | 2027-01-01 | `@widgetforge/shared-types` (121 tests) + `@widgetforge/widget-core` (12 tests): pointer/manifest/preview JSON Schemas + Zod validators, identifiers/manifest URLs, RFC 8785 JCS/SHA-256 golden vectors + field-change matrix, publish/rollback DTOs/headers, error catalog/envelope, idempotency fingerprint vectors/spec, preview capability contract, and `faq` registry fixture v1 (schema/defaults/limits/messages/migration template/build manifest + real fixture SRI/sample config + manifest). No database migration or domain route yet. |
| [Phase 0.2 — Database Baseline](./contracts/phase-0.2-database-baseline.md) | **COMPLETE (2027-01-02)** | 2027-01-02 | `packages/database`: 11 Prisma models + reviewed baseline migration (`20270101000000_baseline`) with raw-SQL checks, composite/direct tenant FKs, partial listing/claim indexes, version immutability and audit append-only triggers. Fresh PostgreSQL 18.6 test DB: migrate deploy, zero drift, 10 baseline constraint/trigger/plan/lock integration tests + probe (11 total). CI integration job applies migrations + drift check before tests. No API/worker/domain route added. |
| [Phase 0.3 — Persistence Primitives](./contracts/phase-0.3-persistence-primitives.md) | **COMPLETE (2027-01-02); Phase 0.4 protocol/configuration contracts next** | 2027-01-02 | `packages/database` (no new migration): idempotency reservation/replay/expiry/cleanup (`executeIdempotently`, 409 conflict, concurrent duplicates, cleanup races); outbox writer + claim/lease (`FOR UPDATE SKIP LOCKED`) + jittered backoff + DLQ at 10 attempts + manual retry + 30-day cleanup; BullMQ producer bridge `@widgetforge/database/outbox-queue` (`jobId = outbox.id`, verified on real Redis); audit writer for 13 actions; widget/draft row-lock helpers and asset pin/GC lock helpers with publish-vs-GC and purge/restore race tests. 14 new unit + 33 new integration tests (database integration total 44; workspace unit 227, workspace integration 53). No API/worker/purge-consumer route added. |

### Foundation kickoff decisions approved 2026-12-31 (F0)

| Item | Decision |
|---|---|
| Repository host | GitHub |
| CI provider | GitHub Actions |
| Node.js | 26.15.1 LTS — exact version pin |
| Package manager | pnpm 12.31.0 — exact version pin |
| Formatting | Prettier |
| Linting | ESLint with TypeScript support |
| Type checking | TypeScript strict mode |
| Repository architecture | pnpm workspaces + Turborepo |

F0 execution status — **COMPLETE (2026-12-31):** decisions recorded; prerequisites
verified (Node.js 26.15.1, npm 11.14.0, pnpm 12.31.0, Git 2.53.0.windows.2, WSL 2, and
Docker Desktop running with an accessible engine — Docker 29.10.2, Compose v5.8.1);
local Git repository initialized on `main` after explicit owner confirmation. At F0
completion no remote and no commits existed; the initial commit, public GitHub remote,
and push were completed later in F8 (2027-01-01) after separate explicit owner approval.

F1 execution status — **COMPLETE (2026-12-31, verified in WSL Ubuntu):** root workspace
files and `pnpm-lock.yaml` created and root devDependencies installed. WSL 2 Ubuntu
26.04.1 LTS (user `dell`) has Linux Node.js **26.15.1** and pnpm **12.31.0** installed
under `/home/dell/.local/bin`; inside WSL, `pnpm install --frozen-lockfile` (added
`@turbo/linux-64@2.11.19`), `pnpm exec turbo --version` → 2.11.19, `pnpm format:check`,
`pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration` (0
packages, exit 0), and TypeScript base-config validation all pass. Native Windows
`turbo.exe` remains blocked by Smart App Control (`spawn UNKNOWN`; event IDs 3033/3077)
and Windows security was not modified; WSL is the working environment on this host. No
`apps/`, other `packages/`, application code, Compose file, workflow, or GitHub remote
exists yet.

F2 execution status — **COMPLETE (2026-12-31, verified in WSL Ubuntu):**
`packages/validation` (`@widgetforge/validation`, Zod 4.6.7 pinned, ESM strict
TypeScript) provides typed fail-fast env loaders `parseApiEnv`, `parseWebServerEnv`,
`parseWebPublicEnv`, `parseTestEnv`, and `parseComposeEnv`, plus `EnvValidationError`
whose issues contain only variable names and safe messages (never submitted values).
Package build/typecheck/lint pass; Vitest **3 files / 39 tests pass**; root
`pnpm install --frozen-lockfile`, `format:check`, `lint`, `build`, `typecheck`, and
`test` pass through Turborepo; built-package import smoke test passes.

F3 execution status — **COMPLETE (2026-12-31, local services verified and running):**
`infrastructure/docker/compose.yaml` + `infrastructure/docker/README.md` define only
local PostgreSQL (`postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b`)
and Redis (`redis:8.10-alpine@sha256:2a58d42216369bf49c5054fd0c6dd01586c1805f84af3ec93a3bcb88f8d119cd`),
loopback-only ports, named volumes, healthchecks, env-driven credentials, and a
destructive-command warning. `docker compose --env-file .env.example -f
infrastructure/docker/compose.yaml config` exits 0; `up -d --wait` started both
containers **healthy**; `compose ps` shows `widgetforge-postgres-1` on
`127.0.0.1:5432` and `widgetforge-redis-1` on `127.0.0.1:6379`; `redis-cli ping` → `PONG`;
`pg_isready` → accepting connections; both ports reachable from WSL at `127.0.0.1`;
volumes `widgetforge_postgres_data` and `widgetforge_redis_data` created. Services are
left running locally for later steps. No MinIO/Ollama/worker/production configuration
added.

F4 execution status — **COMPLETE (2026-12-31, verified in WSL against live local
PostgreSQL):** `packages/database` (`@widgetforge/database`, ESM strict TypeScript)
pins **Prisma 7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`) and dotenv
18.0.10. `prisma/schema.prisma` is **model-less** (PostgreSQL datasource + `prisma-client`
generator output under gitignored `src/generated/prisma`); `prisma7.config.ts` loads the
root `.env` when present without printing it. **Model-less check passed:** `prisma
validate` and `prisma generate` succeed with zero models, so no placeholder tables were
added; the Phase 0 baseline migration remains the first real models/migration. Exports
`createDatabaseClient({ connectionString })` (lazy `PrismaPg` adapter),
`closeDatabaseClient`, `DatabaseConfigurationError` (safe messages, no value echo), and
`checkDatabaseConnection` (`SELECT 1`). pnpm 12 `allowBuilds` permits `@prisma/engines`
and `prisma`; `turbo.json` passes `DATABASE_URL` into integration/migrate tasks.
Verified: `db:validate`, build, typecheck, lint, **9 unit tests**, **1 live PostgreSQL
integration test**, root Turbo `build`/`typecheck`/`test`/`test:integration`/
`db:validate`/`db:generate`/`format:check`/`lint` all pass; built `dist/index.js` live
probe returned `widgetforge_dev`. No domain tables, migrations, or destructive DB
commands.

F5 execution status — **COMPLETE (2026-12-31, verified in WSL against live PostgreSQL
and Redis):** `apps/api` (`@widgetforge/api`, **NestJS 12.8.0**, ESM `"type": "module"`,
strict TypeScript, compiled with `tsc` to `dist/`) pins `@nestjs/common`, `@nestjs/core`,
`@nestjs/platform-express` 12.8.0, `reflect-metadata` 0.2.2, `rxjs` 7.8.2, `helmet`
9.0.0, `class-validator` 0.15.1, `class-transformer` 0.5.1, and `ioredis` 6.2.0;
devDependencies add `supertest` 7.3.2, `@types/supertest` 7.2.1, `@types/express` 5.0.6.
API is ESM so compiled output can resolve the ESM-only `@widgetforge/*` workspace
packages (a CommonJS build failed at runtime). `src/main.ts` parses env once via
`parseApiEnv`, fails fast (exit 1) with a redacted JSON error, and enables shutdown hooks.
`AppModule.register(env)` provides typed `API_ENV`, `PrismaModule`, `RedisModule`, and
`HealthModule` through explicit injection tokens. `createApiApp` applies Helmet and
disabled `x-powered-by`, explicit CORS allowlist (credentials with configured origins
only), global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`), `/v1`
business prefix excluding health routes, `512kb` body limits, and server timeouts
(request 10s, headers 8s, keep-alive 5s). `GET /healthz` returns `200
{status:"ok",service:"widgetforge-api"}` with no dependency calls. `GET /readyz` runs
PostgreSQL `SELECT 1` + Redis `PING` with a 1.5s readiness timeout, `Cache-Control:
no-store`, and a consistent safe shape: `{status:"ready",checks:{postgres:"ok",
redis:"ok"}}` (200) or `{status:"unavailable",checks:{postgres:"error|ok",
redis:"error|ok"}}` (503), never error text, credentials, hostnames, or stack traces.
Prisma and ioredis clients are lazy, BullMQ-compatible Redis options (`lazyConnect`,
offline queue disabled, bounded connect timeout/retry backoff, `error` listener), and
closed on shutdown (Redis waits for socket end after `QUIT`, bounded with disconnect
fallback). `JsonLogger` honors the validated `LOG_LEVEL` threshold (`silent` disables
output), emits JSON-lines, omits stack traces in production, drops
unstructured object payloads, truncates long text, and redacts URL userinfo, auth
schemes, and secret assignments. No `dev` watcher script yet; build + `start`. Verified:
package `build`/`typecheck`/`lint`, **21 unit tests**, **9 Supertest integration tests**
(live `/healthz` + `/readyz` 200, security/CORS/preflight, `/v1` exclusion, 413 oversized
body, timeouts, shutdown spies on real clients, and 503 safe summary with unreachable
dependencies while liveness stays 200), plus built `node dist/main.js` smoke (health and
ready 200; missing env exit 1 with structured redacted JSON). No domain routes, auth,
migrations, or destructive DB commands.

F6 execution status — **COMPLETE (2026-12-31, verified in WSL):** `apps/web`
(`@widgetforge/web`, `"type": "module"`, strict TypeScript with Bundler resolution)
pins **Next.js 16.5.3** (App Router, Turbopack, typed routes, React strict mode),
**React/React-DOM 19.3.1**, **Tailwind CSS/@tailwindcss/postcss 4.3.5**, PostCSS
8.5.35, and shadcn/ui initialized via `components.json` (radix-nova style, RSC, CSS
variables, neutral base, lucide icon config) with only the **Button** primitive used;
supporting pins are `radix-ui` 1.10.1, class-variance-authority 0.7.1, cn 0.5.2,
tw-animate-css 1.5.0, and shadcn 4.24.1. The unused `lucide-react` dependency added by
the CLI was removed. `src/app/layout.tsx` and `src/app/page.tsx` form a minimal honest
shell (no fake dashboard/metrics/success states) with a client `HealthLink` Button
linking to `${NEXT_PUBLIC_API_BASE_URL}/healthz`; the system font stack avoids build-time
font downloads. `src/lib/env.ts` wraps `parseWebServerEnv`/`parseWebPublicEnv` and keeps
strict production rules by default, while `next.config.ts` and the page explicitly pass
`{ production: false }` so foundation builds/CI work with `.env.example` placeholders
(production domains remain open O-3; real deployments must supply HTTPS URLs).
`next.config.ts` loads the gitignored root `.env` when present without overriding
existing env, sets `typedRoutes`, disables `x-powered-by`, disables Next agent-file
generation (`agentRules: false`, `experimental.agentUpgrade: false`), and applies
baseline headers to all routes: CSP (`default-src 'self'`; `connect-src` only self plus
the public API origin; `'unsafe-inline'` baseline, dev-only `'unsafe-eval'` and
`ws: wss:`), COOP/CORP, Permissions-Policy, Referrer-Policy, nosniff, X-Frame-Options
DENY, and production-only HSTS (no preload). Next's CommonJS config loader could not
resolve ESM-only `@widgetforge/validation`, so that package now also exposes a
`require` export condition to its ESM build via Node 26's built-in `require(esm)` (it
remains ESM). Boundary enforcement: `test/unit/client-boundary.test.ts` fails if any
`'use client'` file imports `env.ts`/`server-only`; `scripts/check-client-bundle.mjs`
runs after `next build` and scans `.next/static` for server-only env references and the
`server-only` guard. `turbo.json` `build` declares `NEXT_PUBLIC_API_BASE_URL` and
`API_BASE_URL`; `.gitignore` ignores generated `next-env.d.ts`. Verified: web unit
tests **3 files / 11 tests**, lint, typecheck (`next typegen && tsc --noEmit`),
production build with placeholder public env (static `/` and `/_not-found`; 11 static
files scanned clean; server-only canaries absent from `.next/static`), `next start` 200
page with title, API health link, Tailwind CSS asset 200, and production CSP/HSTS
headers (no `x-powered-by`), and `next dev` 200 with development CSP, no HSTS, and no
regenerated `AGENTS.md`. A Turbo concurrency issue found during the final run
(`database:build` racing `database:typecheck`/`database:test` through parallel
`prisma generate`, producing intermittent `EEXIST`) was fixed with
`packages/database/scripts/with-generated-client.mjs`, which serializes generate + the
package task via an OS-temp lock keyed by package path; two concurrent `db:generate`
runs both exit 0 and forced `turbo run typecheck --force` / `turbo run test --force`
pass. Root verification: `install --frozen-lockfile`, `format:check`, `lint`, `build`
(4 tasks), `typecheck` (6 tasks), `test` (**80 unit tests**: validation 39, database 9,
API 21, web 11), `db:validate`, and `test:integration` (**10 tests**: database 1 + API
9) all pass. No database access at build time, no production domains, and no domain
features.

F7 execution status — **COMPLETE (2027-01-01, verified locally in WSL on the `.env`
state):** Docker Desktop engine 29.10.2 was running with both pinned services healthy
(`widgetforge-postgres-1` and `widgetforge-redis-1`, `Up ... (healthy)` on
`127.0.0.1:5432` and `127.0.0.1:6379`, both ports reachable from WSL). A local
gitignored root `.env` was created as a copy of `.env.example` (placeholders only;
contents never printed or tracked; `git check-ignore .env` confirmed, `git ls-files
.env` empty). No source, dependency, or version changes were needed for F7. In WSL
Ubuntu 26.04.1 with Linux Node 26.15.1 / pnpm 12.31.0 / Turbo 2.11.19, without exporting
extra env: `pnpm install --frozen-lockfile` passed (lockfile up to date);
`pnpm format:check` and `pnpm lint` passed; forced `turbo run typecheck --force` (6
tasks, web types generated), forced `turbo run test --force` (6 tasks, **80 unit
tests**: validation 39, database 9, API 21, web 11), and forced `turbo run build
--force` (4 tasks; web loaded root `.env` itself; client-bundle scan passed 11 static
files) all passed; `pnpm db:validate` passed. `pnpm test:integration` with env sourced
from local `.env` in a subshell (no values printed) passed **4 tasks / 10 tests**
(database 1 + API 9). Live local smoke: API started with `.env` env served `/healthz`
200 and `/readyz` 200; web `next start` with no exported web env loaded root `.env` and
served `/` 200 with title `WidgetForge`, health link
`http://localhost:3001/healthz`, and that linked URL returned 200; both processes were
stopped. No destructive DB/volume commands. At F7 completion there were no commits yet
(all files untracked; initial commit deferred until owner approval), so the
tracked-files/clean-checkout criterion was completed in F8 on 2027-01-01.

F8 execution status — **COMPLETE (2027-01-01; workflow locally validated, then activated
on GitHub after explicit owner approval):** `.github/workflows/ci.yml` and
`docs/deployment/ci.md` implement the full §7 pipeline: jobs `install`, `static`, `unit`, `build`, `integration`,
`security`, and `ci-gate`; triggers `pull_request` and `push` to `main` only; top-level
`permissions: contents: read` and `ci-gate` `permissions: {}`; no `pull_request_target`,
secrets, deploy, publish, release, or remote Turbo cache. Third-party actions are pinned
to full SHAs (`actions/checkout` v7.0.1 `3d3c42...`, `actions/setup-node` v7.2.0
`8fccf...`, `pnpm/action-setup` v6.1.1 `73e469...`, `actions/cache` v6.1.0
`55cc834...`); Node 26.15.1 and pnpm 12.31.0 are exact; gitleaks 8.30.1 is downloaded
with SHA-256 verification (`551f6f...`); Postgres 18.6-alpine and Redis 8.10-alpine
services are pinned by digest with placeholder CI credentials and test DB
`widgetforge_test`/Redis DB 1. pnpm store is cached by lockfile; Turbo `.turbo/cache` is
cached per job with lockfile/SHA keys. Every job runs frozen install; the build job
receives only `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` and
`API_BASE_URL=http://localhost:3001`; integration runs `pnpm test:integration` (no
migrations until Phase 0); security runs frozen-lockfile + `git diff` check, `pnpm audit
--prod --audit-level=high`, and `gitleaks git --no-banner --redact --exit-code 1 .` with
full-history checkout. `ci-gate` (`if: always()`) requires every job result to be
`success` and is the intended single required branch-protection check. Local validation:
actionlint 1.7.12 exit 0; audit no known vulnerabilities; gitleaks 8.30.1 full-history
scan of a temporary committed copy (without local `.env`) found no leaks; clean-copy
simulation without `.env`/node_modules/caches passed install, format, lint, typecheck (6
tasks), db:validate, 80 unit tests, and build (4 tasks, 11-file client-bundle check).
GitHub activation (after explicit owner approval on 2027-01-01): initial commit
`17a842660d051e3a037ef0772856dc78c804e8e5` (`chore: initialize WidgetForge foundation
and CI workflow`, author `USMAN AHMAD
<117652461+usmanahmad8@users.noreply.github.com>`, 115 tracked files, no `.env`/build
artifacts) pushed to public `https://github.com/usmanahmad8/widgetforge.git` with `main`
tracking `origin/main`; working tree clean and local `.env` remains untracked. GitHub
Actions run `53055442487` (push, commit `17a8426`, created `2026-12-31T23:27:57Z`,
completed `2026-12-31T23:29:29Z`,
`https://github.com/usmanahmad8/widgetforge/actions/runs/53055442487`) completed
**success**: `install`, `static`, `unit`, `build`, `integration`, `security`, and
`ci-gate` all passed with zero failed steps. Verified via GitHub API using the owner's
existing credential helper (token never printed): `main` branch protection requires a
pull request and strict required check `ci-gate`, with **0 required approving reviews**
(owner-approved solo-maintainer adjustment from the plan's "plus review" wording; the
keeper still requires conversation resolution and admins are enforced with no bypass;
stale-approval dismissal remains set for whenever reviews are used; force pushes and
deletions blocked; code-owner review, last-push approval, and linear history not
required); Actions `sha_pinning_required` enabled; default workflow permissions already
`read` with PR approval disabled; native secret scanning and push protection already
enabled. Dependabot security updates, non-provider secret patterns, and validity checks
remain disabled (not changed). Activation verification used the `main` push run; the
follow-up docs pull request exercises the `pull_request` trigger. Settings and runbook
are in `docs/deployment/ci.md`. **F8 is complete.**

F9 execution status — **COMPLETE (2027-01-01); foundation exit review PASS; Phase 0.1
handoff ready:** after explicit owner approval for GitHub activation and the subsequent
owner-approved solo-maintainer branch-protection adjustment (0 required approving
reviews, retaining PR + strict `ci-gate` + conversation resolution + admin enforcement +
blocked force-push/deletion), F8 docs PR #1 passed `pull_request` runs `53056033785`
and `53057368783`, merged as squash commit `f610d26`; post-merge `main` CI run
`53058069464` passed all seven jobs. F9 cloned the public repository fresh at `f610d26`
(115 tracked files, no `.env`, no tracked secret env files) and verified in WSL Ubuntu
26.04.1 with Node 26.15.1 / pnpm 12.31.0 / Turbo 2.11.19: gitleaks 8.30.1 directory scan
no leaks; `pnpm install --frozen-lockfile`; `format:check`; `lint`; `typecheck` (6
tasks); `test` (6 tasks, **80 unit tests**: validation 39, database 9, API 21, web 11);
`db:validate`; `build` (4 tasks, placeholder public env only, 11-file client-bundle
check); `test:integration` (4 tasks, **10 tests** against real local PostgreSQL +
Redis); `pnpm audit --prod --audit-level=high` no known vulnerabilities; clean worktree
after checks; LICENSE present and root + 4 package manifests declare AGPL-3.0-only.
[Foundation Exit Review and Phase 0 Handoff](./reviews/foundation-exit-review.md) records
all ten checked exit criteria, verified F0 kickoff decisions, remaining pinned
versions/providers/actions/images, the model-less Prisma path and Phase 0 baseline
migration requirements, known non-blocking caveats, and the Phase 0 handoff in
acceptance-review §10 order. O-1/O-2/O-3 and H-08 remain open; ADR-0004 iframe runtime
remains disabled; no production deployment or domain migration exists.

Phase 0.1 execution status — **COMPLETE (2027-01-01):** implemented and
verified the wait-free contract artifacts in two new packages:
`@widgetforge/shared-types` (**5 test files / 121 tests**) — JSON Schema Draft 2020-12 +
Zod validators for live pointer v1, stored manifest v1, preview manifest envelope and
descriptor, and error envelope; identifier/regex helpers (`publicId` `wf_[A-Z2-7]{26}`,
`deliveryId` `wd_[A-Z2-7]{26}`, `previewSecret` 43-char base64url, `manifestHash` path
64-hex and `sha256:` digest, `If-Match` revision, 16–128 char `Idempotency-Key`);
immutable manifest URL build/parse helpers; RFC 8785 JCS canonicalization + SHA-256
`manifestHash`/`contentDigest` with frozen golden vectors and field-change matrix
(including allowedDomains-only-in-pointer and version/publishedAt exclusions); publish
and rollback request/response DTOs with optional nullable `expectedLiveVersion`;
error catalog (`API_ERROR_CODES` + `LOADER_ERROR_CODES`), HTTP mappings, one consistent
error envelope and validation-issue details; preview session request/response and
preview capability URL/hash contract; and idempotency fingerprint vectors
(method + resolved path + canonical query + JCS body + preconditions) plus TTL/scope/
classification and the full behavior contract including concurrent duplicates. Also
`@widgetforge/widget-core` (**1 test file / 12 tests**) — trusted `faq` fixture type
v1: strict config schema, defaults, content limits, documented validation messages,
migration fixture template, registry build-manifest format (`faq@1.0.0` → bundle URL +
SRI), placeholder bundle whose real SHA-384 SRI is verified in fixtures, and valid sample
config + manifest (production and derived preview). Build/typecheck/lint/tests pass for
both packages; **133 new unit/contract tests** (total workspace unit tests 213). No
database migration, domain route, renderer, or production config added. Details:
[Phase 0.1 Contract Artifacts](./contracts/phase-0.1-contracts.md). Phase 0.2
subsequently completed the database baseline.

Phase 0.2 execution status — **COMPLETE (2027-01-02):** replaced the
model-less foundation schema in `packages/database/prisma/schema.prisma` with the Phase
0.2 baseline models (`User`, `Workspace`, `Membership`, `Widget`, `WidgetDraft`,
`WidgetVersion`, `Asset`, `WidgetVersionAsset`, `AuditLog`, `OutboxEvent`,
`IdempotencyKey`) mapped to snake_case tables. Added
`prisma/migrations/20270101000000_baseline/migration.sql` + `migration_lock.toml`
(provider `postgresql`): Prisma-generated DDL plus reviewed raw SQL for membership role,
widget/draft/version/asset/audit/outbox/idempotency checks, 262144-byte draft config and
327680-byte manifest caps, workspace-scoped composite FKs, direct widget FK, partial
active-listing and outbox-claim indexes, `prevent_widget_version_update` BEFORE UPDATE
trigger, and `prevent_audit_log_mutation` append-only trigger (UPDATE/DELETE denied).
`db:drift:check` added; `test:integration` now runs `prisma migrate deploy` before tests;
CI integration job runs `db:migrate:deploy` + `db:drift:check` on the fresh `widgetforge_test`
service database before `pnpm test:integration`. Added dev-only `pg`/`@types/pg` 8.23.1
for direct-SQL tests. Verified on a newly created local PostgreSQL 18.6 database
`widgetforge_phase0_test` (no destructive reset/drop): migration applied from fresh,
`prisma migrate status` up to date, `db:drift:check` exit 0 (`No difference detected`),
`prisma validate`/generate pass, **2 integration files / 11 tests pass** (10 baseline
tests: migration/table/trigger/index presence, valid graph, live-pointer composite FK +
check + version delete restriction/cascade, version UPDATE trigger denial, version
checks/uniqueness, cross-workspace pin rejection + asset restrict/cascade, widget/
membership/draft/asset invariants, audit append-only + outbox/idempotency invariants,
partial-index query plans, widget row-lock serialization; plus 1 connectivity probe).
Db-level `FOR UPDATE NOWAIT` contention/release verified; full purge/restore worker race
test plan recorded for Phase 0.3. No API routes, workers, or production actions added.
Details: [Phase 0.2 Database Baseline](./contracts/phase-0.2-database-baseline.md).

Phase 0.3 execution status — **COMPLETE (2027-01-02); Phase 0.4 next:** added persistence
primitives in `packages/database/src/` (`sql.ts`, `idempotency.ts`, `outbox.ts`,
`outbox-queue.ts`, `audit.ts`, `locks.ts`) exported from the package root, with the
BullMQ producer bridge on the separate `@widgetforge/database/outbox-queue` subpath.
Idempotency: fast-path classify via shared-types, `reserveIdempotencyKey` (delete expired
`expires_at <= now`, insert reservation with `ON CONFLICT DO NOTHING`, `created_at = now`),
`completeIdempotencyKey` (status/body/`completed_at`, `expires_at = +24 h`),
`executeIdempotently` (single transaction, concurrent duplicates block on the unique key
then roll back and replay or raise `IdempotencyConflictError` 409), and
`cleanupExpiredIdempotencyKeys` (bounded `SKIP LOCKED` batches). Outbox:
`enqueueOutboxEvent`, §9.5 envelope, `computeOutboxBackoffDelayMs` (raw = min(15 min,
5 s × 2^(n−1)), equal jitter), `claimDueOutboxEvents` (partial claim index +
`FOR UPDATE SKIP LOCKED`, 30 s lease via `next_attempt_at`), `markOutboxEventProcessed`,
`recordOutboxFailure` (attempts++, sanitized `last_error` ≤ 2000, DLQ on 10th failure),
`retryDeadLetteredOutboxEvent` (manual retry resets state), `cleanupOutboxEvents`
(processed/dead-lettered older than 30 days, unprocessed never deleted); queue bridge
`outboxQueueJobOptions` (`jobId = eventId` UUID, attempts 1, remove terminal jobs),
`enqueueOutboxEvent(queue,row)`, `sweepOutboxToQueue`. Audit: `AUDIT_ACTIONS` (13) and
`writeAuditLog` validating action/actor/metadata/requestId (`^req_...`) before SQL.
Locks: `lockWidgetForUpdate`, `lockDraftForUpdate`, `lockWidgetAndDraftForUpdate`
(widget → draft order, optional `NOWAIT`), `lockAssetsForShare` (`FOR KEY SHARE`),
`insertVersionAssetPins`, `lockAssetForUpdate`, `deleteUnreferencedAsset` (FOR UPDATE,
re-check pins, delete only unpinned). No new migration was required; baseline schema and
migration are unchanged. Added runtime deps `@widgetforge/shared-types` (workspace),
`bullmq` 6.9.13, `ioredis` 6.2.0; `msgpackr-extract: false` in `pnpm-workspace.yaml`
(optional native accelerator skipped; JS fallback used). Verified locally against
PostgreSQL 18.6 (`widgetforge_phase0_test`) and Redis 8.10 DB 1: database integration
suite **7 files / 44 tests** (baseline 10, probe 1, idempotency 10, outbox 9, outbox-queue
2 on real Redis/BullMQ, audit 2, locks 10 incl. publish-vs-GC and three purge/restore
races); database unit suite **2 files / 23 tests**; workspace **227 unit tests** and
**53 integration tests** (5 tasks; API 9); full `format:check`/`lint`/`typecheck`
(9 tasks)/`build` (6 tasks)/`db:validate`/`db:drift:check`/frozen install/audit/
actionlint/gitleaks pass. No API routes, workers, purge consumer, or production actions
added; `packages/database` dist self-import of main and outbox-queue subpath verified.
Details: [Phase 0.3 Persistence Primitives](./contracts/phase-0.3-persistence-primitives.md).

## Architecture decision records

| ADR | Status | Decision |
|---|---|---|
| [ADR-0001](./decisions/0001-immutable-widget-versions-and-live-pointer.md) | **Accepted — owner-approved 2026-12-31 with conditions C-01–C-12** | Immutable widget versions, one mutable draft, monotonic version numbers, separate live pointer, pointer-based rollback, live-pointer compare-and-set, fingerprinted idempotent atomic mutations; admin-only rollback/lifecycle permissions |
| [ADR-0002](./decisions/0002-two-tier-public-manifest-delivery.md) | **Accepted — owner-approved 2026-12-31 with conditions C-01–C-12** | Short-TTL live pointer (browser 30 s; edge SWR/SIE via `CDN-Cache-Control`) plus immutable manifest keyed by immutable `deliveryId`; PostgreSQL-only live-pointer reads initially (Redis cache only after load test demonstrates need); soft allowed-domains policy in the pointer; SRI-protected script delivery with CORS; read-only credential-free delivery |
| [ADR-0003](./decisions/0003-registry-pinned-runtime-compatibility.md) | **Accepted — owner-approved 2026-12-31 with conditions C-01–C-12** | Trusted compile-time registry; runtime metadata pinned at publish; drafts migrate forward (GET is pure); published schemas, manifest majors, and bundles stay renderable |
| [ADR-0004](./decisions/0004-opaque-origin-sandboxed-iframe.md) | **Accepted — owner-approved 2026-12-31 with conditions C-01–C-12; runtime disabled until activation gates + separate human security approval** | Registry-selected iframe runtime on separate registrable domain(s) with `sandbox="allow-scripts"`, opacity-aware source/nonce messaging with strict caps, preview-restricted framing, verified CSP styling, SRI script loading, and a narrow preview-only ephemeral capability path |

See [`decisions/README.md`](./decisions/README.md) for the ADR format and rules.
