# Continuous Integration (CI)

Status: **F8 workflow authored and locally validated on 2027-01-01; GitHub-side
activation and branch protection are pending explicit owner approval.** No commit,
GitHub repository, remote, push, or branch-protection change has been made yet.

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
| `integration` | `install` | Install, then `pnpm test:integration` against fresh pinned PostgreSQL 18.6 + Redis 8.10 service containers |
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

The foundation has **no committed migrations**, so the integration job does not run
`prisma migrate deploy` yet. With the Phase 0 baseline migration, enable the migration
gate in this job (apply committed migrations to the fresh database and check
fresh-database/drift success) before the integration tests. The integration command is
`pnpm test:integration` (database probe 1 test + API Supertest 9 tests locally). No
destructive commands (`down -v`, `migrate reset`, etc.) are used; service containers are
ephemeral per run.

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

## Branch protection runbook (pending owner approval)

These settings are **not configured yet** because no commit, GitHub repository, remote,
or push exists. Once the owner explicitly approves the GitHub-side steps:

1. Create the initial commit on `main`, create the GitHub repository, add `origin`, and
   push `main` (owner-approved commit/remote/push only).
2. In repository **Settings → Actions → General**, set workflow permissions to read-only
   by default (the workflow also declares `contents: read` itself).
3. Confirm the first `CI` workflow run on `main` succeeds and that the `ci-gate` check
   appears. Inspect job logs for any leaked values (none are expected).
4. Protect `main` (Settings → Branches / Rulesets) with:
   - Require a pull request before merging, with **at least 1 approval**.
   - Dismiss stale pull request approvals when new commits are pushed.
   - Require conversation resolution before merging.
   - Require status checks to pass and require branches to be up to date; add
     **`ci-gate`** as the required check (only the gate is needed; its upstream jobs are
     aggregated).
   - Block force pushes and branch deletion.
   - Do not allow bypassing the above settings (including administrators) unless the
     owner explicitly chooses otherwise.
5. Enable GitHub-native secret scanning and push protection (public repository) where
   available; keep Dependabot alerts/security updates under normal repository security
   settings if enabled by the owner.
6. Open a small documentation-only pull request to prove `ci-gate` is required and
   green before merging; verify a failing check blocks merge.

A standalone `gh` CLI is not installed on this host. GitHub-side setup can be done via
the GitHub web UI or REST API once the owner approves and provides repository access.

## Current F8 activation checklist

| Item | Status |
| --- | --- |
| Author `.github/workflows/ci.yml` with all §7 stages and `ci-gate` | ✅ Done 2027-01-01 |
| Pin all actions to full SHAs; verify inputs against pinned `action.yml` files | ✅ Done |
| Pin service images by digest, gitleaks version + checksum | ✅ Done |
| Validate workflow with actionlint 1.7.12 | ✅ Done (`actionlint -no-color .github/workflows/ci.yml`, exit 0) |
| Check `pnpm audit --prod --audit-level=high` locally | ✅ Done (no known vulnerabilities) |
| Check gitleaks 8.30.1 against repository content (clean copy, no `.env`) | ✅ Done (no leaks) |
| Mirror workflow commands locally | ✅ F7 passed on the `.env` state (Node 26.15.1 / pnpm 12.31.0; unit, build, integration). F8 additionally ran a clean-copy simulation with no `.env`, `node_modules`, caches, or build outputs: frozen install, format:check, lint, typecheck (6 tasks), db:validate, 80 unit tests, and build with placeholder public env (4 tasks; 11-file client-bundle check) all passed. |
| Create initial commit, GitHub repository/remote, push | ⏳ **Pending explicit owner approval** |
| Run CI on GitHub (push + pull request) and confirm all jobs + `ci-gate` green | ⏳ Pending remote |
| Configure `main` branch protection requiring `ci-gate` + review | ⏳ Pending remote |
| Enable GitHub-native secret scanning / push protection | ⏳ Pending remote |

F8 is not fully complete until the GitHub-backed workflow run and branch protection are
in place and verified. No commit, remote, push, or GitHub setting was changed during
workflow authoring.
