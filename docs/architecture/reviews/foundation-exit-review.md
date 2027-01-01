# WidgetForge Foundation Exit Review and Phase 0 Handoff

- Status: **PASS — foundation F0–F9 complete (2027-01-01)**
- Repository: public `https://github.com/usmanahmad8/widgetforge` (default branch `main`)
- Reviewed baseline commit: `f610d26659f820d69001bc84167ae4e4a8a47d70` (`docs: record F8 activation and branch protection (#1)`)
- This F9 document was merged through a follow-up docs pull request after the baseline was verified.
- Post-exit update (2027-01-01): **Phase 0.1 — wait-free contract artifacts completed** in
  `packages/shared-types` (121 tests) and `packages/widget-core` (12 tests); see
  [`../contracts/phase-0.1-contracts.md`](../contracts/phase-0.1-contracts.md).
- Post-exit update (2027-01-02): **Phase 0.2 — database baseline completed** in
  `packages/database` (baseline migration + 10 baseline integration tests + probe); see
  [`../contracts/phase-0.2-database-baseline.md`](../contracts/phase-0.2-database-baseline.md).
- Post-exit update (2027-01-02): **Phase 0.3 — persistence primitives completed** in
  `packages/database` (idempotency, outbox retry/DLQ/cleanup, BullMQ queue bridge on real
  Redis, audit writer, widget/draft/asset lock helpers + race tests; 14 new unit and 33
  new integration tests); see
  [`../contracts/phase-0.3-persistence-primitives.md`](../contracts/phase-0.3-persistence-primitives.md).
  Phase 0.4 (protocol/configuration contracts) is next. The foundation review/baseline
  below is unchanged.
- Scope: repository/engineering foundation only. **No publishing domain code, domain schema/migration, production deployment, or Phase 0 work is included or implied complete by this review.**

## 1. Result

All ten foundation exit criteria in
[`repository-foundation-plan.md`](../plans/repository-foundation-plan.md) §10 are
observed and recorded here. The approved F0 kickoff decisions were applied and verified.
The foundation is ready to hand off to **Phase 0.1 — wait-free contract artifacts**, in
the exact order of
[`widget-publishing-acceptance-review.md`](./widget-publishing-acceptance-review.md) §10.

No production changes were made. Open owner decisions (O-1, O-2, O-3) and the separate
iframe security approval (H-08) remain open for their later gates.

## 2. Exit criteria evidence

