# Continuous Integration (CI)

Status: **F8 COMPLETE (2027-01-01) — workflow active on GitHub, first CI run green, and
branch protection/security settings applied and verified after explicit owner approval.**

- Repository: public `https://github.com/usmanahmad8/widgetforge` (default branch `main`)
- Initial commit: `17a842660d051e3a037ef0772856dc78c804e8e5` (`chore: initialize
  WidgetForge foundation and CI workflow`; author `USMAN AHMAD
  <117652461+usmanahmad8@users.noreply.github.com>`; 115 tracked files; no `.env` or build
  artifacts committed)
- GitHub Actions run `53055442487` (event `push`, commit `17a8426`, created
  `2026-12-31T23:27:57Z`, completed `2026-12-31T23:29:29Z`):
  `https://github.com/usmanahmad8/widgetforge/actions/runs/53055442487` — **success**;
  `install`, `static`, `unit`, `build`, `integration`, `security`, and `ci-gate` all
  succeeded with zero failed steps.
- Local `.env` remains gitignored and untracked; working tree clean.

Workflow file: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)

## Scope and triggers

- Runs on `pull_request` and `push` to `main` only. There are **no deploy, publish,
  release, production-migration, or secret-rotation steps**.
- No `pull_request_target`. No repository or environment secrets are referenced by the
  workflow; all credentials below are literal CI-only placeholders.
- Top-level `permissions: contents: read`; `ci-gate` uses `permissions: {}`.
- `actions/checkout` uses `persist-credentials: false` in every job.
- Concurrency group `ci-<workflow>-<PR number or ref>`; superseded pull-request runs are
  cancelled, pushes to `main` are not cancelled.
- `TURBO_TELEMETRY_DISABLED=1` and `NEXT_TELEMETRY_DISABLED=1` are set for all jobs.
- Remote Turbo caching is **disabled** (no `TURBO_TOKEN`/`TURBO_TEAM`; only GitHub
  Actions caches are used).

## Pinned tooling and actions

Every third-party action is pinned to a full commit SHA with the release in a comment.

| Action / tool | Release | Pin |
| --- | --- | --- |
| Node.js | **26.15.1** exact | `actions/setup-node` `node-version: '26.15.1'` |
| pnpm | **12.31.0** exact | `pnpm/action-setup` `version: 12.31.0` |
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `pnpm/action-setup` | v6.1.1 | `73e46992e05b19abd31f2f3c20e0e7370d762115` (peeled commit of `v6.1.1^{}`) |
| `actions/cache` | v6.1.0 | `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` |
| gitleaks CLI | **8.30.1** | `gitleaks_8.30.1_linux_x64.tar.gz`, SHA-256 `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb` |
| PostgreSQL service | **18.6-alpine** | `postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b` |
| Redis service | **8.10-alpine** | `redis:8.10-alpine@sha256:2a58d42216369bf49c5054fd0c6dd01586c1805f84af3ec93a3bcb88f8d119cd` |

The action SHAs were resolved from the upstream release tags with `git ls-remote`;
action inputs were checked against each action's `action.yml` at the pinned commit.
`pnpm/action-setup` uses `run_install: false`; the workflow runs its own frozen install.

## Caching

- **pnpm store:** `pnpm/action-setup` `cache: true` with
  `cache_dependency_path: pnpm-lock.yaml` (keyed on the lockfile). `actions/setup-node`
  `package-manager-cache: false` avoids a second package-manager cache.
- **Turbo cache:** `actions/cache` restores/saves `.turbo/cache` with key
  `turbo-<runner.os>-<job>-<hash(pnpm-lock.yaml)>-<github.sha>` and restore prefixes
  dropping the SHA and then the lockfile hash. Keys are job-specific so each job can
  save its own cache entries. Caches are ephemeral GitHub Actions caches and contain no
  secrets.
- **Lockfile:** every job installs with `pnpm install --frozen-lockfile`; the security
  job additionally re-runs it and checks `git diff --exit-code -- pnpm-lock.yaml`.

## Jobs

| Job | Needs | Commands / behavior |
| --- | --- | --- |
| `install` | — | Checkout, exact Node/pnpm setup, caches, `pnpm install --frozen-lockfile` |
| `static` | `install` | Install, then `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm db:validate` |
| `unit` | `install` | Install, then `pnpm test` (Vitest unit tests; no database/Redis) |
| `build` | `install` | Install, then `pnpm build` with **only** placeholder public env (`NEXT_PUBLIC_API_BASE_URL=http://localhost:3001`, `API_BASE_URL=http://localhost:3001`). No database/Redis access; the web build's post-build client-bundle env check runs inside `pnpm build`. |
| `integration` | `install` | Install, then Phase 0.2 migration gate (`pnpm --filter @widgetforge/database db:migrate:deploy` + `db:drift:check` on the fresh CI database), then `pnpm test:integration` against fresh pinned PostgreSQL 18.6 + Redis 8.10 service containers |
| `security` | `install` | Full-history checkout, install, frozen-lockfile check, production dependency audit, checksum-verified gitleaks install, full-history secret scan |
| `ci-gate` | `install`, `static`, `unit`, `build`, `integration`, `security` | `if: always()`; prints each needed job result and fails unless every result is `success` |

