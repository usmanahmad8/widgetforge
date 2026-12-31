# `@widgetforge/api`

NestJS API shell for WidgetForge. Foundation F5 only: no auth, widget,
publishing, or other domain routes exist yet.

## Endpoints

| Method | Path       | Purpose                                                                                         |
| ------ | ---------- | ----------------------------------------------------------------------------------------------- |
| `GET`  | `/healthz` | Liveness. Always `200` `{ "status": "ok", "service": "widgetforge-api" }`; no dependency calls. |
| `GET`  | `/readyz`  | Readiness. Runs PostgreSQL `SELECT 1` and Redis `PING`; `200` when both pass, otherwise `503`.  |

Readiness responses are `Cache-Control: no-store` and use one safe shape in both cases:

```json
{ "status": "ready", "checks": { "postgres": "ok", "redis": "ok" } }
{ "status": "unavailable", "checks": { "postgres": "error", "redis": "ok" } }
```

They never include error messages, connection strings, credentials, or stack traces.
Business routes introduced in later phases mount under `/v1`; the health endpoints stay
outside that prefix.

## Environment

Parsed once at startup with `parseApiEnv` from `@widgetforge/validation` (fail-fast,
redacted errors). No package reads `.env`; export variables in the shell or load them in
your process manager.

| Variable               | Required | Notes                                                                   |
| ---------------------- | -------- | ----------------------------------------------------------------------- |
| `NODE_ENV`             | yes      | `development`, `test`, or `production`                                  |
| `LOG_LEVEL`            | no       | Defaults to `info`                                                      |
| `API_PORT`             | no       | Defaults to `3001`                                                      |
| `DATABASE_URL`         | yes      | `postgres://` or `postgresql://` URL                                    |
| `REDIS_URL`            | yes      | `redis://` or `rediss://` URL                                           |
| `CORS_ALLOWED_ORIGINS` | yes      | Comma-separated bare origins; https-only and no localhost in production |

`NODE_ENV=production` rejects placeholder/loopback database and Redis URLs and requires
explicit HTTPS CORS origins. Tests use test-owned placeholder URLs and never need
production credentials.

## Global setup

- ESM + strict TypeScript (`module`/`moduleResolution` `NodeNext`), compiled to `dist/`.
- Explicit DI injection tokens (`API_ENV`, `DATABASE_CLIENT`, `REDIS_CLIENT`,
  `HEALTH_CHECKS`) so tests and runtime do not depend on emitted decorator metadata.
- Global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`) and global
  prefix `v1` excluding `healthz`/`readyz`.
- Helmet security headers; Express `x-powered-by` disabled.
- Explicit CORS allowlist from validated env with credentials; no wildcard origins.
- JSON and URL-encoded body limit `512kb` (oversized bodies return `413`).
- HTTP server timeouts: request `10s`, headers `8s`, keep-alive `5s`.
- Structured JSON-lines logger (`JsonLogger`) that filters entries using the validated
  `LOG_LEVEL` threshold (`silent` disables output), with URL-credential, auth-scheme, and
  secret-assignment redaction; stack traces are omitted when `NODE_ENV=production`.
- Graceful shutdown hooks close the Prisma client and Redis connection (bounded wait for
  Redis `QUIT`, then disconnect fallback); lazy clients mean the API can start while a
  dependency is down and report `503` from `/readyz`.

## Infrastructure wrappers

- `src/infra/prisma/`: `PrismaModule` creates the lazy client via
  `createDatabaseClient` from `@widgetforge/database` and closes it on shutdown.
- `src/infra/redis/`: `RedisModule` creates a lazy, BullMQ-compatible `ioredis` client
  (`lazyConnect`, offline queue disabled, bounded connect timeout, retry backoff) and
  closes it on shutdown. Readiness uses `PING` with a `1s` timeout.
- `src/logging/`: `JsonLogger` and `redactSensitiveText`.
- `src/config/`: typed `API_ENV` provider backed by `parseApiEnv`.
- `src/health/`: liveness/readiness controller and service (readiness timeout `1.5s`,
  fail-closed when a check is missing).

## Scripts

Run inside WSL Ubuntu from the repository root with `pnpm --filter @widgetforge/api ...`
or from this directory.

| Script             | Purpose                                                       |
| ------------------ | ------------------------------------------------------------- |
| `build`            | `tsc -p tsconfig.build.json` to `dist/`                       |
| `typecheck`        | `tsc -p tsconfig.json --noEmit` (source, tests, configs)      |
| `test`             | Vitest unit tests (no database or Redis needed)               |
| `test:integration` | Supertest against real PostgreSQL/Redis (or unreachable deps) |
| `lint`             | ESLint for source, tests, and Vitest configs                  |
| `start`            | `node dist/main.js` (run `build` first)                       |

Integration tests require `DATABASE_URL` or `TEST_DATABASE_URL` and `REDIS_URL` or
`TEST_REDIS_URL`; they fail with a clear error when missing. They cover live
`/healthz` + `/readyz`, security/CORS headers, `/v1` prefix exclusion, body-size
rejection, server timeouts, real client shutdown, and `503` behavior with unreachable
dependencies.

## Local run and smoke check

```bash
export NODE_ENV=development
export API_PORT=3001
export DATABASE_URL='postgresql://widgetforge:change-me-local-only@127.0.0.1:5432/widgetforge_dev'
export REDIS_URL='redis://127.0.0.1:6379'
export CORS_ALLOWED_ORIGINS='http://localhost:3000'

pnpm --filter @widgetforge/api build
pnpm --filter @widgetforge/api start
# In another shell:
curl -i http://127.0.0.1:3001/healthz
curl -i http://127.0.0.1:3001/readyz
```

No `dev` watcher script is defined yet; rebuild and restart for source changes.