| # | Exit criterion | Result and evidence |
| --- | --- | --- |
| 1 | Git repository/branch exists as confirmed by the owner; foundation files tracked; no secrets or real `.env` files tracked | ✅ Public GitHub repository `usmanahmad8/widgetforge`, branch `main`. Fresh clone at reviewed baseline `f610d26`: **115 tracked files**, **0** tracked `.env`/secret env files (only `.env.example` with placeholders), no `.env` in clone, local `.env` is gitignored/untracked, gitleaks scan of clean clone found no leaks. Owner explicitly approved the initial commit/remote/push. |
| 2 | `pnpm install --frozen-lockfile` succeeds from a clean checkout with pinned Node/pnpm; lockfile committed | ✅ Fresh clone (no `node_modules`) with WSL Node **v26.15.1** and pnpm **12.31.0**: `pnpm install --frozen-lockfile` exit 0, lockfile up to date; generated lockfile is tracked (`pnpm-lock.yaml`). CI `install` job also succeeded on GitHub-hosted fresh checkout. |
| 3 | `pnpm format:check`, `lint`, `typecheck`, `test`, `build` pass locally and in CI on clean checkout | ✅ Fresh clone: `format:check` pass, `lint` pass, `typecheck` **6 tasks successful** (web `next typegen` + `tsc`), `test` **6 tasks / 80 unit tests** (validation 39, database 9, API 21, web 11), `build` **4 tasks successful** (web compiled, client-bundle check 11 files). CI runs `53055442487` (initial push), `53056033785` + `53057368783` (PR #1), and post-merge `main` run `53058069464` (`f610d26`) all report all seven jobs success. |
| 4 | Environment validation fails fast on missing/invalid variables with redacted errors; tests prove no secret values are included and `NEXT_PUBLIC_*` separation holds | ✅ `packages/validation` has 39 passing tests covering API/web/test/Compose schemas; production rejects loopback/placeholder DB/Redis/API/CORS values; `EnvValidationError` reports only names/safe reasons, never values. API missing-env smoke exited 1 with redacted JSON (F5); web env unit tests and static client-boundary test + post-build bundle check prove public/server separation (F6/F7). |
| 5 | Local PostgreSQL and Redis start with pinned Compose services; API `/healthz` 200; `/readyz` verifies real PostgreSQL + Redis and returns 503 safely when a dependency is unavailable; Supertest integration tests pass | ✅ Compose uses pinned `postgres:18.6-alpine@sha256:9ba53c7d…` and `redis:8.10-alpine@sha256:2a58d422…`; both healthy on `127.0.0.1:5432/6379`. API `/healthz` 200 (dependency-free), `/readyz` 200 with real `SELECT 1` + `PING`; 503 safe summary with unreachable dependencies while liveness stays 200; 9 Supertest integration tests pass. Fresh clone integration: database probe 1 + API 9 = **10 tests pass** against local real services; CI integration job uses fresh pinned services and passed. |
| 6 | Next.js production build succeeds with placeholder public env only; minimal page renders; no fake dashboard metrics/data; no server secrets in client output | ✅ Web build uses only `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` and `API_BASE_URL=http://localhost:3001`; no DB/Redis/secret env; compiled with static `/` + `/_not-found`; client-bundle check passes (11 static files). `next start` smoke returned 200 with title `WidgetForge`, real API health link, CSS 200, production CSP/HSTS headers; server-only canary values absent from `.next/static` and HTML; no mock metrics/dashboard. |
| 7 | `packages/database` validates and connects; Phase 0 baseline migration path recorded (not replaced by invented domain tables) | ✅ `prisma validate` passes; model-less schema confirmed with Prisma 7.10.1 (`validate` + `generate` succeed with zero models) and no placeholder tables; live `SELECT 1` integration probe passes; generated client gitignored; generation serialized by `scripts/with-generated-client.mjs`. First real schema is the Phase 0 baseline migration recorded in §6 below. |
| 8 | CI pipeline passes on fresh checkout with all required stages, no deploy steps; branch protection/required checks configured; provider/version decisions recorded | ✅ `.github/workflows/ci.yml` has `install`, `static`, `unit`, `build`, `integration` (fresh pinned services), `security` (frozen lockfile, `pnpm audit --prod --audit-level=high`, gitleaks 8.30.1), and `ci-gate`; no deploy/publish/release/secrets; actions pinned to full SHAs; SHA pinning required at repo level. CI green on GitHub push/PR/post-merge runs. `main` protection verified: PR required, strict required check `ci-gate`, **0 required approvals** (owner-approved solo-maintainer adjustment), stale-approval dismissal, conversation resolution, admins enforced with no bypass, force pushes/deletions blocked. Native secret scanning + push protection enabled; default workflow permissions `read`. Details in [`docs/deployment/ci.md`](../../deployment/ci.md). |
| 9 | No publishing domain code, iframe runtime, analytics, CDN provider, asset/scanning limits, production domains, or production deployment exists yet | ✅ Repository contains only workspace tooling, validation/database packages, API shell (two health endpoints), and web shell page; `.github/workflows` contains CI only (no deploy). No domain routes/models/migrations, iframe/frame code, analytics, CDN/provider config, local MinIO/Ollama/worker, production Compose/Kubernetes, or real production domains exist. `.env.example` contains placeholders only. |
| 10 | Foundation README documents local setup/commands and destructive-command policy; LICENSE (AGPL-3.0-only) and package license metadata present | ✅ Root `README.md` documents WSL setup, prerequisites, Compose start, root commands, package README links, and the destructive-command warning (`down -v`, migrate reset, hard resets/force pushes require explicit approval). `LICENSE` is AGPL-3.0-only; root and all four package manifests (`apps/api`, `apps/web`, `packages/database`, `packages/validation`) declare `"license": "AGPL-3.0-only"`. |

## 3. Approved kickoff decisions (F0) verification

| Decision | Verified implementation |
| --- | --- |
| Repository host: **GitHub** | Public repository `https://github.com/usmanahmad8/widgetforge`; `main` tracks `origin/main`; initial commit `17a8426`, docs merge `f610d26`. |
| CI provider: **GitHub Actions** | `.github/workflows/ci.yml`; green runs `53055442487` (push), `53056033785`/`53057368783` (PR #1), `53058069464` (main after PR #1). |
| Node.js **26.15.1** exact | `.nvmrc`, root `package.json` `engines.node`, workflow `actions/setup-node` `node-version: '26.15.1'`; local WSL/Windows checks report `v26.15.1`. |
| pnpm **12.31.0** exact | Root `packageManager: pnpm@12.31.0`, `engines.pnpm`, workflow `pnpm/action-setup` `version: 12.31.0`; lockfile created by pnpm 12.31.0; `pnpm --version` reports `12.31.0`. |
| Formatting: **Prettier** | Prettier 3.10.3 pinned; `pnpm format:check` passes locally, in fresh clone, and in CI `static`. |
| Linting: **ESLint with TypeScript support** | ESLint 10.17.0 + typescript-eslint 8.79.0 + `@eslint/js` + `eslint-config-prettier` pinned; flat config; `pnpm lint` passes locally/fresh clone/CI. |
| Type checking: **TypeScript strict mode** | TypeScript 6.0.3 pinned; `tsconfig.base.json` strict with `noUncheckedIndexedAccess`, `noImplicitOverride`, `exactOptionalPropertyTypes`, `noFallthroughCasesInSwitch`; apps extend it; `pnpm typecheck` passes locally/fresh clone/CI. |
| Architecture: **pnpm workspaces + Turborepo** | `apps/*` + `packages/*` workspace; Turbo 2.11.19 pinned; pipeline tasks build/typecheck/test/integration/db/dev; 4 workspace packages; fresh clone `build` = 4 tasks, `typecheck` = 6 tasks, `test` = 6 tasks/80 tests. |

## 4. Pinned versions and providers at handoff

All versions are exact pins in package manifests/lockfile; container images are pinned
by tag + digest; workflow actions by full commit SHA.

| Area | Pins |
| --- | --- |
| Runtime/tooling | Node **26.15.1**, pnpm **12.31.0**, Turborepo **2.11.19**, TypeScript **6.0.3**, Prettier **3.10.3**, ESLint **10.17.0**, typescript-eslint **8.79.0**, `@eslint/js` **10.0.1**, `eslint-config-prettier` **10.3.0**, `globals` **17.15.1**, Vitest **5.1.2** |
| Validation | Zod **4.6.7** |
| Database | Prisma CLI/client/adapter-pg **7.10.1**, dotenv **18.0.10** |
| API | `@nestjs/common`/`core`/`platform-express` **12.8.0**, helmet **9.0.0**, class-validator **0.15.1**, class-transformer **0.5.1**, ioredis **6.2.0**, reflect-metadata **0.2.2**, rxjs **7.8.2**, supertest **7.3.2** (dev), `@types/supertest` **7.2.1** (dev), `@types/express` **5.0.6** (dev) |
| Web | Next.js **16.5.3**, React/React-DOM **19.3.1**, Tailwind CSS + `@tailwindcss/postcss` **4.3.5**, PostCSS **8.5.35**, `radix-ui` **1.10.1**, class-variance-authority **0.7.1**, `cn` **0.5.2**, `tw-animate-css` **1.5.0**, `shadcn` **4.24.1**, `@types/react` **19.3.4**, `@types/react-dom` **19.3.0** |
| Local services | `postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b`, `redis:8.10-alpine@sha256:2a58d42216369bf49c5054fd0c6dd01586c1805f84af3ec93a3bcb88f8d119cd` |
| CI actions | `actions/checkout` v7.0.1 (`3d3c42e5aac5ba805825da76410c181273ba90b1`), `actions/setup-node` v7.2.0 (`8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`), `pnpm/action-setup` v6.1.1 (`73e46992e05b19abd31f2f3c20e0e7370d762115`), `actions/cache` v6.1.0 (`55cc8345863c7cc4c66a329aec7e433d2d1c52a9`) |
| CI security | gitleaks **8.30.1** CLI archive SHA-256 `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`; no gitleaks allowlist/baseline |
| Repo settings | `main` protection: PR required, strict `ci-gate`, 0 required approvals (owner-approved solo-maintainer adjustment), stale-approval dismissal, conversation resolution, admins enforced/no bypass, force-push/deletion blocked; Actions SHA pinning required; default workflow permissions read; native secret scanning + push protection enabled |

## 5. Prisma path recorded

- `packages/database` owns `prisma/schema.prisma` (PostgreSQL datasource + `prisma-client`
  generator to gitignored `src/generated/prisma`) and is **model-less** by design.
- Model-less check passed on Prisma 7.10.1: `prisma validate` and `prisma generate` both
  succeed with **zero models**; no placeholder/fake domain table was added.
- Client factory `createDatabaseClient({ connectionString })` uses the `PrismaPg`
  adapter lazily; `checkDatabaseConnection` executes `SELECT 1`; `closeDatabaseClient`
  participates in API graceful shutdown. Database package scripts wrap generation with
  the OS-temp lock in `scripts/with-generated-client.mjs` to avoid concurrent
  `prisma generate` collisions under Turbo.
- Verification: `prisma validate` valid; manual live PostgreSQL probe and integration
  test pass (`widgetforge_dev` local; CI service uses isolated `widgetforge_test`).
- **First real schema/migration is Phase 0.2** — the baseline migration on fresh
  PostgreSQL with widgets/drafts/versions/assets/pins/audit/outbox/idempotency tables and
  reviewed raw SQL for composite FKs, checks, partial indexes, immutability/append-only
  triggers. The CI migration gate (`prisma migrate deploy` + fresh-database/drift check)
  is intentionally not enabled yet because no migration exists; enable it with that
  baseline. `prisma migrate reset` is not exposed as a script and must not be run
  without explicit owner approval.
- Known warning: Prisma 7.10.1's install notice lists supported Node versions only up to
  24 and prints a notice on Node 26.15.1; CLI validate/generate, builds, and live
  integration succeed on the pinned Node 26.15.1. Do not silently upgrade Prisma or Node;
  revisit when Prisma officially supports Node 26.

## 6. Phase 0 handoff

Phase 0 has **not** started. The foundation deliberately stops before publishing domain
logic. Per
[`widget-publishing-acceptance-review.md`](./widget-publishing-acceptance-review.md) §9
and §10, continue in this exact order, with local checks passing at each step:

1. **Phase 0.1 — wait-free contract artifacts (next action):** pointer v1 JSON schema;
   manifest v1 JSON schema; preview manifest envelope + capability contract; identifier
   and hash validation helpers; RFC 8785 JCS canonicalization + hashing library and
   golden vectors (including field-change matrix); publish/rollback DTOs, headers, and
   stable error code catalog + consistent error envelope; idempotency fingerprint spec +
   test vectors; registry fixture type (`faq` example) with schema/defaults/validation/
   migration fixture/build manifest/sample config. Unit and contract tests only.
2. **Phase 0.2 — database baseline:** baseline Prisma migration with reviewed raw SQL for
   the §9.2 data model and constraints; migrate a fresh PostgreSQL; constraint/trigger
   denial tests (version UPDATE blocked, cross-workspace pin rejection, pointer FK
   behavior, partial-index/claim query plan, audit update/delete denial, purge/restore
   lock ordering plan); enable the CI migration/drift gate with the baseline.
3. **Phase 0.3 — persistence primitives:** idempotency reservation/replay/expiry;
   outbox claim/retry/DLQ/cleanup; audit writer; draft row-lock helper; asset pin/GC
   lock helpers; integration tests against real PostgreSQL/Redis.
4. **Phase 0.4 — protocol/configuration contracts:** outbox worker contract; iframe
   protocol v1 validators + adversarial vectors; CSP/topology templates and production
   topology validator; iframe styling/CSP browser spike; embed-domain checker; rate-limit
   policy; contract/CI gates. Complete the Phase 0 exit checklist before Phase 1.

Implementation dependencies and later phases (Phase 1 draft authoring → Phase 2a
publish core → Phase 2b Shadow-DOM delivery → Phase 3a lifecycle/history → Phase 3b
preview → Phase 4a iframe flag-off → Phase 4b iframe security verification → Phase 5
staged rollout) remain exactly as listed in the acceptance review §10.

**Open owner/provider decisions (do not invent; gate their later phases):**

- **O-1:** asset upload limits, scanning provider, quarantine/takedown ownership
  (required before asset/upload phases).
- **O-2:** CDN/WAF provider and capability verification (required before CDN phases).
- **O-3:** concrete production domain names, DNS, and TLS (required before production
  deployment/preview/frame hosts).
- **H-08:** separate human security approval for iframe runtime; ADR-0004 iframe runtime
  remains **disabled** until all activation gates and that approval are complete. No
  iframe/frame code or runtime flag exists in the foundation.
- **H-09:** any production deployment, production migration, or secret action requires
  explicit human approval. This foundation added no deploy jobs or production config.

## 7. Verification performed for this exit review (2027-01-01)

**Fresh clone from GitHub** (`https://github.com/usmanahmad8/widgetforge`, reviewed
commit `f610d26`, 115 tracked files, no `.env`):

- gitleaks 8.30.1 directory scan: no leaks.
- Node **v26.15.1**, pnpm **12.31.0**, Turbo **2.11.19**.
- `pnpm install --frozen-lockfile`: exit 0 (lockfile up to date; clean-store download
  completed).
- `pnpm format:check`: pass; `pnpm lint`: exit 0.
- `pnpm typecheck`: 6 tasks successful; web `next typegen` types generated.
- `pnpm test`: 6 tasks, **80 unit tests** passed (validation 39, database 9, API 21,
  web 11).
- `pnpm db:validate`: schema valid.
- `pnpm build` with only `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` and
  `API_BASE_URL=http://localhost:3001`: 4 tasks successful; web compiled; client-bundle
  check passed for 11 static files.
- `pnpm test:integration` with local real PostgreSQL/Redis env (no `.env` in clone):
  4 tasks, **10 tests** passed (database probe 1, API 9).
- `pnpm audit --prod --audit-level=high`: no known vulnerabilities.
- `git status --short` after checks: clean (only ignored build/test outputs).
- Package license metadata: 5 manifests (root + 4 packages) declare AGPL-3.0-only;
  `LICENSE` present.

**GitHub and settings:** post-merge `main` CI run
[`53058069464`](https://github.com/usmanahmad8/widgetforge/actions/runs/53058069464) on
`f610d26` passed all seven jobs; earlier initial-push run `53055442487` and PR #1 runs
`53056033785`/`53057368783` also passed. Branch protection, Actions SHA pinning,
workflow permissions, and secret scanning/push protection were read back from the
GitHub API and match §4 above.

## 8. Known caveats and follow-ups (none block foundation exit)

- **Solo-maintainer review policy:** `main` requires 0 approving reviews (owner-approved
  adjustment from the plan wording "gate plus review") because the single owner account
  cannot approve its own PR. Pull requests, strict `ci-gate`, conversation resolution,
  admin enforcement, and blocked force pushes/deletions remain. Re-enable a reviewer
  requirement if a second collaborator is added.
- **Audit/scan scope:** `pnpm audit --prod --audit-level=high` fails CI on high/critical
  production advisories and registry errors; moderate/low/dev findings are not
  automatically waived. Gitleaks uses default rules with no allowlist; false positives
  require a reviewed narrow exception. GitHub-native non-provider patterns, validity
  checks, and Dependabot security updates are currently disabled (not changed in F8).
- **Runner image:** `.github/workflows/ci.yml` uses GitHub-hosted `ubuntu-latest`, a
  provider-managed image (not digest-pinned). Revisit a fixed runner image if stronger
  environment reproducibility is required later.
- **CSP baseline:** web CSP uses `'unsafe-inline'` for Next App Router bootstrap
  scripts/styles (dev also `'unsafe-eval'`/`ws:`); tighten with nonces/hashes when
  concrete app routes exist. Preview `frame-src` exceptions belong to later preview work.
- **Foundation placeholder policy:** public URL production checks stay strict by default
  in `parseWebPublicEnv`/`getPublicEnv`; the web shell explicitly relaxes them for
  foundation builds/CI placeholders. Real deployments must supply HTTPS URLs and tighten
  that call once O-3 domains exist.
- **No `dev` watcher for API:** root `pnpm dev` starts only the Next.js web dev server;
  API uses `build` + `start`. Can be added later without changing compiled runtime.
- **Local Windows host:** native Windows Turbo remains blocked by Smart App Control and
  is not used; project commands run in WSL Ubuntu 26.04.1. The local gitignored `.env`
  contains placeholders only and is not tracked or present in clean clones.
- **No production infrastructure, secrets, deploy workflow, or Phase 0 implementation**
  exists at handoff. O-1/O-2/O-3 and H-08/H-09 remain tracked in the acceptance review.

## 9. Handoff statement

The foundation (F0–F9) is complete and verified. Begin **Phase 0.1** per the acceptance
review §10 order above. Do not add publishing domain code, production infrastructure, or
migrations other than the reviewed Phase 0.2 baseline until their defined steps are
reached and their gates are satisfied.
