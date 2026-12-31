# Local Docker services (PostgreSQL + Redis)

Local development infrastructure for the WidgetForge foundation. **This is not a
production configuration** — production deployment is a separate hardened setup that
requires explicit approval.

The Compose file defines exactly two services:

| Service    | Pinned image                                                                                   | Host binding                                          | Named volume                                        | Healthcheck                                                        |
| ---------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------ |
| `postgres` | `postgres:18.6-alpine@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b` | `127.0.0.1:${POSTGRES_PORT:-5432}` → container `5432` | `widgetforge_postgres_data` → `/var/lib/postgresql` | `pg_isready` using the container's `POSTGRES_USER` / `POSTGRES_DB` |
| `redis`    | `redis:8.10-alpine@sha256:2a58d42216369bf49c5054fd0c6dd01586c1805f84af3ec93a3bcb88f8d119cd`    | `127.0.0.1:${REDIS_PORT:-6379}` → container `6379`    | `widgetforge_redis_data` → `/data`                  | `redis-cli ping`                                                   |

- Both services use `restart: unless-stopped`, a dedicated `widgetforge` bridge network,
  and bounded `json-file` logging (10 MB × 3 files).
- Images are pinned by exact tag **and** multi-architecture digest. Do not replace them
  with floating tags (`latest`, `18-alpine`, `8-alpine`).
- PostgreSQL 18's official image uses `/var/lib/postgresql` as the volume root; the data
  directory lives beneath it. Mounting the old `/var/lib/postgresql/data` path is wrong
  for this major version.
- Redis runs with AOF (`appendonly yes`, `appendfsync everysec`) so local data survives
  container restarts. Redis is still **not a source of truth**; losing its local volume
  is acceptable with approval.

## Prerequisites

- Docker Desktop running on Windows (WSL 2 backend), with Docker Compose available.
  On this host: `docker --version` → 29.10.2, `docker compose version` → v5.8.1.
  Open a new PowerShell window after Docker installation so `docker` is on `PATH`.
- Run the commands below from the **repository root** (the directory containing
  `package.json` and `.env.example`).
- Create a local `.env` from `.env.example` (never commit `.env`):

  ```powershell
  Copy-Item .env.example .env
  ```

  Set local-only values in `.env`. Replace the placeholder `POSTGRES_PASSWORD` before
  using the services on any shared or non-loopback machine.

## Environment variables used by Compose

| Variable            | Required | Default | Purpose                                                   |
| ------------------- | -------- | ------- | --------------------------------------------------------- |
| `POSTGRES_USER`     | Yes      | —       | Local PostgreSQL role                                     |
| `POSTGRES_PASSWORD` | Yes      | —       | Local PostgreSQL password (placeholder in `.env.example`) |
| `POSTGRES_DB`       | Yes      | —       | Local PostgreSQL database                                 |
| `POSTGRES_PORT`     | No       | `5432`  | Host port bound to `127.0.0.1`                            |
| `REDIS_PORT`        | No       | `6379`  | Host port bound to `127.0.0.1`                            |

No credentials are embedded in `compose.yaml`. `--env-file .env` makes Compose read the
root `.env` regardless of the Compose file's directory.

## Commands (PowerShell, from repository root)

Validate the rendered configuration without starting containers:

```powershell
docker compose --env-file .env.example -f infrastructure/docker/compose.yaml config
```

Using `.env.example` here only proves interpolation/validation with placeholder values;
it does not start anything.

Start PostgreSQL and Redis and wait for both healthchecks:

```powershell
docker compose --env-file .env -f infrastructure/docker/compose.yaml up -d --wait
```

Check status and health:

```powershell
docker compose --env-file .env -f infrastructure/docker/compose.yaml ps
```

Verify each service directly:

```powershell
docker compose --env-file .env -f infrastructure/docker/compose.yaml exec redis redis-cli ping
docker compose --env-file .env -f infrastructure/docker/compose.yaml exec postgres sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

View logs:

```powershell
docker compose --env-file .env -f infrastructure/docker/compose.yaml logs -f postgres
docker compose --env-file .env -f infrastructure/docker/compose.yaml logs -f redis
```

Stop containers while keeping local data volumes:

```powershell
docker compose --env-file .env -f infrastructure/docker/compose.yaml stop
```

Remove containers and the network while keeping named volumes:

```powershell
docker compose --env-file .env -f infrastructure/docker/compose.yaml down
```

## Destructive command warning

```powershell
# DESTRUCTIVE: deletes local PostgreSQL and Redis data in widgetforge_* volumes.
docker compose --env-file .env -f infrastructure/docker/compose.yaml down -v
```

`down -v` (and any volume/database deletion) permanently erases local development data.
Per `AGENTS.md`, destructive commands require explicit explanation and approval. They
are not wrapped in root package scripts, are never run by the foundation tooling or CI,
and must not be run without approval.

## Connection details

From the host (Windows or WSL), using the defaults from `.env.example`:

```text
PostgreSQL: postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@127.0.0.1:<POSTGRES_PORT>/<POSTGRES_DB>
Redis:      redis://127.0.0.1:<REDIS_PORT>
```

Inside the Compose network, other services would use hostnames `postgres:5432` and
`redis:6379`; no application is containerized in the foundation yet.

## Security notes

- Host ports bind to `127.0.0.1` only; neither service is exposed to the local network.
- Redis has no password because it is only reachable on loopback in this local
  configuration. Any non-local deployment requires authentication, TLS, and a hardened
  production configuration — not this Compose file.
- Credentials come from environment variables; `.env` is gitignored and `.env.example`
  contains placeholders only.
- Container images are pinned by digest so a retag upstream cannot silently change what
  runs locally. Updating a pinned image is a reviewed change, not an automatic pull.