`ci-gate` is the single required branch-protection status check. It runs even when an
upstream job fails or is skipped, so a skipped job cannot leave the gate pending.

### Build job environment

Only public placeholders are set at the job level for `build`:

- `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001`
- `API_BASE_URL=http://localhost:3001`

`turbo.json` declares both for the `build` task. There is no `.env` file in CI, no
database/Redis URL, and no server secret in the build job. A production-like deployment
build must replace these placeholders with real HTTPS URLs at deploy time.

### Integration job services

Both service images are pinned by tag and digest (same pins as local Compose).

| Service | Port on runner | Placeholder settings |
| --- | --- | --- |
| `postgres` | `127.0.0.1:5432` | user `widgetforge_ci`, password `ci-placeholder-password`, database `widgetforge_test`; healthcheck `pg_isready` every 5s, 20 retries |
| `redis` | `127.0.0.1:6379` | healthcheck `redis-cli ping` every 5s, 20 retries |

Job env (literal placeholders, not secrets; dedicated test database and Redis DB 1):

- `DATABASE_URL=postgresql://widgetforge_ci:ci-placeholder-password@127.0.0.1:5432/widgetforge_test`
- `TEST_DATABASE_URL` — same value
- `REDIS_URL=redis://127.0.0.1:6379/1`
- `TEST_REDIS_URL` — same value

Phase 0.2 enabled the migration gate in this job. After install, CI runs:

1. `pnpm --filter @widgetforge/database db:migrate:deploy` — applies the committed
   baseline migration (`20270101000000_baseline`) to the fresh, empty
   `widgetforge_test` service database.
2. `pnpm --filter @widgetforge/database db:drift:check` — runs `prisma migrate diff
   --from-config-datasource --to-schema prisma/schema.prisma --exit-code`; exit 0
   means the migrated database matches the Prisma schema (no drift).
3. `pnpm test:integration` — pinning the same migration deploy inside the database
   package's `test:integration` script is idempotent (no pending migrations), then the
   database integration suite (7 files / 44 tests: baseline constraints/triggers/plans 10,
   connectivity probe 1, idempotency 10, outbox 9, outbox-queue 2, audit 2, locks/races
   10) and the API Supertest tests (9) run. Since Phase 0.3 the database suite also uses
   the job's `REDIS_URL`/`TEST_REDIS_URL` (Redis DB 1) for the BullMQ outbox-queue tests
   (`bullmq` 6.9.13 + `ioredis` 6.2.0); each run uses unique queue names and obliterates
   only its own test queues, so no Redis volume reset is needed.

No destructive commands (`down -v`, `migrate reset`, etc.) are used; service containers
are ephemeral per run. Refer to
[`docs/architecture/contracts/phase-0.2-database-baseline.md`](../architecture/contracts/phase-0.2-database-baseline.md)
for the migration contents and test evidence.

## Security job policy

### Dependency audit

Command: `pnpm audit --prod --audit-level=high`.

- **Policy:** high and critical production dependency advisories fail CI. Registry
  errors fail closed (the workflow does not use `--ignore-registry-errors`).
- Moderate/low production findings and development-only findings are reviewed during
  dependency updates; they are not silently waived by CI. There are currently **no**
  known vulnerabilities on 2027-01-01 (`pnpm audit --prod --audit-level=high` reports
  "No known vulnerabilities found").
- No audit suppression/allowlist file exists yet. Any future exception must be
  time-bounded, justified in a reviewed pull request, and recorded in this document.

### Secret scanning

The CLI is downloaded from the pinned gitleaks release and verified against the
SHA-256 above before use; the binary is placed in `$RUNNER_TEMP/bin`. The scan is:

```bash
gitleaks git --no-banner --redact --exit-code 1 .
```

- `actions/checkout` uses `fetch-depth: 0` in the security job so the full git history is
  scanned, not just the latest commit.
- Findings are redacted in logs; the job fails on any finding.
- The repository currently uses gitleaks' default rules with **no allowlist or baseline
  file**. Do not add a broad allowlist to silence findings. If a real false positive
  occurs, add a narrow reviewed exception in `.gitleaks.toml` or `.gitleaksignore` in a
  pull request that explains the exact rule/path and why it is safe; never disable a
  rule globally.
- **GitHub-native secret scanning and push protection** should also be enabled in the
  repository settings (when the GitHub repository exists) where available. That is a
  repository configuration, not a workflow step, and is still pending (see below).
- Local validation on 2027-01-01: gitleaks 8.30.1 scanned a temporary committed copy of
  the repository content (untracked local `.env` excluded) with default rules and
  reported no leaks (1 commit, 115 files). `gitleaks` was downloaded and checksum-verified
  with the same values used in the workflow.

## Branch protection and security settings (applied 2027-01-01)

After explicit owner approval, the initial commit was pushed, CI ran, and these settings
were applied via the GitHub API using the owner's existing Git credential helper (the
token was never printed) and read back to verify:

| Setting | Verified state |
| --- | --- |
| `main` required status check | `ci-gate`, `strict: true` (branch must be up to date) |
| Required pull-request review | Pull request required; **0 required approving reviews** (owner-approved solo-maintainer adjustment because the single owner account cannot approve its own PR); stale approvals dismissed if reviews are used; code-owner review not required; last-push approval not required |
| Conversation resolution | Required |
| Administrator enforcement | Enabled (no bypass); force pushes and deletions blocked; linear history not required; branch not locked |
| Workflow permissions | Default `read`; PR approval by Actions disabled (already set; re-verified) |
| Actions permissions | `enabled: true`, `allowed_actions: all`, **`sha_pinning_required: true`** (enabled during F8) |
| Native secret scanning | Enabled |
| Native push protection | Enabled |
| Non-provider secret patterns / validity checks | Disabled (not changed) |
| Dependabot security updates | Disabled (not changed) |

The repository is public; branch protection and secret scanning/push protection were
already available. `main` still requires a pull request, strict `ci-gate`, conversation
resolution, and admin enforcement with no bypass; direct pushes and force pushes are
blocked. The owner initially approved 1 required approving review, then approved a
solo-maintainer adjustment to **0 required approving reviews** on 2027-01-01 because the
single owner account cannot approve its own PR. A second reviewer can be re-enabled at
any time if a collaborator is added; the adjustment is recorded in the foundation plan.

Activation verification used the `push` run on `main`; the follow-up documentation pull
request (PR #1) exercises the `pull_request` trigger.

### Reproducible runbook (for future repositories or recovery)

1. Create/approve the initial commit on `main`, create the GitHub repository (public),
   add `origin`, and push `main`.
2. Set repository workflow permissions to read-only by default (also enforced by
   workflow-level `permissions: contents: read`).
3. Require Actions to be pinned to full-length commit SHAs (`sha_pinning_required`).
4. Protect `main` with PR review (at least 1 approval, dismiss stale approvals),
   conversation resolution, required status check `ci-gate` (strict/up to date), blocked
   force pushes/deletions, and admin enforcement without bypass.
5. Enable GitHub-native secret scanning and push protection where available; review
   Dependabot alerts/security updates separately.
6. Verify with a pull request that `ci-gate` appears as required and green before merge,
   and that a failing check blocks merge.

A standalone `gh` CLI is not installed on this host; GitHub-side setup was done via the
REST API using the existing credential helper. Use the GitHub web UI or an authenticated
API client for future changes; never paste tokens into chat or logs.

## F8 activation checklist

| Item | Status |
| --- | --- |
| Author `.github/workflows/ci.yml` with all §7 stages and `ci-gate` | ✅ Done 2027-01-01 |
| Pin all actions to full SHAs; verify inputs against pinned `action.yml` files | ✅ Done |
| Pin service images by digest, gitleaks version + checksum | ✅ Done |
| Validate workflow with actionlint 1.7.12 | ✅ Done (`actionlint -no-color .github/workflows/ci.yml`, exit 0) |
| Check `pnpm audit --prod --audit-level=high` locally | ✅ Done (no known vulnerabilities) |
| Check gitleaks 8.30.1 against repository content (clean copy, no `.env`) | ✅ Done (no leaks) |
| Mirror workflow commands locally | ✅ F7 passed on the `.env` state (Node 26.15.1 / pnpm 12.31.0; unit, build, integration). F8 additionally ran a clean-copy simulation with no `.env`, `node_modules`, caches, or build outputs: frozen install, format:check, lint, typecheck (6 tasks), db:validate, 80 unit tests, and build with placeholder public env (4 tasks; 11-file client-bundle check) all passed. |
| Create initial commit, GitHub repository/remote, push | ✅ Done 2027-01-01 — commit `17a8426` pushed to `origin/main` (`https://github.com/usmanahmad8/widgetforge`); working tree clean; `.env` ignored/untracked |
| Run CI on GitHub and confirm all jobs + `ci-gate` green | ✅ Run `53055442487` (push to `main`) success — `install`, `static`, `unit`, `build`, `integration`, `security`, `ci-gate` all green. A follow-up docs pull request exercises the `pull_request` trigger. |
| Configure `main` branch protection requiring PR + `ci-gate` | ✅ Applied and read back (PR required, strict `ci-gate`, 0 required approvals by owner-approved solo-maintainer adjustment, stale dismissal setting retained, conversation resolution, admins enforced, force-push/deletion blocked) |
| Enable GitHub-native secret scanning / push protection | ✅ Already enabled and verified enabled |
| Enforce Actions SHA pinning | ✅ `sha_pinning_required: true` (enabled F8) |

F8 is complete (2027-01-01). The follow-up docs PR #1 passed `pull_request` runs
`53056033785` and `53057368783`, merged as squash commit `f610d26`; post-merge `main`
run `53058069464` passed all seven jobs. F9 exit review then passed on a fresh clone at
`f610d26`; see
[`foundation-exit-review.md`](../architecture/reviews/foundation-exit-review.md). Phase 0
has not started (next: Phase 0.1 contract artifacts).
