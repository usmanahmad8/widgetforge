# Widget Publishing Architecture — System Design

- Status: **Accepted with conditions C-01 through C-12 — owner-approved 2026-12-31**
  (Project Owner approval and adopted decisions are recorded in
  [`reviews/widget-publishing-acceptance-review.md`](reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record);
  conditions remain implementation/verification gates). ADR-0004 iframe runtime remains
  disabled until its security activation gates and a separate human security approval are
  completed.
- Owner: WidgetForge Architecture Lead (`widgetforge-architect`)
- Date: 2026-12-31
- Related issues: none
- Related ADRs:
  - [ADR-0001: Immutable widget versions with a live pointer](decisions/0001-immutable-widget-versions-and-live-pointer.md)
  - [ADR-0002: Two-tier public manifest delivery](decisions/0002-two-tier-public-manifest-delivery.md)
  - [ADR-0003: Registry-pinned runtime and schema compatibility](decisions/0003-registry-pinned-runtime-compatibility.md)
  - [ADR-0004: Opaque-origin sandboxed iframe runtime](decisions/0004-opaque-origin-sandboxed-iframe.md)

> Conventions used in this document. **[Confirmed]** means the decision already exists in
> [`AGENTS.md`](../../AGENTS.md) or another repository source of truth. **[Proposed]** means
> this design introduces it and it needs review/acceptance. **[Assumption]** means an
> unvalidated planning input. **[Open question]** means a decision is still needed. No
> capacity numbers, latencies, or SLOs in this document are measured; they are proposed
> targets or planning assumptions unless stated otherwise.

---

## 1. Executive summary

WidgetForge lets a workspace owner configure a widget, preview it with the same renderer
used in production, publish it, and embed it on any website with a small script snippet.
"Publishing" is the security- and reliability-critical boundary between private,
authenticated authoring and public, anonymous, high-volume delivery. This document
designs that boundary end to end: drafts, validation, immutable versions, atomic
publishing, cached public delivery, the embed loader and runtime hand-off, rollback,
unpublish, version history, schema migration, and operations.

### 1.1 The design in one paragraph

A **Widget** belongs to a **Workspace**, is bound to one trusted widget **type** from the
compile-time registry, and has exactly one mutable **draft**. Publishing validates and
normalizes the draft against the registry, snapshots it together with the registry's
trusted runtime metadata into a new **immutable version** (monotonic version number,
canonical manifest bytes, content hash), and atomically moves the widget's **live
pointer** to that version in one database transaction. Visitors load a tiny embed loader
from a CDN. The loader reads a short-lived, cache-friendly **live pointer document**,
then an immutable, content-addressed **manifest** containing only public presentation
data. Trusted renderer code from the build pipeline renders the manifest — in a Shadow
DOM for built-in widgets (default) or in a sandboxed, opaque-origin iframe when the
registry requires stronger isolation. Rollback moves the live pointer back to an earlier
immutable version without mutating history, creating a new version, or touching the
draft; the next publish continues monotonic version numbering. Cache invalidation and
other side effects run asynchronously through a transactional outbox and are never
required for correctness.

### 1.2 Key decisions

| # | Decision | Status | ADR |
|---|---|---|---|
| D1 | Published versions are immutable; one mutable draft per widget; the live pointer is separate from the latest version number; rollback moves the live pointer. | [Proposed] | [0001](decisions/0001-immutable-widget-versions-and-live-pointer.md) |
| D2 | Public delivery is two-tier: a short-TTL live pointer plus long-lived immutable content-addressed manifests behind a CDN; purge is best-effort via transactional outbox. | [Proposed] | [0002](decisions/0002-two-tier-public-manifest-delivery.md) |
| D3 | Runtime mode, type version, schema version, and renderer bundle are resolved from the trusted registry at publish time and pinned into the immutable manifest; drafts migrate forward, published versions never mutate; runtime retains compatibility for every published schema version, released manifest major, and pinned bundle referenced by a retained version. | [Proposed] | [0003](decisions/0003-registry-pinned-runtime-compatibility.md) |
| D4 | The iframe runtime is the exception, selected only by registry metadata, served from a separate origin with `sandbox="allow-scripts"` and no `allow-same-origin`; a versioned handshake accounts for the frame's opaque origin and treats all message data as untrusted. | [Proposed] | [0004](decisions/0004-opaque-origin-sandboxed-iframe.md) |
| D5 | `/v1` REST API with explicit DTOs, consistent error envelope, cursor pagination, optimistic concurrency on drafts, `Idempotency-Key` on every publish-state mutation. | [Proposed] | — |
| D6 | Public delivery stays inside the NestJS modular monolith as a read-only `DeliveryModule`; no separate microservice until measurements justify it. | [Confirmed] modular monolith; [Proposed] delivery module | — |
| D7 | Saved drafts may be schema-invalid so work is never lost; preview and publish require a valid configuration. | [Proposed] | — |
| D8 | Preview uses the same runtime bundles, manifest shape, validation, and normalization pipeline as production, served from a short-lived preview session. | [Confirmed] same-renderer rule; [Proposed] session mechanism | — |
| D9 | Publish and rollback support live-pointer compare-and-set via `expectedLiveVersion` (the dashboard always sends it): a late publish cannot silently override a rollback, or vice versa. | [Accepted condition] | [0001](decisions/0001-immutable-widget-versions-and-live-pointer.md) |
| D10 | Idempotency is scoped by `(workspace, principal, key)` and fingerprinted over method + resolved resource path + canonical body + precondition headers; expired records are replaced atomically. | [Accepted condition] | [0001](decisions/0001-immutable-widget-versions-and-live-pointer.md) |
| D11 | Outbox rows are scheduling-aware (`nextAttemptAt`, `deadLetteredAt`, retention). Outbox events are order-insensitive invalidation hints; consumers read current state and never apply deltas. | [Accepted condition] | — |
| D12 | The iframe runtime is accepted with the ADR-0004 hardening conditions (message byte caps, opaque-origin and source checks, preview-only frame `frame-ancestors`, verified CSP-compatible styling) and remains disabled (`iframe_runtime_enabled` off) until all activation gates and a **separate human security approval** are completed. | [Owner-approved condition] | [0004](decisions/0004-opaque-origin-sandboxed-iframe.md) |

### 1.3 Scope of this design

In scope: the full lifecycle of a widget from draft through publish, public serving,
embedding, rollback, unpublish, deletion, public-ID rotation, version history, schema
migration, compatibility, security, observability, rollout, and tests for those paths.

Out of scope (owned by other designs): identity/session implementation, workspace
billing, analytics dashboards, marketplace/template gallery, AI model orchestration
internals, third-party integrations, customer webhooks, custom domains, and per-version
staged channels (staging/production). Where these touch publishing, the integration
point is stated.

---

## 2. Goals and non-goals

### 2.1 Goals

- **G1 — Safe, predictable publishing.** A visitor never sees a partially validated or
  partially written configuration. Every live version was fully validated at publish
  time and is reproducible afterwards.
- **G2 — Instant, lossless rollback.** An authorized admin can move a widget back to any
  retained version; rollback is one atomic pointer change and never destroys the draft or
  history.
- **G3 — Fast, cheap, resilient public delivery.** Anonymous widget loads are served at
  the CDN edge from immutable assets, degrade gracefully when the origin is unhealthy, and
  do not require a database write or an authenticated call on the hot path.
- **G4 — Strong browser isolation without arbitrary code execution.** Built-in widgets
  render in Shadow DOM. Types that need stronger isolation render in a sandboxed
  iframe on a separate origin. Runtime mode is trusted registry metadata, never user
  input.
- **G5 — Preview equals production.** Preview and published rendering share one
  validation, normalization, manifest, loader, runtime-bundle, and renderer path.
- **G6 — Long-lived published versions.** Old published versions keep rendering after
  the registry evolves, so rollback and embedded pages holding cached manifests never
  break silently.
- **G7 — Multi-tenant isolation and auditability.** Cross-workspace access is denied
  server-side on every route; every publish, rollback, unpublish, deletion, and
  identifier rotation is audited.
- **G8 — Operable and honest.** Failures are bounded, observable, and documented in
  runbooks. Operational protection (rate limits, size caps) exists without artificial
  widget, view, or branding limits on the core product [Confirmed].

### 2.2 Non-goals

- **N1** — Running user-authored or AI-generated JavaScript, templates that execute
  code, or arbitrary HTML as an application runtime [Confirmed excluded].
- **N2** — User-selectable runtime mode or sandbox flags.
- **N3** — Server-side rendering of widget HTML into a static snapshot per publish
  (see §16).
- **N4** — Multi-region active-active writes, per-workspace custom domains, or
  customer-facing webhooks in v1.
- **N5** — Full draft revision history or collaborative real-time editing. Only the
  current draft and immutable published versions are stored.
- **N6** — Usage analytics products/workspace usage dashboards: **post-v1** (owner
  decision 2026-12-31). Only optional minimal operational error telemetry needed to run
  delivery (no URLs, no per-visitor identifiers) is in scope; it is not usage analytics.
- **N7** — Staged channels, A/B testing, scheduled publishing, and per-widget
  version-pinned embeds (`data-widgetforge-version`): **post-v1** (owner decision
  2026-12-31). The live pointer is the only channel in v1.
- **N8** — Reverse proxy or hotlink protection for customer websites beyond the
  best-effort embed-domain check described in §10.6.

---

## 3. Users, use cases, and functional requirements

### 3.1 Actors

| Actor | Description | Primary needs |
|---|---|---|
| Workspace owner | Full control of the workspace | Everything an admin can do, plus membership/workspace management |
| Workspace admin | Manages widgets and publication state | Publish, rollback, unpublish, delete, rotate public ID, manage embed domains |
| Workspace editor | Authors widget content | Create widgets, edit drafts, preview, publish, restore a version to draft |
| Workspace viewer | Read-only member | View drafts, versions, and installation snippet; cannot mutate |
| Site visitor | Anonymous person viewing a host page with an embedded widget | Fast, accessible widget that never breaks the host page |
| Host-site integrator | Person pasting the snippet (usually same as editor/admin) | Copy-paste install, multiple widgets per page, SPA lifecycle, predictable failures |
| Platform operator | Runs WidgetForge | Bounded failure modes, dashboards, alerts, runbooks, abuse controls, cost visibility |
| AI assistant (indirect) | Local model that proposes structured config | Propose only; a human previews and saves; no publish authority [Confirmed] |

### 3.2 Role and permission matrix

Permissions are enforced server-side from `Membership` rows; the browser-supplied
workspace ID is only a lookup hint and never proof of authorization [Confirmed].

| Action | Viewer | Editor | Admin | Owner |
|---|---|---|---|---|
| List/read widgets, drafts, versions, snippet | Yes | Yes | Yes | Yes |
| Create/edit draft, run preview | No | Yes | Yes | Yes |
| Publish draft (create a new version) | No | Yes | Yes | Yes |
| Restore a version into the draft | No | Yes | Yes | Yes |
| Rollback live pointer, unpublish | No | No | Yes | Yes |
| Rotate public ID, rename widget | No | No | Yes | Yes |
| Soft-delete / restore widget | No | No | Yes | Yes |
| Change allowed embed domains | No | No | Yes | Yes |

Rollback, unpublish, and the other lifecycle/permission actions above are restricted to
workspace admins (and owners) because they change what every visitor sees or control
public identity/policy without producing a new version. **Owner-approved decision
(2026-12-31): workspace admins only** — editors cannot rollback, unpublish, delete, rotate
the public ID, or change embed domains.

### 3.3 Functional requirements

| ID | Requirement | Priority | Verification |
|---|---|---|---|
| FR-01 | A member with edit rights can create a widget from an enabled trusted registry type; creation atomically creates the widget and its empty/initial draft. | Must | API + E2E |
| FR-02 | Editors can read and save the draft (full replacement) with optimistic concurrency; saves are server-bounded and return a validation report. | Must | API tests |
| FR-03 | Draft saves accept schema-invalid configurations that satisfy structural bounds so in-progress work is never lost; preview and publish reject invalid configurations with field-level errors. | Must | API + unit |
| FR-04 | Preview renders a saved draft or an unsaved, valid proposed configuration (including AI proposals) through the exact production runtime path. | Must | Browser parity test |
| FR-05 | Publishing atomically creates an immutable, monotonically numbered version from a valid, normalized draft and moves the live pointer; no partial publish is observable. | Must | Integration + concurrency tests |
| FR-06 | Publishing, rollback, unpublish, delete, and public-ID rotation are idempotent under retry with `Idempotency-Key`. | Must | API + race tests |
| FR-07 | Anonymous clients can read a live pointer and immutable manifests over cache-friendly, read-only public endpoints that expose only public presentation data. | Must | Contract + security tests |
| FR-08 | The embed loader supports multiple widgets per page, duplicate-loader protection, lazy mounting, dynamic mount/unmount for SPAs, bounded failures, and preservation of host fallback content. | Must | Playwright |
| FR-09 | Built-in widgets render in Shadow DOM; registry types that require it render in a sandboxed iframe on a separate origin. Runtime mode cannot be supplied or overridden by config, URL parameters, or draft fields. | Must | Unit + browser security tests |
| FR-10 | Admins can roll back the live pointer to any retained, still-supported version without modifying versions or the draft; the action is audited and idempotent. | Must | Integration + E2E |
| FR-11 | Admins can unpublish, soft-delete (with restore during grace period), and rotate a widget's public ID; all take effect at origin immediately and at the edge within the pointer cache bound. | Must | Integration + cache tests |
| FR-12 | Members can list versions, inspect a version's configuration, and restore an old version's configuration into the draft (with forward migration and explicit overwrite protection). | Should | API + E2E |
| FR-13 | Drafts are migrated forward through registered, tested migration functions; published versions are never migrated in place and remain renderable for all released schema versions. | Must | Unit compatibility fixtures |
| FR-14 | Admins can configure optional allowed embed domains; the loader applies a soft runtime check and records nothing that depends on it for security. | Should | Unit + E2E |
| FR-15 | Every security-sensitive mutation writes an append-only audit event in the same transaction as the state change. | Must | Integration |
| FR-16 | The dashboard shows a copyable installation snippet for the current public ID and explains the cache propagation window for publish/rollback/unpublish. | Must | E2E + a11y |
| FR-17 | Public and admin endpoints are rate-limited and size-bounded using transparent operational safeguards, without product-level widget/view quotas. | Must | Load + security tests |
| FR-18 | Unpublishing, deleting, or an unavailable origin leaves the host page intact with an accessible state and no unhandled exceptions, and never retries indefinitely. | Must | Playwright |
| FR-19 | AI-proposed configurations enter only through the draft/preview path after human approval; the AI service holds no publish credentials. | Must | Integration + review |

---

## 4. Non-functional requirements

Targets below are **[Proposed]** unless marked otherwise and must be validated by load
tests before being treated as SLOs. Planning workload is an **[Assumption]**.

| Area | Target / requirement | Status | How verified |
|---|---|---|---|
| Public delivery availability | 99.9% monthly for `GET` live pointer and manifests | [Proposed] | Synthetic checks, alerting, incident review |
| Admin API availability | 99.5% monthly for authenticated publishing routes | [Proposed] | Synthetic checks |
| Publish latency | p95 ≤ 500 ms, p99 ≤ 1.5 s at origin (excluding client network), synchronous validation + transaction only | [Proposed] | k6 + tracing |
| Rollback / unpublish latency | p95 ≤ 300 ms at origin | [Proposed] | k6 |
| Delivery origin latency | Live pointer p95 ≤ 50 ms; immutable manifest p95 ≤ 80 ms on cache miss | [Proposed] | k6 + tracing |
| Change propagation | After publish/rollback/unpublish: origin immediate; edge ≤ 60 s without purge; browsers ≤ 30 s after edge update; purge typically seconds | [Proposed] | Integration + staging cache test |
| Edge efficiency | ≥ 95% of live-pointer requests served from CDN cache at target scale; manifests ≥ 99% | [Assumption] target | CDN logs in staging/load test |
| Embed payload budget | Loader ≤ 25 KiB gzip; initial type bundle ≤ 60 KiB gzip; pointer ≤ 4 KiB; manifest serialized hard cap 320 KiB (config ≤ 256 KiB) | [Proposed] | CI bundle-size check |
| Consistency | Publish and rollback are linearizable per widget (row lock + single transaction). Public reads are eventually consistent bounded by cache TTLs. | [Proposed] | Concurrency tests |
| Durability / DR | RPO ≤ 5 min for PostgreSQL and published asset bytes, RTO ≤ 1 h (managed PostgreSQL PITR; object storage versioning plus cross-region replication or independent backup for published assets; SDK artifacts reproducible from source + build) | [Proposed] | Restore drill including a sample of published asset hashes |
| Scale envelope | Planning for 100k widgets, ~1k publishes/day with 20/s peak, public reads up to 5k req/s peak at origin if the CDN were bypassed | [Assumption] | k6 + production observation |
| Browser support | Current and previous major versions of evergreen Chromium, Firefox, Safari, and iOS Safari; Shadow DOM v1, `fetch`, `AbortController`, `IntersectionObserver`, `ResizeObserver`; graceful degradation if observers are missing | [Proposed] | Browser matrix in Playwright |
| Accessibility | Editor publishing flows and built-in widgets meet WCAG 2.2 AA; reduced-motion respected; iframes have accessible titles | [Confirmed requirement] | axe-core + manual audit |
| Security | No arbitrary JS execution; sanitized rich text only; sandboxed iframe baseline `allow-scripts`; no secret or private record in a public manifest; cross-tenant access denied | [Confirmed] | Threat-model review + tests |
| Privacy | Public manifests and assets are world-readable by design; drafts are never public; logs exclude config bodies, cookies, tokens, and personal form contents | [Confirmed baseline] | Log review + tests |
| Retention | Versions retained for the widget lifetime; **audit retained 12 months**; **soft-deleted widgets purged after a 30-day grace period** (owner-approved 2026-12-31; environment-configurable) | [Owner-approved] | Purge job tests, retention review |
| Limits | Canonical config ≤ 256 KiB, JSON depth ≤ 16, manifest ≤ 320 KiB serialized; request body limit 512 KiB | [Proposed] | Boundary tests |
| Observability | 100% of publish/rollback mutations traced and audited; public delivery has RED metrics per endpoint | [Proposed] | Dashboards review |

---

## 5. Current-state assessment

### 5.1 Repository facts (inspected 2026-12-31)

- The workspace contains only the OpenCode engineering bundle: `AGENTS.md`,
  `opencode.jsonc`, `README-OPENCODE.md`, `.opencode/{agents,commands,skills}`, and
  `docs/architecture/{README.md,templates/system-design-template.md,decisions/README.md}`.
- There is **no application code, package manifest, Prisma schema, migration, test
  suite, CI pipeline, or infrastructure definition** in the repository yet. Nothing in
  this document has been validated by implementation or tests.
- Not a git repository in the current environment; no branches or working tree state
  to preserve [Observed].

### 5.2 Approved constraints that shape this design

- Monorepo: pnpm + Turborepo. Web: Next.js App Router. API: NestJS REST `/v1` with DTOs.
  Data: PostgreSQL + Prisma. Cache/queues: Redis + BullMQ. Storage: S3-compatible
  (MinIO locally). Embed: lightweight Vanilla TypeScript. Rendering: shared renderer
  package + central trusted registry. AI: local Ollama adapter. Tests: Vitest,
  Playwright, Supertest, k6, ZAP, axe-core. Observability: structured logs, metrics,
  traces [Confirmed in `AGENTS.md`].
- Hybrid runtime: Shadow DOM default for trusted built-ins; isolated-origin sandboxed
  iframe for custom HTML, complex apps, untrusted content, or stronger isolation. Runtime
  mode is trusted registry metadata. Never grant `allow-same-origin` together with script
  execution to untrusted content. No arbitrary JS from config/templates/AI [Confirmed].
- Published versions immutable; editing creates a new draft/version; config migrations
  explicit and tested; preview uses the same renderer path as production [Confirmed].
- Multi-tenant records require explicit workspace ownership and server-side
  authorization on every read/write [Confirmed].

### 5.3 Affected (future) apps and packages

| Area | Responsibility in this design |
|---|---|
| `packages/widget-core` | Trusted registry: type metadata, config schemas (Zod or equivalent), migration functions, runtime mode, renderer entry resolution, manifest types |
| `packages/widget-renderers` | Built-in renderers; pure mount/destroy lifecycle over shared runtime contracts |
| `packages/validation` | Shared structural/schema validation helpers, canonical JSON (JCS) and hashing helpers |
| `packages/shared-types` | DTO/types for widgets, versions, pointer and manifest contracts |
| `packages/security` | Sanitizer wrappers, URL validation, CSP/sandbox constants, origin checks |
| `packages/database` | Prisma schema, migrations, triggers, composite FKs |
| `packages/api-client` | Generated/typed client used by `apps/web` |
| `apps/api` | `WidgetsModule`, `DraftsModule`, `PublishingModule`, `DeliveryModule`, `AssetsModule`, `AuditModule`, `PreviewModule` in the modular monolith |
| `apps/worker` | Outbox relay/effects, purge jobs, idempotency cleanup, registry compatibility checks in CI-adjacent jobs |
| `apps/embed` | Embed loader and runtime bootstrap; manifest verification; Shadow DOM and iframe adapters |
| `apps/web` | Editor, preview frame host, publish confirmation, version history, rollback/unpublish dialogs, install snippet |
| `apps/ai-service` | Proposes structured configs to the editor; not on the publish path; holds no publish credentials |
| `infrastructure` | CDN/WAF config, object storage buckets, hostnames, purge credentials, Grafana dashboards/alerts |

No schema migration or data backfill is needed for existing data because no schema
exists. The baseline migration creates the model in §8.

---

## 6. Proposed architecture

### 6.1 Component responsibilities

| Component | Responsibilities | Must not |
|---|---|---|
| `apps/web` dashboard | Authenticated authoring UI, validation display, preview iframe host, version history and diff, publish/rollback/unpublish confirmation with accessible status announcements, install snippet | Trust client validation for publish; compute runtime mode; hold publish secrets |
| `PublishingModule` (API) | Authorization, draft concurrency checks, registry resolution, validation/normalization, asset eligibility, version allocation, manifest construction and hashing, atomic transaction, idempotency | Call the CDN or queue in a way that can make a committed publish appear failed; accept a runtime mode from the request |
| `DraftsModule` (API) | Draft read/save, bounded structural validation, schema validation report, in-memory migrated view on GET, migration persisted only on writes/publish/restore under the draft lock, single revision increment per mutation | Write state on GET; mutate a published version |
| `WidgetsModule` (API) | Workspace-scoped widget CRUD, rename, soft delete/restore, public-ID rotation, listing with cursor pagination | Return another workspace's resource; expose internal existence via 403 vs 404 |
| `DeliveryModule` (API, read-only) | Resolve public ID → live pointer or immutable manifest; emit cache headers/ETag; CORS; no cookies; generic unavailable responses | Access admin sessions, write to the database, vary cache by user input |
| `PreviewModule` (API) | Mint short-lived preview sessions from a draft revision or valid proposed config; serve the ephemeral preview manifest by bearer header; issue a separate ephemeral preview manifest capability URL for iframe-mode previews | Persist preview configs, allow publishing, put bearer tokens or session cookies in a sandboxed frame, use a different renderer path |
| `OutboxWorker` (`apps/worker`) | Consume outbox events: purge CDN pointer URLs, invalidate any enabled pointer cache (Redis pointer cache only if enabled after load testing; disabled initially), emit operational events; retries with backoff and dead-letter alerting | Hold the publish transaction open; be required for correctness |
| `PurgeWorker` (`apps/worker`) | Hard-delete soft-deleted widgets after grace period; collect unreferenced assets; expire idempotency keys | Delete assets referenced by retained versions |
| Trusted registry (`packages/widget-core`) | Single source for type IDs, display metadata, schema versions, migrations, runtime mode, renderer bundle identity, defaults | Be user-editable or database-driven |
| `apps/embed` loader/runtime | Discover/mount widgets, fetch and verify pointer/manifest, lazy load, enforce allowed domains (soft), mount Shadow DOM or sandboxed iframe, resize protocol, teardown, failure states | Execute config as code; load renderer bundles from anywhere but the trusted CDN; send secrets into a sandboxed frame |
| CDN + WAF | Cache static SDK bundles, pointer documents, immutable manifests, and public assets; absorb public traffic; origin shield; TLS; basic bot/rate controls | Cache error responses; mix cookies into cache keys |
| PostgreSQL | System of record for workspaces, widgets, drafts, immutable versions, outbox, audit, idempotency, assets | Be on the public read hot path without cache headroom |
| Redis | Rate-limit counters, preview sessions, BullMQ queues; **no pointer cache initially** (Redis pointer cache only if load testing demonstrates need and budget benefit — owner decision 2026-12-31) | Be the only copy of any durable state; be required for live-pointer reads in the initial implementation |
| S3-compatible storage | Public assets (workspace-owned, content-addressed) and static SDK/renderer build artifacts copied to CDN origin storage | Store private drafts or serve objects under cookies/session domains |
| `apps/ai-service` | Produce structured config proposals via the configured local model adapter | Publish, rollback, or write versions directly; be required for publishing |

### 6.2 Component and trust-boundary diagram

```mermaid
flowchart LR
  subgraph Authoring ["Authoring plane — authenticated, private"]
    Web["apps/web dashboard"]
    API["apps/api modular monolith<br/>Widgets · Drafts · Publishing · Preview · Delivery"]
    AI["apps/ai-service<br/>proposal only"]
    Worker["apps/worker<br/>outbox · purge · cleanup"]
  end

  subgraph Build ["Build pipeline — trusted source"]
    Registry["widget-core registry<br/>schemas · migrations · runtime mode"]
    Renderers["widget-renderers"]
    SDK["apps/embed loader + runtime"]
    Static["Static artifacts<br/>loader · type bundles · SRI hashes"]
  end

  subgraph Data ["Private data tier"]
    PG[("PostgreSQL<br/>source of record")]
    Redis[("Redis<br/>cache · queues · limits")]
    S3[("S3-compatible storage<br/>assets")]
  end

  subgraph Edge ["Public edge — anonymous"]
    CDN["CDN + WAF<br/>cdn hostname"]
    AssetEdge["Cookie-less asset CDN<br/>assets hostname"]
    SandboxHost["Sandbox frame shell<br/>separate origin"]
  end

  subgraph Host ["Host page — untrusted environment"]
    Loader["Embed loader instance"]
    Shadow["Shadow DOM renderer"]
    Frame["Sandboxed iframe<br/>opaque origin"]
  end

  Web -->|"HTTPS · session · CSRF"| API
  Web -->|"preview proposal request"| API
  API -->|"generation request"| AI
  AI -->|"structured config only"| API
  API --> PG
  API --> Redis
  API --> S3
  Worker --> PG
  Worker --> Redis
  Worker -.->|"best-effort purge"| CDN
  CDN -->|"cache miss only"| API
  API -->|"pointer / manifest reads"| PG
  Loader -->|"live pointer + manifest"| CDN
  Loader --> Shadow
  Loader -->|"creates"| Frame
  Frame -->|"sandbox shell"| SandboxHost
  Frame -->|"manifest fetch (CORS)"| CDN
  Shadow -->|"img / media"| AssetEdge
  Frame -->|"img / media"| AssetEdge
  SDK -.->|"bundled from"| Renderers
  API -.->|"resolves types at publish"| Registry
  SDK -.->|"compiled to"| Static
  Static -.->|"uploaded before deploy"| CDN
```

Reading the diagram:

- Everything left of the CDN is private. Nothing under `/v1/workspaces/...` is reachable
  anonymously, and the delivery path never uses session cookies.
- The CDN hostname serves both static SDK artifacts (`/sdk/...`) and origin-backed public
  read routes (`/p/{publicId}/live` and `/m/{deliveryId}/v/.../manifest.json`). The
  delivery origin is the modular-monolith API
  behind the CDN; there is no separate microservice.
- The sandbox frame shell is served from a different origin than both the dashboard and
  the API; in production the preview shell, preview manifest host, and frame host MUST
  each use registrable domain(s) separate from the dashboard/API to avoid any same-site
  cookie interaction (see §6.4, §10.4, and acceptance condition C-07).
- Registry and renderer code reach production only through the reviewed build pipeline.
  Nothing a user or model produces is ever deployed as code.

### 6.3 Trust boundaries

| ID | Boundary | What crosses it | Controls |
|---|---|---|---|
| B1 | Browser ↔ admin API | Session cookie, CSRF token, DTOs, config JSON, idempotency key | HTTPS, HTTP-only SameSite cookies, CSRF protection on mutations, DTO validation, workspace membership guards, size/depth limits, rate limits |
| B2 | API ↔ data tier | SQL, cache keys, object keys | Private network, least-privilege credentials, parameterized queries via Prisma, workspace-scoped queries, no secrets in logs |
| B3 | Public internet ↔ CDN/origin delivery | Public reads only | GET-only routes, no cookies, validated `publicId`/`deliveryId` formats before lookup, edge caching/WAF/rate limits, no reflection into cache keys, error responses `no-store` |
| B4 | Host page ↔ loader/runtime | Pointer/manifest JSON, trusted JS bundles, host DOM | SRI on bundles loaded via injected `<script integrity crossorigin="anonymous">` (never dynamic `import()`), HTTPS, manifest hash verification, `manifestVersion` negotiation, no config-as-code, Shadow DOM style isolation, strict DOM APIs + sanitizer |
| B5 | Host page ↔ sandboxed iframe | Production: public init, lifecycle/size messages. Preview only: one ephemeral single-manifest capability URL. | `sandbox="allow-scripts"` baseline without `allow-same-origin`; per-mount nonce; `event.source` identity plus `event.origin === "null"` for opaque frames; strict schema, 1 KiB message cap, ranges, rate limits; preview variant restricts `frame-ancestors` to the preview origin. No session cookie, bearer token, admin credential, or production private data ever enters the frame; the preview capability URL is the only capability a preview frame receives. |
| B6 | Build pipeline ↔ CDN/storage | Loader, renderer bundles, type metadata | Reviewed CI only, immutable content-hashed filenames, SRI manifest, deploy assets before API emits references, least-privilege upload credentials |
| B7 | Workspace ↔ workspace | Every admin request and public ID | Server-side membership resolution, composite keys, 404 for unauthorized resources, per-workspace public IDs, cross-tenant denial tests |
| B8 | API ↔ AI service | Minimal schema + user content for generation | Local model adapter only, bounded input/output, output validated against exact schema, human approval required, no publish credentials in AI service |

### 6.4 Request, identity, and hostname topology

Hostnames below use the reserved `.example` TLD; production names are configuration, not
hardcoded constants. The names illustrate the local/development topology; in production,
the preview shell, preview manifest host, and frame host MUST each use registrable
domain(s) separate from the dashboard/API domains (for example
`widgetforge-preview.example` and `widgetforge-sandbox.example`). Sharing one registrable
domain with the dashboard/API in production violates acceptance condition C-07.

| Origin (proposed) | Serves | Cookies/auth | Notes |
|---|---|---|---|
| `app.widgetforge.example` | Dashboard UI | Session cookie (HTTP-only, `Secure`, `SameSite=Lax`), CSRF token | Calls API with credentials; never serves public manifests |
| `api.widgetforge.example` | `/v1` admin API, preview session/manifest endpoints | Session cookie + CSRF for admin mutations; preview `Authorization: Bearer <preview-token>` on `GET /v1/preview/manifest` only | Credentialed CORS allowlist is the dashboard origin only. Preview origin is allowed only on preview routes with `credentials: "omit"` and no `Access-Control-Allow-Credentials`; admin routes reject any request whose `Origin` is the preview or frame origin, regardless of CORS |
| `cdn.widgetforge.example` | `/sdk/...` static loader/runtime bundles; `/p/...` live pointer; `/m/...` immutable manifest | None; never sets cookies | `Access-Control-Allow-Origin: *` on all public GETs, required for SRI-loaded scripts (`crossorigin="anonymous"`); CDN cache key is path only |
| `assets.widgetforge.example` | Published public assets (`/a/{assetId}/{sha256}/...`) | None | Separate cookie-less domain; `Content-Disposition` inline for safe images, `nosniff`, long immutable cache |
| `preview.widgetforge.example` | Static preview shell | None; reads short-lived preview token from the URL fragment only | **Production MUST** use a separate registrable domain (for example `widgetforge-preview.example`); subdomain-only is acceptable only in local development. Excluded from every credentialed CORS allowlist. Sends token in `Authorization` header to `GET /v1/preview/manifest` with `credentials: "omit"`; `no-store`, `Referrer-Policy: no-referrer`; CSP includes `frame-src <frame-origin>`; embeds runtime exactly as production |
| `preview-manifest.widgetforge.example` | Ephemeral preview manifest capability (`/v/{previewSecret}/manifest.json`) | None; unauthenticated possession-based capability | **Production MUST** use a separate registrable domain; cookie-less host in all environments. `Access-Control-Allow-Origin: *`, `credentials: omit`, `no-store`, ≤ 10 min TTL, rate-limited, exposes only the single previewed draft manifest; access-log redaction mandatory |
| `frame.widgetforge.example` (or `widgetforge-sandbox.example`) | Static sandbox frame shell (production and preview variants) | None; sandboxed frame has opaque origin | **Production MUST** use a separate registrable domain; never the dashboard or API origin. Production shell: `frame-ancestors *`. Preview variant: `frame-ancestors <preview-origin>` and adds only the preview manifest host to `connect-src` |

### 6.5 Runtime and registry model

The registry in `packages/widget-core` is the central trusted authority [Confirmed]. A
registry entry declares:

- stable `typeId` (for example `faq`), display name/description/icon, category;
- registry `typeVersion` (semver of the type implementation/metadata);
- ordered config `schemaVersion` integers, each with a strict schema and editor metadata;
- registered pure migration functions `vN → vN+1`;
- `runtimeMode`: `"shadow-dom"` (default) or `"sandboxed-iframe"`;
- renderer/build entry mapping resolved at build time to a content-hashed JS bundle URL
  and SRI hash;
- allowed embed capabilities (sandbox tokens, Permissions-Policy features) for iframe
  types, reviewed by security;
- defaults and content limits (text lengths, item counts).

At publish time the API resolves the current registry entry for the widget's `typeId`
and snapshots the resolved identity into the immutable version and manifest:
`typeId`, `typeVersion`, `schemaVersion`, `runtimeMode`, manifest format version, and the
renderer bundle URL + SRI hash. After publish, the runtime follows the manifest, not the
latest registry default. If the registry later changes a type's runtime mode, already
published versions keep rendering under the mode they were published with, and new
publishes use the new mode. The manifest's runtime block is output, never input: no API
request, config field, URL parameter, or `data-` attribute can select or alter it.

Built-in trusted types default to Shadow DOM. A type is placed in iframe mode only by a
registry change with security review; user content never chooses the mode. Custom HTML
widget types (if introduced) render sanitized markup in the iframe mode and still accept
no user JavaScript through configuration.

### 6.6 Preview equals production

Preview and production share the same pipeline through the manifest contract:

1. The API validates the draft revision or proposed config with the same validator and
   normalizer used by publish, resolving the registry entry and runtime mode
   server-side.
2. The API mints a preview session (random 256-bit token, Redis TTL 10 minutes) and
   returns a preview URL carrying the token in the URL fragment. The preview shell
   (separate origin) reads the fragment and requests an ephemeral manifest in the same
   `manifestVersion` shape from the API at `GET /v1/preview/manifest` using
   `Authorization: Bearer <token>` with `credentials: "omit"` (`Cache-Control: no-store`;
   CORS answers the preview origin explicitly, without `Access-Control-Allow-Credentials`;
   the preview origin is never in the credentialed allowlist used by admin routes).
3. For Shadow DOM types the preview shell mounts the same CDN-hosted loader/runtime bundle
   and SRI-protected type bundle inside the preview origin. For iframe-mode types the API
   response also contains a `previewManifestUrl`: an ephemeral, unauthenticated,
   unguessable, read-only capability URL on the cookie-less preview manifest host
   (`https://preview-manifest.widgetforge.example/v/{previewSecret}/manifest.json`,
   ≤ 10 minute TTL, `no-store`, `Access-Control-Allow-Origin: *`). The preview shell
   creates the preview variant of the sandboxed frame shell (`sandbox="allow-scripts"`,
   no `allow-same-origin`) and passes only that URL + hash in `wf:init`; the opaque-origin
   frame fetches it with `credentials: "omit"` (`Origin: null` is permitted by the CORS
   header) and renders with the same runtime bundle under the preview frame CSP
   (`connect-src` limited to the preview manifest host and CDN; `frame-ancestors`
   restricted to the preview origin). The preview manifest uses the same required
   manifest fields plus `version: 0` and `ephemeral: true`; it is accepted only by the
   preview shell/frame variants, never by the production loader path.
4. The preview shell is isolated from the dashboard so renderer CSS/DOM bugs cannot
   affect the authoring UI. Its CSP is explicit:
   `default-src 'none'; script-src 'self' https://cdn.widgetforge.example; connect-src
   https://api.widgetforge.example; frame-src https://frame.widgetforge.example;
   img-src https://assets.widgetforge.example data:; style-src 'self'; base-uri 'none';
   form-action 'none'` (hostnames per the configured environment), with
   `Referrer-Policy: no-referrer`; the dashboard's CSP includes
   `frame-src https://preview.widgetforge.example`. It never holds the dashboard session
   cookie, never calls admin API routes, and its origin is excluded from credentialed
   CORS, so runtime or renderer code executing there cannot ride the user's session. In
   production the preview shell, preview manifest host, and frame host are on separate
   registrable domains from the dashboard and API (MUST, §6.4).

Preview tokens are minted only for an authenticated Editor+ member of the workspace.
After minting, an opaque preview token (or preview manifest capability URL) is a
possession-based, read-only, short-lived capability that expires automatically and
cannot publish or read anything beyond the one previewed manifest. Unsaved proposals
(including AI output) can be previewed through the same endpoint by submitting a config
object; nothing is persisted as a version or draft until the editor explicitly saves and
later publishes.

---

## 7. Key flows

### 7.1 Publish flow (synchronous, atomic)

```mermaid
sequenceDiagram
  autonumber
  actor Editor
  participant Web as Dashboard
  participant API as PublishingModule
  participant Reg as Trusted registry
  participant DB as PostgreSQL
  participant Out as Outbox worker
  participant CDN as CDN
  Editor->>Web: Confirm publish
  Web->>API: POST /v1/workspaces/{ws}/widgets/{id}/publish
  Note over Web,API: Idempotency-Key header, body draftRevision + expectedLiveVersion? + optional note
  API->>API: AuthN, membership + publish permission, CSRF, rate limit
  API->>DB: Fast-path read of committed idempotency record (workspace + principal + fingerprint), replay if found
  API->>DB: BEGIN, SELECT widget + draft FOR UPDATE
  API->>DB: Reserve idempotency key for request fingerprint, on concurrent duplicate wait then replay committed result
  API->>API: Check draftRevision and expectedLiveVersion (412 on drift), resolve registry, migrate draft if needed
  API->>API: Strict schema validation, content rules, URL/asset checks, normalize config
  API->>API: Build candidate manifest, contentDigest, manifestHash
  alt Same contentDigest as live version
    API->>DB: UPDATE draft to canonical config, revision + 1, INSERT audit, store idempotency response, COMMIT
    API-->>Web: 200 changed=false, live version unchanged, new draftRevision (no version, no outbox)
  else Changed or first publish
    API->>API: versionNumber = latestVersionNumber + 1
    API->>DB: INSERT immutable WidgetVersion, version assets, audit, outbox
    API->>DB: UPDATE Widget live pointer + latestVersionNumber
    API->>DB: UPDATE Draft to canonical config, base version, revision + 1
    API->>DB: Store idempotency response, COMMIT
    API-->>Web: 201 version, live pointer, new draftRevision
    API-)Out: Enqueue outbox effects after commit (best effort)
    Out->>CDN: Purge live pointer URL, retry with backoff
    Out->>DB: Mark outbox event processed
  end
```

Validation and normalization steps at publish (each failure aborts before any write and
returns a typed error with field paths where applicable):

1. **Authorization and limits.** Editor+ membership in the workspace, CSRF, per-user and
   per-workspace rate limits, request body within 512 KiB.
2. **Draft and live-pointer preconditions.** Under the widget row lock, the draft's
   current `revision` must equal the request's `draftRevision`; otherwise `412
   DRAFT_REVISION_MISMATCH`. If the request supplies `expectedLiveVersion` (the dashboard
   always does; treated as required for the UI flow), it must equal the current
   `publishedVersionNumber` (null for never-published/unpublished) or the request fails
   with `412 LIVE_VERSION_MISMATCH` and no writes. This is compare-and-set on the live
   pointer: it prevents a publish that began before an admin rollback from silently
   overriding that rollback when it commits later, and vice versa. The widget is not
   deleted.
3. **Registry resolution.** `typeId` exists and is enabled. A disabled or removed type
   returns `422 WIDGET_TYPE_UNAVAILABLE`. The draft's `schemaVersion` is migrated forward
   through the registered chain if the registry has advanced; migration failure returns
   `422 DRAFT_MIGRATION_FAILED` with the failing step and safe diagnostics, writes
   nothing, and leaves the draft blocked until repaired via PUT or restored from a
   version.
4. **Strict schema validation.** Validate against the exact current schema: required
   fields, types, enums, lengths, item counts, unknown fields rejected, rich-text fields
   sanitized against the allowlist, URLs restricted to `https` (and `mailto` where the
   schema allows) with no credentials or non-public hosts, color/number ranges, asset
   references structurally valid.
5. **Assets.** Every referenced asset must exist, be active (`deletedAt IS NULL`),
   belong to the workspace, be scan-clean, and be of an allowed media kind. External
   image URLs are not embeddable in v1 (link
   fields may point externally); this keeps manifests self-contained and avoids hotlink
   and mixed-content failures. The API locks the referenced asset rows for share
   (`SELECT … FOR KEY SHARE`) in the publish transaction, then snapshots the asset IDs
   with the version's `workspaceId` into `WidgetVersionAsset`. Composite foreign keys
   `(workspaceId, assetId)` → `Asset(workspaceId, id)` and `(workspaceId, versionId)` →
   `WidgetVersion(workspaceId, id)` make cross-workspace pinning impossible at the
   database level; asset garbage collection locks the asset row and re-checks pins
   before deleting it (§8.2).
6. **Normalization.** Apply defaults, normalize Unicode text, trim/limit content, resolve
   asset references to immutable absolute asset URLs, and produce a canonical config
   object. Normalization is deterministic and shared with preview.
7. **Manifest and hashes.** Resolve registry metadata (runtime mode, type version,
   schema version, bundle URL + integrity) and construct the canonical manifest bytes
   (JCS). `manifestHash = "sha256:" + hex(SHA-256(manifest bytes))`. Separately compute
   `contentDigest = "sha256:" + hex(SHA-256(JCS(manifest with only "version" and
   "publishedAt" removed)))`. It therefore covers every pinned input — `manifestVersion`,
   `deliveryId`, `type.id`, `type.version`, `type.schemaVersion`, `runtime.mode`,
   `runtime.bundle`, `runtime.integrity`, `locale`, and the normalized `config`.
   Mutable embed policy (`allowedDomains`) is delivered in the pointer and excluded.
   If any pinned input changes (for example a registry bundle remap with a new URL/SRI
   or type version), the digest differs and a new version is created. If the widget has a
   live version with the same `contentDigest`, no version is allocated; the draft is
   still canonicalized with a revision increment, a `widget.publish_noop` audit record and
   the idempotency response are written in the same transaction (no outbox event, since
   the public pointer does not change), and the response is `200 changed=false` with the
   new `draftRevision`.
8. **Allocation and transaction.** Under the widget row lock, allocate
   `latestVersionNumber + 1`, insert the immutable version, pin assets, move the live
   pointer, update the draft to the canonical normalized config (so the draft is not
   "dirty" the instant it is published), increment the draft revision, insert the audit
   event and outbox event, and store the idempotency response. Commit.

Post-commit effects are asynchronous and idempotent. If the API crashes after commit but
before enqueueing, a sweeper claims unprocessed outbox rows; the publish is already
durable. If the CDN purge fails, the pointer TTL bounds staleness and the event retries.

### 7.2 Draft editing and autosave

- `GET .../draft` is a **pure read** and never writes or bumps the revision. It loads the
  stored draft and, when the registry has advanced, applies the migration chain in
  memory to return a current-schema editing view with `migrationPending: true`, the
  stored `revision`, the stored schema version, validation report, and (when valid)
  whether the normalized `contentDigest` differs from the live version. If the in-memory
  migration fails, it returns the stored config/schema with a typed `migrationError` and
  no write. Viewers, browser prefetch, or monitoring can therefore never invalidate an
  active editor's revision.
- `PUT .../draft` with `If-Match: "<revision>"` locks the widget/draft row, compares the
  stored revision, and replaces the whole config with the submitted config interpreted
  at the type's **current** schema (editors always edit the migrated view). If the
  stored draft was at an older schema, the server migrates it in memory only to account
  for the overwrite — the submitted config wins — and persists the result with
  `schemaVersion = current` and one revision increment. An explicit PUT can therefore
  recover a draft whose old-schema migration fails. The server enforces structural
  bounds (JSON object, canonical size ≤ 256 KiB, depth ≤ 16, body limit), stores the
  submitted config if bounds pass, and returns a schema validation report (`valid`,
  `errors[]` with JSON-path-like field paths, `warnings[]`). Invalid configs are saved
  with `validation.valid=false`; this is what lets an editor close the tab mid-edit
  without losing work. A mismatched revision returns `412 DRAFT_REVISION_MISMATCH` with
  the current revision and no write. If the registry advanced while an editor tab was
  open, the PUT is still stored and validated against the current schema; the returned
  validation report reveals drift and the editor prompts for a reload/merge.
- Autosave is a client debounce (e.g. 1–2 s after an edit) issuing full-replacement
  saves; the editor serializes saves per widget and merges conflict responses by asking
  the user to reload or overwrite explicitly. No partial JSON-patch semantics in v1.
- Draft reads/writes never touch published versions or the live pointer.

### 7.3 Public embed load

```mermaid
sequenceDiagram
  autonumber
  participant Page as Host page loader
  participant CDN as CDN edge
  participant DLV as Delivery origin
  participant DB as PostgreSQL / Redis
  participant Frame as Sandboxed iframe
  Page->>Page: Discover [data-widgetforge], skip mounted nodes, observe near-viewport
  Page->>CDN: GET /p/{publicId}/live
  alt Edge miss
    CDN->>DLV: GET live pointer
    DLV->>DB: Read live version by publicId
    DLV-->>CDN: 200 pointer, ETag, purge tag (browser max-age=30, edge CDN-Cache-Control)
  end
  CDN-->>Page: Pointer JSON (manifestUrl, manifestHash, runtimeMode hint, allowedDomains)
  Page->>Page: Validate pointer shape and allowedDomains (soft, from pointer)
  alt runtimeMode = shadow-dom
    Page->>CDN: GET immutable manifest URL
    CDN-->>Page: Manifest JSON, max-age=31536000 immutable
    Page->>Page: Verify manifestHash and manifestVersion
    Page->>Page: Load type bundle via SRI script element, mount renderer in open Shadow DOM
  else runtimeMode = sandboxed-iframe
    Page->>Frame: Create iframe sandbox=allow-scripts, referrerpolicy=no-referrer, load shell
    Frame-->>Page: wf:ready (origin null, event.source verified)
    Page->>Frame: wf:init with nonce, manifestUrl, manifestHash, parentOrigin (targetOrigin *)
    Frame->>CDN: GET immutable manifest (CORS)
    Frame->>Frame: Verify hash, verify bundle SRI/CSP, render
    Frame-->>Page: wf:resize nonce + height (targetOrigin = parentOrigin)
    Page->>Page: Validate source, nonce, type, range, rate, then apply height
  end
```

Loader behavior contract (normative for FR-08/FR-18):

- **Install snippet** (rendered in dashboard, copyable):
  ```html
  <div data-widgetforge="wf_WF7Q2M2KX4TDALP3V6N5R7S2T4"></div>
  <script async src="https://cdn.widgetforge.example/sdk/v1/loader.js" crossorigin="anonymous"></script>
  ```
  The script tag may appear once per page with many `[data-widgetforge]` containers.
  Loader exposes `window.WidgetForge = { version, scan(root?), mount(element), unmount(element) }`.
  It installs itself idempotently under a global symbol and a per-element `WeakMap`, so
  duplicate script tags or repeated `scan()` calls never double-mount.
- **Discovery and lifecycle.** On first load the loader scans the document (and observes
  DOM mutations in an opt-in mode or when the host calls `scan()` after SPA navigation).
  Elements are lazily mounted when within 300 px of the viewport via
  `IntersectionObserver`; environments without it mount immediately. State is exposed as
  `data-wf-state="loading|ready|error|unavailable"` on the container; renderer lifecycle
  is `mount(container, manifest) → destroy()`.
- **Fetch budgets and retries.** Pointer fetch: 3 s timeout, response size cap 4 KiB,
  JSON content-type check, one retry with jittered backoff for network/5xx/429 (honoring
  `Retry-After` up to a cap). `404`/`410` are terminal (`unavailable`, no retry).
  Manifest fetch (or iframe-side fetch): 5 s timeout, size cap 320 KiB; on network/5xx
  one retry; on hash mismatch or malformed JSON, one pointer refetch to recover from a
  stale pointer, then terminal error. `manifestVersion` greater than the loader's
  supported major is terminal (`error`) without retry. All fetches use
  `AbortController`; credentials are omitted (`credentials: "omit"`, `referrerPolicy:
  "no-referrer"` for manifest fetches).
- **Embed-domain policy.** Immediately after validating the pointer and before fetching
  the manifest, the loader applies the pointer's `allowedDomains` (soft check, §10.6) and
  stops with terminal `DOMAIN_NOT_ALLOWED` when no host matches. The embedding host is
  the current document's `window.location.hostname` (the page running the loader); if the
  loader runs inside a nested frame, the ancestor chain from `location.ancestorOrigins`
  (where supported) is checked as well. `document.referrer` is **not** used as the page's
  own identity because it describes the previous navigation, not the embedding page.
  Preview shells bypass the public domain policy. A policy change needs only a pointer
  refresh, never a new version.
- **Rendering and bundle integrity.** Renderer bundles are classic scripts delivered from
  the trusted CDN and loaded by injecting a `<script src="…" integrity="sha384-…"
  crossorigin="anonymous">` element into the host document (or frame document), then
  waiting for the bundle to register its type renderer with the runtime (registrations
  are keyed by type ID + type version + bundle hash, deduplicating loads across
  instances); each mount then receives a per-instance context and token. Dynamic
  `import()` accepts no integrity metadata and is never used for manifest-referenced
  code. Browsers enforce SRI on the script element; a tampered or unavailable bundle does
  not execute and the instance ends in terminal `BUNDLE_FAILED`. Shadow DOM types create
  an open shadow root, adopt scoped stylesheets
  (no global styles injected into the host document), and render only via text nodes and
  vetted DOM APIs. Iframe types are created as described in §10.4. Before a manifest is
  validated, the container's existing children are left untouched as fallback content.
  After a successful mount, light-DOM fallback is not displayed; on a later render error
  the runtime tears down its subtree and projects the original children through a
  fallback `<slot>` so host fallback remains available.
- **Failure isolation.** Renderer exceptions are caught per instance; one widget's
  failure never prevents others from mounting. Errors set `data-wf-state="error"`,
  dispatch a `widgetforge:error` `CustomEvent` with a safe code (no stack traces, no
  config), and never throw uncaught into the host page.
- **Teardown.** `unmount` aborts in-flight fetches, disconnects observers, clears timers
  and listeners, destroys the renderer, and removes the iframe or shadow content. SPA
  hosts call `unmount` before removing a container; the loader also cleans up via a
  `pagehide`/removal path where feasible.
- **Accessibility.** Iframes always have a non-empty `title` derived from the type
  display name and sanitized widget title. Renderers produce semantic markup, manage
  focus within their own boundary, respect `prefers-reduced-motion`, and do not steal
  focus on mount. Loading does not reserve unbounded height; resizing is announced by
  layout, not sound or motion.
- **Multiple instances and CSS isolation.** Each element gets its own instance state and
  renderer; no global CSS selectors, globals on `window` other than `WidgetForge`, or
  shared mutable renderer state. Shadow DOM isolates styles only, not JavaScript or
  network access; it is not treated as a security boundary.

### 7.4 Rollback flow

```mermaid
sequenceDiagram
  autonumber
  actor Admin
  participant Web as Dashboard
  participant API as PublishingModule
  participant DB as PostgreSQL
  participant Out as Outbox worker
  participant CDN as CDN
  Admin->>Web: Choose version 3, confirm rollback with reason
  Web->>API: POST /v1/workspaces/{ws}/widgets/{id}/rollback
  Note over Web,API: Idempotency-Key, body toVersion=3, expectedLiveVersion?
  API->>API: AuthN, admin permission, CSRF, rate limit
  API->>DB: BEGIN, lock widget row
  API->>API: Version 3 belongs to widget, supported by registry/runtime, draft untouched
  API->>DB: UPDATE live pointer = 3, INSERT audit + outbox, COMMIT
  API-->>Web: 200 live version 3, draft revision unchanged
  API-)Out: purge live pointer URL (best effort)
  Out->>CDN: Purge pointer URL and mark processed
  Note over CDN: Without purge, edge staleness bounded by 60 s TTL,<br/>browser staleness after edge update bounded by 30 s
```

Semantics and invariants:

- Rollback updates only `publishedVersionNumber` (and audit/outbox). It does not create a
  version, change `latestVersionNumber`, mutate any version, or modify the draft.
- `latestVersionNumber` stays at the highest number ever allocated. If v5 was live,
  rollback moves live to v3, and the next publish creates v6. Version numbers are never
  reused.
- Live-pointer compare-and-set: the dashboard always sends `expectedLiveVersion`. If it
  is supplied and does not equal the current live version (null counts as a value), the
  request fails with `412 LIVE_VERSION_MISMATCH` and no writes. The check runs under the
  widget row lock after acquiring it, so it closes the race in which a publish commits
  after an admin's rollback confirmation was prepared. A publish and a rollback that
  both omit `expectedLiveVersion` are still serialized by the row lock, but last-commit
  wins is visible in both responses and audit; non-dashboard API clients SHOULD send it.
- If the requested `toVersion` is already live, rollback is a `200 changed=false` no-op
  (still idempotent under retry). A no-op stores its idempotency response, writes no
  outbox event, and does not increment the draft revision.
- The version's pinned runtime metadata must still be renderable: its type bundle must be
  deployed and its schema version retained in the runtime. If not, return `422
  VERSION_NOT_SUPPORTED` rather than leaving a broken live widget.
- The draft remains as-is. The dashboard clearly shows "Live v3 · Draft based on v5" and
  offers two explicit actions: **Publish draft as v6** (new version, uses draft content)
  and **Restore v3 into draft** (replaces draft with v3's config migrated forward; needs
  draft revision precondition and confirmation). Neither happens implicitly.

### 7.5 Unpublish, delete, restore, and public-ID rotation

| Operation | Effect on live pointer | Effect on versions/draft | Public behavior | Notes |
|---|---|---|---|---|
| Unpublish (Admin) | Set pointer to `NULL`; transaction + audit + outbox | Versions and draft untouched; `latestVersionNumber` unchanged | Origin returns `404 WIDGET_NOT_AVAILABLE` with `no-store`; edge/browser stale bounded by pointer TTLs | Re-publishing creates `latestVersionNumber + 1`; unpublishing an unpublished widget is a no-op |
| Soft delete (Admin) | Set pointer to `NULL` and `deletedAt`; transaction + audit + outbox | Hidden from default lists; restorable during 30-day grace | Same as unpublish immediately at origin | Draft/version endpoints return `404` to non-purge callers; restore clears `deletedAt` but does not restore the pointer — an explicit publish or rollback is required |
| Hard purge (worker after grace) | Row, `publicId`, and `deliveryId` removed | Locks the widget row, re-checks `deletedAt` and grace expiry, then deletes pins → versions → draft → widget; assets are collected only by the asset GC after it locks each asset row and re-checks remaining pins | `404` | Row lock serializes purge against restore; a restore that commits first cancels the purge |
| Rotate public ID (Admin) | New 128-bit random `publicId` (`wf_…`); old `publicId` no longer resolves; immutable `deliveryId` (`wd_…`) unchanged | Versions, draft, manifest URLs, and manifest bytes untouched | Old snippets get `404` at origin immediately and at edge after pointer purge/TTL; a browser still holding a cached old pointer may keep rendering its existing manifest URL until the 30 s browser pointer TTL expires; new snippet works immediately; existing immutable manifest URLs keep working | Outbox purges old and new pointer URLs; idempotent per key; clients must copy the new snippet; cannot rotate an already-deleted widget |

### 7.6 Preview flow

1. Editor saves the draft, or holds a proposed valid config (for example from the AI
   assistant) in memory.
2. Dashboard calls `POST /v1/workspaces/{ws}/widgets/{id}/preview-sessions` with either
   `{ draftRevision }` or `{ config }` (not both). When `draftRevision` is supplied it
   must equal the current draft revision (otherwise `412 DRAFT_REVISION_MISMATCH`), so
   preview never renders a different saved draft than the editor is showing. Permission:
   Editor+.
3. API runs the same registry resolution, bounds checks, strict validation, and
   normalization as publish, and resolves runtime mode, type bundle URL + SRI from the
   registry. Invalid input returns `422 WIDGET_CONFIG_INVALID` with field errors — this
   is the same payload the editor already renders.
4. API stores an ephemeral canonical manifest in the same `manifestVersion` shape
   (all required manifest fields, `version: 0`, `ephemeral: true`, session creation time
   as `publishedAt`, no `contentDigest` semantics) in Redis for 10 minutes under a
   per-user quota, then returns
   `{ previewUrl: "https://preview.widgetforge.example/#<token>", expiresAt }`. The
   session token never appears in a path, query string, log line, or referrer. The
   preview manifest envelope is a Phase 0 contract with its own JSON schema; only the
   preview shell and preview frame variant accept it.
5. The preview shell loads inside a dedicated dashboard iframe, reads the fragment, and
   calls `GET /v1/preview/manifest` on the API origin with `Authorization: Bearer
   <token>`, `credentials: "omit"`, no cookies, `no-store`, and rate limiting; the API
   allows only the preview origin on this route and never returns
   `Access-Control-Allow-Credentials`. The response contains the ephemeral manifest and,
   for iframe-mode types only, `previewManifestUrl` + `previewManifestHash`: a capability
   URL on the preview manifest host (random 256-bit secret, Redis TTL 10 minutes,
   `no-store`, `Access-Control-Allow-Origin: *`, GET only, rate-limited) plus the SHA-256
   of its exact manifest bytes.
6. Shadow DOM types render via the same loader/runtime and SRI-protected type bundle as
   production. Iframe-mode types render in the preview variant of the sandboxed frame
   shell: the shell passes `previewManifestUrl` + hash in `wf:init`; the opaque-origin
   frame fetches that URL with `credentials: "omit"` and no bearer token. The preview
   frame variant's CSP restricts `frame-ancestors` to the preview origin and allows only
   the preview manifest host plus the CDN/asset origins; `preview: true` is accepted only
   by this variant. The capability URL is not a session or preview token and grants only
   that one manifest until expiry; its secret is redacted from access logs (the preview
   manifest host logs a hashed prefix or no path) and never appears in telemetry. The
   frame never receives a session cookie, bearer token, or access to admin APIs. A
   preview capability stops working immediately at Redis TTL expiry (404 `no-store`),
   and possession of the URL by anyone until then is equivalent to having the previewed
   draft content.
7. Preview session tokens and preview manifest capabilities are single-purpose,
   read-only, possession-based capabilities that expire after 10 minutes; minting is
   rate-limited. Previewing an unsaved proposal is ephemeral and cannot affect the saved
   draft or live version. Preview never writes to PostgreSQL and never calls publish.

### 7.7 Draft schema migration flow

- Registry schema versions are integers per type; migrations are pure, deterministic,
  registered functions `vN → vN+1` in `packages/widget-core`, tested against fixtures.
- `GET draft` applies pending migrations **in memory only** and returns the current-schema
  view plus `migrationPending`; it never writes, never bumps `revision`, and never emits
  an audit event. Stored migration is deferred to write paths under the draft row lock:
  - `PUT draft` replaces the stored value with the submitted current-schema config at
    `schemaVersion = current` (one revision increment).
  - `POST publish` migrates the stored draft in memory as part of its transaction and
    persists the canonical migrated result with the publish's single revision increment;
    the publish audit metadata notes the schema transition if one occurred.
  - `POST preview-sessions { draftRevision }` migrates in memory only and does not write.
  - `POST versions/{version}/restore-draft` stores the restored version's config after
    migrating it forward to the current schema (one revision increment).
- Published versions keep their original `schemaVersion` and canonical manifest forever.
  The runtime applies the same migration chain in memory at render time when it
  receives an older schema version, then validates. Migrations must preserve meaning;
  visual/semantic changes require a new schema version plus snapshot tests, never a
  silent in-place rewrite of a published manifest.
- Migration failure (a bug or an unexpected shape) never partially writes: `GET draft`
  reports `migrationError`, publish and draft-based preview are blocked with
  `DRAFT_MIGRATION_FAILED`, and the user can either overwrite the draft with a
  current-schema config via PUT or restore a published version into the draft (if that
  version's own migration chain succeeds). No read path writes partial state.

### 7.8 Failure flows summary

| Failure | User-visible result | System behavior |
|---|---|---|
| Validation error at publish | `422 WIDGET_CONFIG_INVALID` with field paths; editor focuses error summary | No writes; draft revision unchanged |
| Registry type disabled mid-edit | `422 WIDGET_TYPE_UNAVAILABLE` | Publish/preview blocked; existing live versions remain served unless operator removes a live type (see runbook §11.5) |
| Draft revision conflict | `412 DRAFT_REVISION_MISMATCH` | No writes; client reloads draft |
| Concurrent publish/rollback on same widget | With `expectedLiveVersion`, the stale operation returns `412 LIVE_VERSION_MISMATCH`; without it, last commit wins and both responses report the live version they produced | Widget row lock serializes pointer changes; unique `(widgetId, versionNumber)` backs allocation |
| Publish readies while admin rolls back | Publish returns `412 LIVE_VERSION_MISMATCH` (or rollback returns it if publish committed first); no silent overwrite | Compare-and-set under the widget row lock plus audit of the winning pointer change |
| Duplicate publish retry | Same response replayed from idempotency record | No second version created; body hash mismatch returns `409 IDEMPOTENCY_CONFLICT` |
| Process crash after commit before enqueue | Publish succeeded | Outbox sweeper picks up unprocessed event and performs purge |
| CDN purge fails or is slow | Publish/rollback still succeeded | Retries with backoff; pointer TTL bounds staleness; alert on repeated failure |
| Redis unavailable | Admin reads may be slower; public reads fall back to Postgres | Delivery reads Postgres directly; rate limiter degrades per policy (§11.3) |
| Origin 5xx while edge holds cached pointer | Visitors keep seeing prior pointer for `stale-if-error` window | CDN serves stale; manifest immutable fetch still works; alert fires |
| Pointer references missing manifest (hash mismatch) | Loader shows error state after one pointer refetch | Indicates corruption/stale cache; alert on client error rate |
| Asset scan not complete at publish | `422 ASSET_NOT_PUBLISHABLE` naming asset | Drafts can reference pending assets, but publish requires clean assets |
| Widget unpublished/deleted while page open | Existing mounted widgets continue until reload/unmount; new loads show fallback | Loader terminal `unavailable` state; never retries a 404 loop |

---

## 8. Domain and data model

### 8.1 Entity relationships

```mermaid
erDiagram
    User ||--o{ Membership : holds
    Workspace ||--o{ Membership : includes
    Workspace ||--o{ Widget : owns
    Workspace ||--o{ Asset : owns
    Workspace ||--o{ AuditLog : records
    Workspace ||--o{ IdempotencyKey : scopes
    Widget ||--|| WidgetDraft : "has one draft"
    Widget ||--o{ WidgetVersion : "has versions"
    Widget ||--o{ WidgetVersion : "live pointer selects one"
    Widget ||--o{ OutboxEvent : emits
    WidgetVersion ||--o{ WidgetVersionAsset : pins
    Asset ||--o{ WidgetVersionAsset : referenced_by
```

Identity (`User`, `Membership`) is owned by the identity module; only what publishing
needs is shown. `OutboxEvent` references the aggregate by type and ID rather than a
foreign key so it can cover multiple aggregates.

### 8.2 Entities

All primary keys are UUIDs generated application-side with UUIDv7 (time-ordered) or
database defaults; all timestamps are `timestamptz` stored in UTC. Each widget has two
separate 128-bit cryptographically random, uppercase Base32 identifiers (26 chars after
the prefix, validated by `^wf_[A-Z2-7]{26}$` and `^wd_[A-Z2-7]{26}$` before any lookup;
neither is sequential and neither is a secret):

- `publicId` (`wf_…`) — the rotatable embed locator used in install snippets and the
  live-pointer URL. Rotation replaces it; the old value stops resolving at origin.
- `deliveryId` (`wd_…`) — an immutable delivery identifier used in immutable manifest
  URLs and inside the manifest body. It never changes, so rotating `publicId` never
  invalidates or rewrites already-published manifests or their cached URLs.

**Workspace** — tenant boundary. `id`, `name`, `createdAt`, `updatedAt`.
Owned identity/membership records reference it. Every publishing query is scoped through
membership to a workspace.

**Widget** — logical widget and its live pointer.

| Column | Type | Constraints / notes |
|---|---|---|
| `id` | uuid | PK |
| `workspaceId` | uuid | FK → Workspace, `ON DELETE RESTRICT`; not null |
| `name` | varchar(120) | Not null; trimmed; display only, duplicates allowed |
| `typeId` | varchar(64) | Registry type ID at creation; immutable (type changes are a future feature: create a new widget) |
| `publicId` | varchar(40) | Not null, unique; rotatable embed locator (`wf_` + 26 Base32 chars); regenerated on rotation |
| `deliveryId` | varchar(40) | Not null, unique; immutable delivery identifier (`wd_` + 26 Base32 chars); used by immutable manifest URLs and the manifest body; never regenerated |
| `latestVersionNumber` | integer | Not null default 0; `CHECK (latestVersionNumber >= 0)`; monotonic |
| `publishedVersionNumber` | integer | Nullable; **live pointer**. Composite FK `(id, publishedVersionNumber) → WidgetVersion(widgetId, versionNumber)`; `CHECK (publishedVersionNumber IS NULL OR publishedVersionNumber <= latestVersionNumber)` |
| `allowedDomains` | jsonb | Not null default `[]`; validated array of hostnames/patterns; mutable soft embed policy merged into the pointer document at read time (see §10.6); not in manifests or versions |
| `createdBy` | uuid | Actor user ID |
| `createdAt`, `updatedAt` | timestamptz | Not null |
| `deletedAt` | timestamptz | Nullable; soft delete |

Derived state (not stored, to avoid inconsistency): `deleted` if `deletedAt` is set;
`published` if `deletedAt` is null and `publishedVersionNumber` is not null;
`unpublished` if not deleted, pointer null, and `latestVersionNumber > 0`; `draft` if
never published. Constraints/indexes: `UNIQUE (id)`, `UNIQUE (workspaceId, id)` (parent
for composite workspace-scoped foreign keys), unique `(publicId)`, unique `(deliveryId)`,
partial index `(workspaceId, updatedAt DESC, id) WHERE deletedAt IS NULL` for listing;
index `(workspaceId, typeId)` optional for filters (add when a query needs it).

**WidgetDraft** — one mutable working copy per widget.

| Column | Type | Constraints / notes |
|---|---|---|
| `widgetId` | uuid | PK, FK → Widget, `ON DELETE CASCADE` |
| `revision` | integer | Not null default 0; incremented once per accepted mutating operation (PUT, publish including no-op, restore-draft); never incremented by GET/preview |
| `schemaVersion` | integer | Not null; registry schema version of stored `config`; written as the current schema by every write path that persists the draft |
| `config` | jsonb | Not null; structural bounds enforced by API and DB check on `pg_column_size(config) <= 262144` (raw size; canonical size enforced in API) |
| `baseVersionNumber` | integer | Nullable; the version the draft was last synced to (publish or restore-to-draft), for UI diff context only |
| `updatedBy` | uuid | Actor of the last write; nullable only if a future system-actor write is introduced |
| `updatedAt` | timestamptz | Not null |

Optimistic concurrency uses `revision` (exposed as `ETag: "<revision>"`), not timestamps.

**WidgetVersion** — immutable published snapshot.

| Column | Type | Constraints / notes |
|---|---|---|
| `id` | uuid | PK |
| `workspaceId` | uuid | Not null; denormalized tenant key for composite FKs; `UNIQUE (workspaceId, id)`; composite FK `(workspaceId, widgetId) → Widget(workspaceId, id)` `ON DELETE CASCADE` |
| `widgetId` | uuid | Not null; widget owner; also FK `widgetId → Widget(id)` for direct joins |
| `versionNumber` | integer | Not null; `CHECK (versionNumber >= 1)`; unique `(widgetId, versionNumber)` (also the parent key for the live pointer FK) |
| `typeId` | varchar(64) | Not null; snapshot of registry type |
| `typeVersion` | varchar(32) | Not null; registry type implementation version (semver string) |
| `schemaVersion` | integer | Not null; config schema version of the stored manifest |
| `runtimeMode` | varchar(24) | Not null; `CHECK IN ('shadow-dom','sandboxed-iframe')`; resolved from registry at publish |
| `manifestVersion` | integer | Not null default 1; manifest contract major |
| `contentDigest` | char(64) | Not null; hex SHA-256 of the canonical manifest with only `version` and `publishedAt` removed; used for no-op detection |
| `manifestHash` | char(64) | Not null; hex SHA-256 of the exact stored `manifest` bytes; also in the immutable `/m/{deliveryId}/v/{version}/{manifestHash}/manifest.json` URL |
| `manifest` | text | Not null; canonical (JCS) JSON bytes stored as text so the hash always matches served bytes (JSONB may reorder/normalize values); contains the immutable `deliveryId`, never the rotatable `publicId` |
| `publishedBy` | uuid | Actor user ID |
| `publishedAt` | timestamptz | Not null default now(); part of manifest |
| `note` | varchar(280) | Nullable publish note (safe text, shown in history) |

Constraints: unique `(widgetId, versionNumber)`; unique `(workspaceId, id)` (parent for
the asset-pin FK); a database trigger `prevent_widget_version_update` raises on any
`UPDATE` of the table (immutability defense in depth; the application role receives no
update path). Deletes occur only through the soft-delete purge job after grace. Version
history listing uses `(widgetId, versionNumber DESC)`, served by the unique index. Public
reads resolve the pointer through unique `Widget.publicId` and the immutable manifest
through unique `Widget.deliveryId` + `(widgetId, versionNumber)`; no extra public index
is required.

**Asset** — workspace-owned uploaded media (owned by the asset design, summarized here
because publish pins it). `id` uuid PK, `workspaceId` FK, `sha256` char(64), `kind`
(image/icon/other allowlisted), `mime` (verified by content, never client header),
`bytes`, `storageKey` (content-addressed, immutable, never overwritten), `scanStatus`
(`pending|clean|blocked`), `createdAt`, `deletedAt`. Unique `(workspaceId, sha256)`
dedupes identical uploads; `UNIQUE (workspaceId, id)` is the parent key for
workspace-scoped pin FKs. Public URL is immutable and cookie-less:
`https://assets.widgetforge.example/a/{assetId}/{sha256}/{safeName}`. Uploads are
validated for size, content-sniffed MIME, extension, ownership, and scan status before
they can be referenced by a version. Storage lifecycle rules must never expire or
overwrite an object referenced by any retained version (see §11.4).

**WidgetVersionAsset** — workspace-scoped pin written at publish. Columns `workspaceId`
(not null), `versionId`, `assetId`; PK `(versionId, assetId)`; composite FKs
`(workspaceId, versionId) → WidgetVersion(workspaceId, id)` `ON DELETE CASCADE` and
`(workspaceId, assetId) → Asset(workspaceId, id)` `ON DELETE RESTRICT`. Because both FKs
share the same `workspaceId`, the database rejects any pin that crosses workspaces even
if application validation has a bug. Asset hard-deletion (GC) locks the asset row
`FOR UPDATE`, re-checks this table under the lock, and deletes only unreferenced assets;
publish locks its referenced asset rows `FOR KEY SHARE` before inserting pins, so a
concurrent GC cannot remove an asset between validation and pinning.

**AuditLog** — append-only. `id`, `workspaceId`, `actorType` (`user|system`),
`actorId`, `action`, `resourceType`, `resourceId`, `metadata` jsonb (safe fields only),
`requestId`, `createdAt`. Actions include `widget.created`, `widget.renamed`,
`draft.updated` (sampled/coalesced or not stored to avoid noise — see note),
`draft.restored_from_version`, `widget.published` (metadata notes any schema migration
that occurred), `widget.publish_noop`, `widget.rolled_back`, `widget.unpublished`,
`widget.public_id_rotated`, `widget.deleted`, `widget.restored`, `widget.purged`,
`widget.embed_domains_updated`. There is no standalone `draft.migrated` event because
migration is persisted only as part of a mutating operation (GET and preview never
write). Indexes `(workspaceId, createdAt DESC)` and `(resourceType, resourceId,
createdAt DESC)`. Draft autosave writes are not audit events (high volume, low security
value); publish, rollback, unpublish, delete, rotation, domain changes, and restores are.

**OutboxEvent** — transactional outbox and delivery schedule. `id` (uuid), `workspaceId`,
`aggregateType`, `aggregateId`, `eventType` (`widget.published`, `widget.rolled_back`,
`widget.unpublished`, `widget.deleted`, `widget.restored`, `widget.public_id_rotated`,
`widget.embed_domains_updated`), `payload` jsonb (safe IDs/versions/hashes only;
`widget.public_id_rotated` carries both `oldPublicId` and `newPublicId` so both pointer
URLs/tags can be purged), `createdAt`, `nextAttemptAt` timestamptz not null default
now(), `processedAt` nullable, `deadLetteredAt` nullable, `attempts` int default 0,
`lastError` text nullable. A no-op publish writes no outbox row because no public
document changes. Claim index: `(nextAttemptAt) WHERE processedAt IS NULL AND
deadLetteredAt IS NULL`. A worker claims due rows with `FOR UPDATE SKIP LOCKED`, then
processes them directly or enqueues a BullMQ job with `jobId = outbox.id` (deduplicates
the immediate enqueue and the sweeper; duplicate delivery is still allowed and safe).
Failures set `nextAttemptAt` using jittered exponential backoff; after 10 attempts the
row is marked `deadLetteredAt` and alerted for manual inspection/retry. Success sets
`processedAt`. Consumers treat events as order-insensitive invalidation hints: they read
the current widget/version state from PostgreSQL and never apply "set live = X" deltas
from a possibly stale event. Processed and dead-lettered rows are retained for 30 days
(proposed) for debugging/metrics, then deleted by cleanup. Effects are idempotent.

**IdempotencyKey** — `workspaceId`, `principalId`, `key` (client-generated random
string), `endpoint` (route template, e.g. `/widgets/{widgetId}/publish`),
`requestFingerprint` (char(64): SHA-256 over method, **resolved** request path including
workspace and widget/version IDs, canonical query, canonical request body, and
precondition headers such as `If-Match`), `statusCode`, `responseBody` jsonb, `createdAt`,
`completedAt`, `expiresAt` (24 h from completion). Unique `(workspaceId, principalId,
key)`; index `(expiresAt)` for cleanup. The fingerprint intentionally includes the
resolved resource ID: otherwise the same key and body sent for widget A and widget B
would share the route template and replay A's response to B. At reservation time inside
the mutation transaction the server first deletes any row for that key whose `expiresAt
<= now()` (or atomically replaces it), so an expired key is treated as absent even if the
cleanup worker has not run. The key row is then reserved and completed with the committed
status/body before commit: a concurrent duplicate from the same principal blocks on the
unique index/lock, then rolls back its aborted insert attempt and reads/replays the
committed result. For the same workspace + principal + key, a matching fingerprint
replays the stored successful/no-op response; a different fingerprint returns `409
IDEMPOTENCY_CONFLICT`. Another principal using the same key string is independent. A
transaction that fails before commit leaves no key row, so a retry re-evaluates safely.

### 8.3 Invariants enforced (application + database)

- **I1** `publishedVersionNumber` always references an existing version of the *same*
  widget (composite FK) unless null.
- **I2** `latestVersionNumber` never decreases and is at least any live version number
  (CHECK plus allocation under row lock).
- **I3** A `(widgetId, versionNumber)` row is never updated after insert (trigger + no
  application update path).
- **I4** A WidgetVersion's manifest bytes hash to `manifestHash`; the public immutable
  URL contains the widget's immutable `deliveryId`, the version, and the hash, and the
  manifest body contains `deliveryId`, never the rotatable `publicId`.
- **I5** Every pinned asset belongs to the same workspace as the version's widget —
  enforced by sharing `workspaceId` across `WidgetVersionAsset`'s composite foreign keys
  to `WidgetVersion(workspaceId, id)` and `Asset(workspaceId, id)`, in addition to
  publish-time validation and row locking.
- **I6** A publish/rollback/unpublish and its audit + outbox rows share one transaction;
  a no-op publish writes audit + idempotency + draft update with no outbox row.
- **I7** Draft `revision` strictly increases on each accepted mutation (never on GET or
  preview) and only under the draft row lock; clients can detect stale writes.
- **I8** Public responses are derived only from live-pointer resolution and immutable
  manifests; draft data never enters the public path except through an explicitly
  published version or a short-lived preview manifest capability scoped to one preview
  request.

### 8.4 Retention and deletion

- Versions are retained for the lifetime of the widget (storage per version is bounded
  by the manifest cap; typical configs are far smaller). No automatic version pruning.
- Soft-deleted widgets are hidden immediately from the public and from normal admin
  reads, restorable for **30 days** (owner-approved 2026-12-31; environment-configurable),
  and hard-purged by the worker after grace.
  Unpublish/delete stops pointer resolution at origin, but an immutable manifest or asset
  URL that was already fetched by a browser or third-party cache cannot be guaranteed to
  disappear; the same applies to previously downloaded public assets.
- Audit logs are retained for **12 months** (owner-approved 2026-12-31;
  environment-configurable) and may outlive widgets (resource IDs retained for
  investigation).
- Idempotency records expire after 24 hours; preview sessions after 10 minutes; unprocessed
  outbox rows are retried with backoff and dead-lettered after 10 attempts with alerting.
  Processed or dead-lettered outbox rows are retained for 30 days [Proposed] for
  debugging and metrics, then pruned; audit records are separate and follow their own
  retention.
- GDPR/erasure requests are handled by hard purge of workspace-owned content; audit
  metadata should be minimized so it does not become a personal-data store.

### 8.5 Migration and backfill

There is no existing schema, so the initial Prisma migration creates all tables,
composite FKs, checks, partial indexes, and the immutability trigger using reviewed SQL
(Prisma does not model triggers/partial indexes natively; raw SQL in a migration is
acceptable and expected). Future schema changes follow expand/contract; migration files
already applied to shared environments are never edited [Confirmed].

---

## 9. API and event contracts

### 9.1 Conventions

- Base path `/v1`; JSON UTF-8; all timestamps ISO-8601 UTC. Admin routes are under
  `/v1/workspaces/{workspaceId}/...`; the caller's membership in `{workspaceId}` is
  verified on every request. Non-existent and unauthorized resources both return `404`
  (with the same body shape) so another workspace's resources are not confirmed.
- **Mutations** use session cookie auth plus CSRF protection; DTOs are validated with
  `ValidationPipe` (whitelist, forbid non-whitelisted) and explicit schemas per widget
  config. Changing state without `Idempotency-Key` on publish-style routes is allowed
  but retries are then unsafe; the documented/dashboard client always sends one.
- **Errors** use one envelope:

  ```json
  {
    "error": {
      "code": "WIDGET_CONFIG_INVALID",
      "message": "Widget configuration is invalid.",
      "details": {
        "errors": [
          { "path": "items[2].url", "code": "INVALID_URL", "message": "Enter an https URL." }
        ]
      },
      "requestId": "req_01J..."
    }
  }
  ```

  No stack traces, SQL, internal hostnames, or secrets. Error codes are stable identifiers
  for clients. `429` and `503` include `Retry-After` when known.
- **Preconditions**: draft writes use `If-Match: "<revision>"` (or body
  `draftRevision` for publish/preview). Stale preconditions return `412` with the typed
  error code. Rollback accepts optional `expectedLiveVersion` for compare-and-set.
- **Pagination**: cursor-based, opaque cursor encoding `(sortKey, id)`; `limit` default
  20, max 100; response `{ "items": [...], "nextCursor": "..." | null }`. No offset
  pagination.
- **Idempotency**: `Idempotency-Key` is a client-generated 16–128 character random
  string, unique per `(workspaceId, principalId, key)`. Applies to publish, rollback,
  unpublish, delete, restore, rotate public ID, and restore-to-draft. The key's
  **request fingerprint** is SHA-256 over the HTTP method, the **resolved** path (actual
  workspace and widget/version IDs, not just the route template), canonical query,
  canonical request body, and precondition headers (`If-Match`). Matching fingerprint
  replays the stored successful/no-op response; a different fingerprint returns `409
  IDEMPOTENCY_CONFLICT`. Before reserving a key inside the mutation transaction, the
  server removes/replaces any record for that key whose `expiresAt <= now()`, so expired
  keys never block or confuse reuse even if cleanup has not run. The key row is reserved
  at the start of the mutation transaction and completed with the committed result; a
  concurrent duplicate from the same principal blocks on the unique constraint, then
  rolls back its aborted insert attempt and replays the first committed result. Another
  principal using the same key string is an independent request. Only committed outcomes
  are stored, so retrying after a rolled-back failure re-evaluates safely.

### 9.2 Admin API endpoints

| Method & path (under `/v1/workspaces/{ws}`) | Permission | Preconditions / idempotency | Success | Main errors |
|---|---|---|---|---|
| `POST /widgets` `{ name, typeId }` | Editor+ | — | `201` widget + draft summary | `422 WIDGET_TYPE_UNAVAILABLE`, `400 VALIDATION_FAILED` |
| `GET /widgets?cursor=&limit=&state=` | Viewer+ | — | `200` page of widget summaries | `400 VALIDATION_FAILED` |
| `GET /widgets/{widgetId}` | Viewer+ | — | `200` widget, live version summary, draft summary, derived state | `404 NOT_FOUND` |
| `PATCH /widgets/{widgetId}` `{ name }` | Admin+ | ETag/`updatedAt` optional | `200` widget | `404`, `412 WIDGET_CHANGED` |
| `DELETE /widgets/{widgetId}` (soft) | Admin+ | `Idempotency-Key` | `200` soft-deleted widget summary (soft delete is synchronous) | `404`, already deleted no-op |
| `POST /widgets/{widgetId}/restore` | Admin+ | `Idempotency-Key` | `200` restored widget | `404`, `409 NOT_DELETED` |
| `GET /widgets/{widgetId}/draft` | Viewer+ | — | `200` draft editing view incl. in-memory migrated config, stored revision, `migrationPending`, validation/report or `migrationError`, dirty vs live; never writes | `404` |
| `PUT /widgets/{widgetId}/draft` `{ config }` | Editor+ | `If-Match: "<revision>"` | `200` draft + `validation` report + new revision | `412 DRAFT_REVISION_MISMATCH`, `413 PAYLOAD_TOO_LARGE` |
| `POST /widgets/{widgetId}/draft/validate` `{ config }` | Editor+ | — | `200` `validation` report; no write | `413` |
| `POST /widgets/{widgetId}/publish` `{ draftRevision, expectedLiveVersion?, note? }` | Editor+ | `Idempotency-Key`, `draftRevision`; `expectedLiveVersion` always sent by dashboard (optional only for API compatibility) | `201` version + widget + new `draftRevision`; `200 changed=false` (draft canonicalized, new `draftRevision`, no version) if identical to live | `412 DRAFT_REVISION_MISMATCH`, `412 LIVE_VERSION_MISMATCH`, `422 DRAFT_MIGRATION_FAILED`, `422 WIDGET_CONFIG_INVALID`, `422 WIDGET_TYPE_UNAVAILABLE`, `422 ASSET_NOT_PUBLISHABLE`, `409 IDEMPOTENCY_CONFLICT` |
| `POST /widgets/{widgetId}/rollback` `{ toVersion, expectedLiveVersion?, reason? }` | Admin+ | `Idempotency-Key`; `expectedLiveVersion` always sent by dashboard (optional only for API compatibility) | `200` widget + live version; `200 changed=false` if already live | `404 VERSION_NOT_FOUND`, `412 LIVE_VERSION_MISMATCH`, `422 VERSION_NOT_SUPPORTED`, `409 IDEMPOTENCY_CONFLICT` |
| `POST /widgets/{widgetId}/unpublish` | Admin+ | `Idempotency-Key` | `200` widget with live pointer null; no-op if already unpublished | `404` |
| `GET /widgets/{widgetId}/versions?cursor=&limit=` | Viewer+ | — | `200` page of version summaries (number, type, schema, mode, digests, author, time, note, live flag) | `404` |
| `GET /widgets/{widgetId}/versions/{version}` | Viewer+ | — | `200` full manifest + metadata | `404 VERSION_NOT_FOUND` |
| `POST /widgets/{widgetId}/versions/{version}/restore-draft` | Editor+ | `If-Match: "<draftRevision>"`, `Idempotency-Key` | `200` updated draft, migrated to current schema | `404 VERSION_NOT_FOUND`, `412 DRAFT_REVISION_MISMATCH`, `422 DRAFT_MIGRATION_FAILED` |
| `POST /widgets/{widgetId}/public-id/rotate` | Admin+ | `Idempotency-Key` | `200` new `publicId` and install snippet | `404` |
| `PUT /widgets/{widgetId}/embed-domains` `{ allowedDomains }` | Admin+ | — (full-replacement PUT is naturally idempotent) | `200` updated policy; mutates `Widget.allowedDomains` only — no new version; loader sees it after pointer cache refresh (outbox purge + TTL) | `422 VALIDATION_FAILED` |
| `POST /widgets/{widgetId}/preview-sessions` `{ draftRevision }` or `{ config }` | Editor+ | Rate-limited; `draftRevision` must be current | `201` `{ previewUrl, expiresAt }` | `412 DRAFT_REVISION_MISMATCH`, `422 WIDGET_CONFIG_INVALID`, `404`, `429`, `503` |

The widget list supports `state=draft|published|unpublished` filters; filtering is
implemented from pointer/latest columns (indexed) and never returns soft-deleted widgets
unless `includeDeleted=true` is explicitly requested by an admin.

### 9.3 Public delivery and preview endpoints (GET only)

Delivery paths are unauthenticated and served from `cdn.widgetforge.example`; the same
paths are handled by `DeliveryModule` at the origin on cache miss. Preview-only endpoints
require a preview bearer token or preview capability and are listed at the end of the
table; they are served from the API and preview manifest hosts instead of the CDN.

| Method & path | Response | Cache headers | Errors |
|---|---|---|---|
| `GET /p/{publicId}/live` | Live pointer document (JSON, ≤ 4 KiB), including mutable `allowedDomains` policy | Browser: `Cache-Control: public, max-age=30`. Edge: `CDN-Cache-Control: max-age=60, stale-while-revalidate=300, stale-if-error=86400` (consumed by the CDN and not forwarded as browser directives; equivalent CDN header policy if the provider lacks `CDN-Cache-Control`). Strong `ETag`; `Vary: Accept-Encoding`; CDN tag `wf-widget:{publicId}`; CORS `*` | `404 WIDGET_NOT_AVAILABLE` with `Cache-Control: no-store` |
| `GET /m/{deliveryId}/v/{version}/{manifestHash}/manifest.json` | Immutable manifest JSON (JCS canonical, ≤ 320 KiB) | `Cache-Control: public, max-age=31536000, immutable`; `ETag: "sha256:..."`; CORS `*`; no cookies | `404 NOT_FOUND` `no-store` if the widget is soft-deleted or the tuple doesn't match an existing version |
| `GET /sdk/v1/loader.js` | Embed loader (static build artifact) | Browser: `Cache-Control: public, max-age=300`. Edge: `CDN-Cache-Control: max-age=3600, stale-while-revalidate=86400`; purge on deploy | — |
| `GET /sdk/v1/types/{typeId}/{typeVersion}/{asset}.js` | Content-hashed renderer bundle (classic script, SRI-protected) | `Cache-Control: public, max-age=31536000, immutable`; `Access-Control-Allow-Origin: *` (required for `crossorigin="anonymous"` SRI, including `Origin: null` frames) | — |
| `GET /sdk/v1/runtime/{hash}.js` | Content-hashed shared runtime chunk(s) | Same as bundles, including `Access-Control-Allow-Origin: *` | — |
| `GET /v1/preview/manifest` (API origin, not CDN; `Authorization: Bearer <preview-token>`, `credentials: omit`) | Ephemeral preview manifest descriptor `{ manifest, previewManifestUrl?, previewManifestHash?, expiresAt }` (capability URL + hash present only for iframe-mode types) | `Cache-Control: no-store`; CORS answers the preview origin explicitly without `Access-Control-Allow-Credentials`, `Vary: Origin`; no cookies; token never in path/query | `401/404/410` `no-store` |
| `GET /v/{previewSecret}/manifest.json` (preview manifest host) | Ephemeral preview manifest for the sandboxed preview frame (unauthenticated capability; GET only, ≤ 320 KiB) | `Cache-Control: no-store`; `Access-Control-Allow-Origin: *`; no cookies; 10 min TTL; rate-limited | `404` `no-store` |

Additional public response rules: `X-Content-Type-Options: nosniff`, `Content-Type:
application/json; charset=utf-8`, no `Set-Cookie`, no reflection of query/header values
in bodies or cache keys. Before any lookup, validate `publicId` against
`^wf_[A-Z2-7]{26}$` (128 bits Base32, 26 chars), `deliveryId` against
`^wd_[A-Z2-7]{26}$`, `manifestHash` path segment against `^[0-9a-f]{64}$` (and compare to
the stored 64-hex digest after stripping the `sha256:` prefix), and `previewSecret`
against `^[A-Za-z0-9_-]{43}$` (256 bits Base64url); invalid formats return 404 without a
database query. SRI-loaded `/sdk/...` script responses must carry
`Access-Control-Allow-Origin: *`; a missing CORS header makes `crossorigin="anonymous"`
scripts fail to load. The preview manifest response is the ephemeral preview envelope
(§7.6), not a stored `WidgetVersion` manifest.

**Browser versus edge caching.** Browsers must not receive `stale-while-revalidate` or
`stale-if-error` for the live pointer: if they did, a browser could keep serving an old
pointer for up to 30 + 300 s after the edge updated, and for up to 24 h during origin
errors, contradicting the stated 30 s browser bound. The origin (or the CDN's response
header policy) therefore sends edge-only directives via `CDN-Cache-Control` and a plain
`Cache-Control: public, max-age=30` to browsers. Edge `stale-if-error` keeps cached
pointers available during origin outages for new requests that reach the edge.

**Pointer document** (example):

```json
{
  "pointerVersion": 1,
  "publicId": "wf_WF7Q2M2KX4TDALP3V6N5R7S2T4",
  "version": 7,
  "manifestUrl": "https://cdn.widgetforge.example/m/wd_X4T2K7M7P3Q6R2S5V6W2Y4Z6B3/v/7/4c1f0d9ab8e7f6a5c4b3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1/manifest.json",
  "manifestHash": "sha256:4c1f0d9ab8e7f6a5c4b3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1",
  "runtimeMode": "shadow-dom",
  "allowedDomains": [],
  "updatedAt": "2026-12-31T10:00:00.000Z"
}
```

`runtimeMode` in the pointer is a preload hint only; the manifest is authoritative.
`allowedDomains` is the current mutable embed policy for the widget (soft control, §10.6)
and is read from the pointer, not the manifest, so policy changes do not require a new
version. `manifestUrl` is always on the configured CDN host in the immutable
`/m/{deliveryId}/v/{version}/{manifestHash}/manifest.json` shape and is validated by the
loader (HTTPS, expected hostname, expected path shape, deliveryId format) before
fetching — a tampered pointer cannot point the loader at arbitrary script or data
origins. `manifestHash` verification detects any mismatch between pointer and immutable
bytes. `manifestUrl` uses the widget's immutable `deliveryId`, never the rotatable
`publicId` (§7.5, §8.2).

**Manifest v1** (example; JCS-canonical exact bytes are what is hashed):

```json
{
  "manifestVersion": 1,
  "deliveryId": "wd_X4T2K7M7P3Q6R2S5V6W2Y4Z6B3",
  "version": 7,
  "publishedAt": "2026-12-31T10:00:00.000Z",
  "type": { "id": "faq", "version": "3.2.0", "schemaVersion": 4 },
  "runtime": {
    "mode": "shadow-dom",
    "bundle": "https://cdn.widgetforge.example/sdk/v1/types/faq/3.2.0/faq.8b7c6d5e.js",
    "integrity": "sha384-c2hhMzg0LWV4YW1wbGU="
  },
  "locale": "en",
  "config": {
    "title": "Frequently asked questions",
    "items": [
      { "question": "How do I install it?", "answer": "Copy the snippet from the dashboard." }
    ],
    "appearance": { "theme": "light", "accentColor": "#2563eb" }
  }
}
```

Manifest content rules (tested as contract):

- Public presentation data only. No user IDs, workspace IDs, emails, draft IDs, admin
  URLs, tokens, notes, or unpublished data. The dashboard warns authors that published
  configs and assets are world-readable.
- The manifest identifies the widget by the immutable `deliveryId`, never by the
  rotatable `publicId`. Rotating `publicId` changes only which pointer URL resolves to
  the live version; immutable manifest URLs and bytes are unaffected.
- `allowedDomains` is mutable embed policy delivered in the pointer, not in the manifest;
  changing it never allocates a version.
- Media references are resolved to immutable `assets.widgetforge.example` URLs at
  publish; external URLs appear only in link fields validated as `https`/`mailto`.
- `runtime.bundle` is an allowlisted CDN URL for the pinned type/version, loaded through
  an SRI-protected script element; the loader refuses bundle URLs outside the configured
  SDK/CDN origin.
- New optional fields may be added within `manifestVersion: 1`; consumers ignore unknown
  fields. Removing/renaming fields, changing semantics, or changing hashing requires a
  new `manifestVersion` and a loader/runtime release that supports both.
- The full manifest for a version is stored as canonical text in `WidgetVersion.manifest`;
  `manifestHash` is computed over those exact bytes and included in the URL. The loader
  re-hashes fetched bytes and compares before parsing.

### 9.4 Build-time contracts (registry → bundles → manifest)

- The build computes content hashes for runtime chunks and each type bundle and writes
  a registry build manifest (type/version → URL + SRI). The API reads the same build
  artifact to embed bundle references in manifests; API and CDN must be from compatible
  builds. Deployment order is always: publish static artifacts → verify hashes → deploy
  API/worker → enable flags.
- Loader initialization order: verify pointer shape → check optional allowed domains
  from the pointer → fetch manifest → verify hash → check `manifestVersion`/type support
  → validate bundle URL against the CDN allowlist → load pinned bundle through an
  SRI-protected `<script integrity crossorigin="anonymous">` element → call renderer.
  Failures map to stable codes (`POINTER_UNAVAILABLE`, `POINTER_INVALID`,
  `DOMAIN_NOT_ALLOWED`, `MANIFEST_FETCH_FAILED`, `MANIFEST_HASH_MISMATCH`,
  `UNSUPPORTED_MANIFEST_VERSION`, `BUNDLE_FAILED`, `RENDER_FAILED`).
- **Integrity enforcement is explicit.** Manifest-referenced code is never loaded with
  dynamic `import()`; the loader injects classic script elements with `integrity` and
  `crossorigin="anonymous"` so the browser enforces SRI. The bundle registers its type
  renderer with the runtime; registrations are keyed by type ID + type version + bundle
  hash so one script load serves all instances, and each mount then receives a
  per-instance context token (the nonce is a correlation tag, not a secret). Each type
  bundle is a single classic script with no dynamic sub-imports, so the SRI-covered
  resource is all the code that executes. The shared runtime chunk URL + SRI are pinned
  in the loader build and loaded through the same SRI-protected script mechanism; the
  loader itself is first-party code fetched from the CDN over HTTPS under the host
  page's CSP. The CDN must send `Access-Control-Allow-Origin: *` on all `/sdk/...`
  script responses so `crossorigin="anonymous"` SRI succeeds, including from
  opaque-origin frames (`Origin: null`). A Playwright test serves a tampered bundle and
  asserts it is refused with `BUNDLE_FAILED` for both shadow and iframe paths, and a
  missing-CORS test asserts the load fails closed rather than executing unchecked.

### 9.5 Events (transactional outbox)

Event envelope: `{ id, type, version: 1, occurredAt, workspaceId, aggregateType,
aggregateId, payload }`. Payloads carry IDs, version numbers, public ID, and hashes —
never full config or secrets. Events are internal in v1 (no customer webhooks).

| Event type | Emitted when | Consumers |
|---|---|---|
| `widget.published` | New version created | CDN purge (`/p/{publicId}/live`), Redis pointer invalidation (only if the optional Redis pointer cache is enabled after load testing), metrics |
| `widget.publish_noop` | Not an outbox event (no public document changed) | `widget.publish_noop` audit row + idempotency record are written synchronously; metrics only |
| `widget.rolled_back` | Live pointer moved to an older version | CDN purge, Redis invalidation, metrics, audit already synchronous |
| `widget.unpublished` | Pointer cleared | CDN purge, Redis invalidation |
| `widget.deleted` | Soft delete | CDN purge, Redis invalidation, purge scheduling |
| `widget.restored` | Soft delete undone | Cache invalidation (public stays unavailable until publish/rollback) |
| `widget.purged` | Hard purge complete | Asset GC, metrics |
| `widget.public_id_rotated` | Public ID changed | Purge old and new pointer URLs, Redis invalidation |
| `widget.embed_domains_updated` | Admin changed mutable `allowedDomains` policy | CDN purge of the live pointer URL, Redis invalidation (no new version) |

Consumers must be idempotent by `event.id`; duplicate delivery is expected. Delivery
order is not guaranteed: every event is an invalidation hint and consumers read the
current state from PostgreSQL rather than applying state deltas carried in the event
(e.g. an out-of-order purge only causes an extra cache fill, never an older version
becoming live). CDN purge uses the `wf-widget:{publicId}` tag and exact pointer URL;
`widget.public_id_rotated` carries both old and new public IDs so both tags are purged.
Manifests are never purged because their URLs are immutable. Events that change the
pointer (`published`, `rolled_back`, `unpublished`, `deleted`, `public_id_rotated`,
`embed_domains_updated`) purge the pointer; manifests and static bundles are untouched.
Retry scheduling, dead-lettering, and 30-day processed-row retention are defined on
`OutboxEvent` in §8.2 and §11.1.

### 9.6 Versioning policy

- **HTTP API** `/v1`: additive changes only within v1. Breaking changes require `/v2`
  with an overlap period. Clients must tolerate unknown response fields.
- **Manifest** `manifestVersion`: additive within a major; new major for breaking shape,
  hashing, or semantics. The loader/runtime must support **every released manifest major
  referenced by any retained widget version** (not merely current + previous); like
  schema versions, a manifest major may only lose support through an explicit registry
  retirement process after no live pointer or retained rollback target needs it. The
  loader refuses manifest majors that were never released or have been formally retired
  instead of guessing. CI keeps a loader × manifest-major compatibility matrix for all
  released majors. Preview manifests use the same required fields with `version: 0` and
  `ephemeral: true`; only the preview shell/frame variants accept them.
- **Pointer** `pointerVersion`: same rules; the loader checks it before using URLs.
- **Widget config schemas**: integer `schemaVersion` per type, forward-only migrations,
  never renumbered or removed.
- **`postMessage` protocol** (iframe): `protocol: 1` in every message; unknown types or
  versions are ignored, not guessed.

---

## 10. Security and privacy

### 10.1 Threat model summary

| # | Threat | Attack path | Mitigation | Verification |
|---|---|---|---|---|
| T1 | Cross-tenant read/write (IDOR) on widgets, drafts, versions, publish, rollback | Guessing/knowing another workspace's IDs and calling admin routes | Membership resolved server-side on every request; all queries scoped by workspace; 404 for non-members; composite FKs; per-workspace public IDs | Cross-workspace denial tests for every route |
| T2 | Stored XSS through widget content | Config text/HTML fields rendered unsafely, or AI output containing markup | Structured content preferred; strict schema; maintained allowlist sanitizer for any rich-text field; renderers use text nodes and vetted DOM APIs; no `innerHTML` with config; iframe DOM never shares origin; CSP on preview/frame shells; sanitizer version pinned and fuzzed | Unit sanitizer tests, XSS payload corpus in Playwright, ZAP |
| T3 | Arbitrary code execution | User injects JS in config, template, custom HTML, or bundle URL | No code fields accepted; config is data; runtime mode and bundle URL come only from registry/build; loader validates bundle origin; SRI; build pipeline only deploys reviewed code | Registry contract review, CSP, payload tests |
| T4 | Sandbox escape / same-origin abuse in iframe mode | Untrusted frame given `allow-same-origin` + scripts, or allowed dangerous capabilities | Baseline `sandbox="allow-scripts"` only; never combine `allow-same-origin` with scripts for untrusted content; explicit per-type capability review; `allow` permissions policy default deny; frame and preview hosts on a separate registrable domain in production; preview frame variant restricts `frame-ancestors` to the preview origin | Review checklist, browser tests for origin null and blocked features, `frame-ancestors` assertion on preview variant |
| T5 | `postMessage` spoofing/injection/DoS | Hostile frame or host page sends forged, oversized, or nested resize/init/error messages | Parent→frame init carries only public data (production) or one preview capability URL and is targeted to the specific `contentWindow`; frame→parent targets the strict `parentOrigin` (never `"*"`) and carries only flat, non-sensitive resize/lifecycle primitives; receiver checks `event.source`, requires `event.origin === "null"` for sandboxed frames, checks per-mount nonce, protocol, allowlisted type, flat allowlisted keys, 1 KiB serialized message cap, numeric ranges, and rate. The nonce is correlation/replay tagging, not parent authentication; the frame holds no session secrets. Frame accepts only `wf:init` from its parent. | Unit + Playwright spoof/malformed/nested/oversize/rapid tests and origin-not-null rejection |
| T6 | Manifest tampering or cache poisoning | Altering pointer/manifest in transit or cache to inject URLs/config | HTTPS/HSTS; CDN cache key path-only and strips client headers; immutable URL includes hash; loader verifies `manifestHash`; bundle URLs origin-allowlisted + SRI; origin validates `publicId` shape | Cache-poisoning tests, hash-mismatch tests, CDN config review |
| T7 | Publish abuse / DoS | Flooding publish with huge or deeply nested configs, many versions | Auth required; per-user/per-workspace rate limits; 256 KiB/16-depth caps; validation time bounded by schema; validation happens before locking/inserting; DB row locks held briefly; request timeouts | k6 + boundary tests |
| T8 | Public delivery abuse / cost amplification (including starvation of a victim widget's quota) | Scraping pointer/manifests, hammering 404s, or flooding one popular publicId so a shared per-widget limit rejects legitimate visitors | Edge/WAF rate limits keyed per IP and per (IP, publicId); aggregate per-publicId thresholds used only for origin protection at high water marks, never as a shared rejection quota for cached traffic; origin shield; no negative caching but WAF absorbs 404 floods; cached hot path; 404 handler does minimal work | Load tests + cost dashboards + victim-publicId starvation test |
| T9 | CSRF / session abuse on admin mutations or via the preview origin | Cross-site form/fetch triggers publish/rollback/delete; runtime/renderer code on the preview origin tries to ride the user's session | HTTP-only `Secure` `SameSite` cookies, CSRF token on mutations, strict CORS allowlist (credentialed CORS dashboard-only), JSON content type required; preview, preview-manifest, and frame hosts on separate registrable domains in production; API rejects preview/frame `Origin` values on admin routes regardless of CORS; preview shells never receive session cookies | CSRF integration tests; preview-origin credentialed-request denial; registrable-domain topology check |
| T10 | Idempotency abuse / replay confusion | Reusing a key with different payload or endpoint, key collision across principals/workspaces | Keys unique per `(workspaceId, principalId, key)`; endpoint + request body hash checked; stored responses replay only for the same principal, workspace, endpoint, and body; 24h TTL; key reserved in the mutation transaction | API tests |
| T11 | Asset-based attacks | Malicious SVG/HTML upload, oversized files, hotlinking private files, deleted asset breaking old versions | Separate cookie-less asset domain; MIME by content; allowlisted image types; SVG sanitized or rejected; ownership check; scan status; version pinning; immutable content-addressed URLs; `nosniff` | Upload tests + security review |
| T12 | Secret/PII leakage into public output | Author pastes private data into config; iterator errors leak internals | Public-by-design warning in editor; manifest allowlist builder strips non-public fields; error bodies contain no internals; logs exclude configs/tokens; preview tokens short-lived and read-only | Manifest contract snapshot + log review |
| T13 | Prompt injection via AI | Model output contains markup/fields/instructions | AI has no publish authority; output parsed strictly against exact schema, unknown keys rejected, sanitized, previewed by human, saved through normal draft path | AI safety tests + review |
| T14 | Supply-chain compromise of runtime | Malicious bundle served from CDN or dependency | Bundles built only from reviewed repo; content-hashed immutable URLs; SRI; least-privilege upload credentials; dependency scanning; no user-uploaded JS | CI/CD review, SRI checks |
| T15 | Abuse of preview tokens and preview manifest capabilities | Token or capability URL guessed, replayed, shared, or leaked via logs/referrer; Redis flooded with large preview manifests | 256-bit random secrets, 10-minute TTL, read-only, rate-limited per user/workspace/IP, per-user preview quota and Redis memory bounds, each scoped to one manifest. Preview request token travels only in the URL fragment + `Authorization` header (CORS explicit to the preview origin, no credentials); iframe previews get a separate unauthenticated capability URL on a cookie-less host (`no-store`, CORS `*`, `frame-ancestors` preview-origin only on the frame variant) that exposes only that draft manifest; access logs and telemetry redact the secret (hashed prefix or no path) | Unit + integration tests, log-redaction test, quota test |

### 10.2 Tenant isolation

Every admin query includes a join/exists on `Membership` for the authenticated user and
the workspace in the path; service methods accept an authorization context produced by a
guard, not raw IDs from the client. Widget and version lookups use both `workspaceId`
and internal ID (via `Widget.workspaceId`), so guessing a version ID from another
workspace returns `404`. Public IDs are random and workspace-independent; knowing a
public ID only grants read access to the public manifest, never to admin routes. Tests
must prove deny behavior per §19.3.

### 10.3 Browser runtime isolation

- **Shadow DOM is the default for trusted built-in types [Confirmed].** It isolates CSS
  and DOM structure but is **not** a JavaScript or network security boundary. Trust in
  Shadow DOM widgets comes from the registry (reviewed code) and from treating config as
  untrusted data that is rendered with safe DOM APIs. Rich text is sanitized with a
  maintained allowlist sanitizer; links get `rel="noopener noreferrer nofollow"` where
  appropriate; no `javascript:`, `data:`, or inline event handlers survive validation.
- **Shadow DOM implementation details**: open shadow root for compatibility with
  accessibility tooling; styles delivered via adopted stylesheets or `<style>` inside
  the shadow root only; no styles or attributes written to host-page globals; IDs inside
  shadows are scoped; event listeners and observers are tracked and removed in `destroy`.
- **CSP and preview-origin isolation**: the dashboard and preview shell send strict CSP
  headers. Host pages control their own CSP; the loader and bundles must be allowable
  via documented `script-src` and `connect-src`/`img-src` origins. The loader never uses
  `eval`, `new Function`, or `innerHTML` with config data, so host CSPs do not need
  `unsafe-eval`. Frame documents and preview shells send their own CSP; public JSON is
  served as `application/json` with `nosniff` and is never valid script content.
  Credentialed CORS and CSRF-exempt access are dashboard-origin only: the preview origin
  never receives `Access-Control-Allow-Credentials`, never holds the session cookie, and
  cannot call admin API routes with the user's session. Only `GET /v1/preview/manifest`
  (bearer token, `credentials: omit`) is exposed to the preview origin, without
  credentialed CORS.
- **Iframe mode** is selected only when registry metadata says so (for example,
  complex apps, custom HTML content, or untrusted third-party content) and uses the
  design in §10.4.

### 10.4 Sandboxed iframe runtime and messaging protocol

Baseline iframe contract (see ADR-0004 for rationale):

- **Frame CSP (production and preview variants).** Frame shell is a static,
  reviewed document served from a dedicated origin; **in production it MUST use a
  separate registrable domain** from the dashboard and API (§6.4). The production shell
  sends:
  `Content-Security-Policy: default-src 'none'; script-src <frame-origin> <cdn-origin>;
  connect-src <cdn-origin>; img-src <asset-origin> data:; style-src <frame-origin>
  <cdn-origin>; font-src <asset-origin>; frame-ancestors *; base-uri 'none';
  form-action 'none'`.
  The preview frame variant sends the same policy with `frame-ancestors
  <preview-origin>` (never `*`) and adds only the preview manifest origin to
  `connect-src`. `frame-ancestors *` on the production shell is required so customer
  sites can embed it; it does not restrict what the frame loads. **CSP-compatible
  styling must be verified:** `style-src` deliberately includes the CDN so renderers can
  ship hashed stylesheets from the trusted origin; inline `<style>` elements/attributes
  are not relied on unless a constructed-stylesheet mechanism is proven to work under
  this exact CSP in every supported browser. The frame shell uses external scripts (no
  inline script) and loads runtime/type bundles through SRI-protected script elements.
  `media-src` or other directives are added only for a registry type whose trusted
  capability declaration requires them and which passes security review.
- Loader creates: `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer"
  loading="lazy" title="..." allow="...">`. **No `allow-same-origin`** and no
  `allow-top-navigation`, `allow-popups`, `allow-modals`, `allow-forms`, or
  `allow-downloads` by default. A registry type that genuinely needs an enumerated
  capability declares it in trusted metadata and receives security review; capabilities
  are never requested by user config. The frame's document origin is opaque
  (`window.origin === "null"`, `event.origin === "null"` in messages it sends).
- **Handshake, protocol 1.** Loader generates a random 128-bit `instanceNonce` per
  mount. The nonce is a correlation/replay tag, **not** an authentication secret: a page
  that hosts the iframe can always message its own `contentWindow`. The loader registers
  its `message` listener before inserting the iframe. Frame shell posts
  `{ protocol: 1, type: "wf:ready" }` to `window.parent` with targetOrigin `"*"` (it
  cannot know the parent origin initially; the message is constant and non-sensitive).
  The loader accepts a message from the frame only when
  `event.source === iframe.contentWindow` **and** `event.origin === "null"` (the
  expected opaque origin); `wf:ready` is accepted only before init. The loader then
  replies to that specific `contentWindow` with `wf:init` using targetOrigin `"*"`
  (required for an opaque-origin receiver) containing `{ protocol: 1, instanceNonce,
  manifestUrl, manifestHash, parentOrigin, locale, preview? }`. In production this
  message contains only public data. For a preview of an iframe-mode type, `manifestUrl`
  is the ephemeral, unauthenticated, read-only preview manifest capability URL from
  §7.6 (never a session cookie, preview bearer token, or admin credential), and
  `preview: true` is accepted only by the preview frame variant. The frame accepts only
  `wf:init` messages with `event.source === window.parent`; it stores the first nonce,
  treats a duplicate init with the same nonce as idempotent, and rejects init with a
  different nonce. `parentOrigin` must be a strict absolute `https://host[:port]` origin
  with no path, query, fragment, userinfo, or wildcard; `http://localhost[:port]` is
  accepted only by a development-build frame shell and rejected in production builds.
- Frame-side messages to the parent (`wf:resize`, `wf:error`, `wf:link-click` if a type
  needs it) are sent with `targetOrigin = parentOrigin` (never `"*"`) and include
  `instanceNonce` and only numeric/size or safe enum data. Expected messages are flat
  objects with allowlisted keys, for example
  `{ protocol: 1, type: "wf:resize", instanceNonce, height }` with `height` a finite
  integer clamped to 0–20,000 px and rate-limited to a small number per second per
  instance. Every message is limited to 1 KiB serialized and must contain no nested
  objects/arrays beyond primitive values; the loader validates `event.source ===
  iframe.contentWindow`, `event.origin === "null"`, nonce, protocol, type, exact key
  set, JSON types, ranges, and rate before applying height. Non-conforming, oversized,
  nested, or unexpected messages are dropped without stringifying large payloads; the
  loader never executes or renders message strings as HTML.
- Because `event.origin` for opaque-origin frames is the string `"null"`, origin string
  matching against a URL is impossible and is **not** used as identity. Identity comes
  from `event.source === iframe.contentWindow` (the browser maintains the window proxy
  identity), from loading only the allowlisted frame shell URL (production or preview
  variant) into that iframe, and from the opaque-origin assertion. The per-mount nonce
  only binds messages to that instance and rejects cross-instance/duplicate-init
  confusion; it does not authenticate the parent to the frame on first contact. The
  frame holds no secrets, so a hostile embedder can at most make its own frame render
  public manifests; it cannot read another frame's messages. If a future widget requires
  authenticated data or stronger origin binding, it needs a new design/ADR; v1 iframe
  widgets receive public data only in production, plus the one explicitly previewed
  draft manifest in the preview-only capability path described in §7.6.
- Frame fetches the manifest from the CDN with `credentials: "omit"` (or, in preview-only
  mode, from the ephemeral preview manifest host described in §7.6 with the same
  credentials policy), verifies `manifestHash`, checks `runtimeMode ===
  "sandboxed-iframe"` and supported `manifestVersion`, loads the pinned bundle through an
  SRI-protected `<script integrity crossorigin="anonymous">` element (never dynamic
  `import()`), and renders under the frame CSP. It cannot read host page DOM, cookies,
  storage, or admin APIs (opaque origin, no cookies, no CORS credentials on admin API).
  Network destinations are restricted by CSP to the CDN/asset origins (and, for the
  preview frame variant only, the preview manifest host); no arbitrary outbound
  connections.
- Sizing: the loader sets the iframe's initial `height` from a type default/minimum
  (for example 150 px) and updates it only from validated `wf:resize` messages. The
  iframe has `width: 100%`, `border: 0`, and `display: block`. Loader cleans up the
  iframe and listener on `unmount`.

### 10.5 Secrets and credentials

- Session signing keys, DB/Redis/S3 credentials, CDN purge API tokens, and preview token
  signing material live in the platform secret store, never in the repo, images,
  browser bundles, or logs [Confirmed baseline].
- CDN purge credentials are held only by `apps/worker` and scoped to the distribution.
  The delivery module has no purge credentials.
- API keys (future) and integration credentials are out of scope here; if added they
  follow the hashing/encryption baseline.
- Public manifests contain no secrets by construction (allowlist builder) and no
  preview tokens. The preview session token travels only in the preview URL fragment and
  an `Authorization` header to the API; it never appears in paths, query strings, public
  manifests, referrers, or logs. For iframe-mode previews the API issues a separate
  ephemeral preview manifest capability URL (256-bit secret, ≤ 10-minute TTL, GET only,
  `no-store`, cookie-less, read-only, scoped to that one draft manifest). It is not a
  session or preview bearer token, grants no admin access, is never placed in a public
  manifest, and its secret is redacted from logs.

### 10.6 Allowed embed domains (soft control, not a security boundary)

Admins may set `allowedDomains` (hostnames such as `example.com`, `*.example.org`). The
value lives only on `Widget.allowedDomains` and is emitted into the live pointer
document; it is not stored in manifests or versions. `PUT .../embed-domains` writes the
column, emits `widget.embed_domains_updated`, and purges/invalidates the pointer, so the
change takes effect within the pointer cache bounds (30 s browser / 60 s edge after
purge, same as any pointer change) without creating a version or republishing.

The loader evaluates the policy against the page that is actually running it: the
current document's `window.location.hostname` for the normal top-level script-tag embed.
If the loader document is itself framed, the hostnames in `location.ancestorOrigins` are
checked as well where the browser supports it. **`document.referrer` is not used as the
embedding page identity**: it describes the previous navigation, not the page the widget
is on, and would wrongly block direct visits (and is unsupported/empty in common cases).
Matching is hostname-only: lowercase ASCII/IDNA (punycode), exact hostname or wildcard
`*.example.org` matching subdomains but not the apex, ports ignored, and IP literals
allowed only as exact matches; invalid patterns are rejected at PUT. Preview shells and
the preview frame bypass the public domain policy. When no host matches, the loader
declines to mount with `DOMAIN_NOT_ALLOWED` (the check is soft: the host page's own
scripts and server-side fetchers can bypass it, and manifests/assets are directly
fetchable). It is an attribution and casual-misuse deterrent, not access control; the UI
and docs must say so. Real access control for public embeds would require signed embed
tokens and key distribution; the Project Owner has deferred signed embed tokens to
post-v1 and approved soft enforcement for v1 (owner decision 2026-12-31, §17.3 and the
[approval record](reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record)).
Browser tests cover Chromium, Firefox, and Safari (top-level and nested-frame cases).

### 10.7 Privacy

- Drafts and version history are visible only to workspace members.
- Publishing makes the normalized config and referenced assets world-readable; the
  publish confirmation and editor state this plainly. Personal data, private URLs, or
  secrets must not be placed in widget config.
- Published manifests and assets are immutable and edge-cached for a year. Unpublishing,
  deleting, or rolling back stops new pointer resolution, but anyone who already fetched
  (or cached) a manifest or asset URL may still be able to retrieve it. Content must be
  treated as published at the moment of the first publish; retraction depends on cache
  expiration or an emergency CDN purge, which is best-effort and not guaranteed against
  third-party caches.
- Logs never contain config bodies, session cookies, CSRF tokens, preview tokens,
  password-reset links, or full request headers. Public delivery logs aggregate by
  `publicId` prefix/route and status; no IP addresses in application logs beyond
  short-lived rate-limit keys (hashed where stored in Redis beyond the request).
- Client-side embed telemetry (if enabled) is optional, sampled, rate-limited, contains
  no URL/referrer/user data, and reports only error codes and timing buckets.

---

## 11. Reliability and operations

### 11.1 Timeouts, retries, and limits

| Path | Timeout / limit | Retry policy | Backpressure |
|---|---|---|---|
| Admin API request | 10 s server timeout; publish DB lock wait ≤ 3 s, statement timeout ≤ 5 s | Client retries only with same `Idempotency-Key`; server never auto-retries a publish transaction | 429 with `Retry-After`; connection pool bounds; rate limits per user/workspace |
| CDN → delivery origin | 2 s connect / 5 s response [Proposed] | CDN retries idempotent GET once on another origin if available; `stale-if-error` for live pointer | Origin shield; WAF rate limits; bounded worker pool |
| Delivery origin → Postgres/Redis | 500 ms PostgreSQL query budget; 200 ms budget for Redis operations (rate limits; optional pointer cache only if later enabled) [Proposed] | Live-pointer reads use PostgreSQL by default; any later-enabled Redis pointer cache falls back to PostgreSQL on failure; no retry loop on DB errors | Timeouts fail fast to a generic 503/404; alerts |
| Loader → CDN pointer | 3 s, 4 KiB cap | 1 jittered retry for network/5xx/429; none for 404/410/4xx | Lazy mount; max concurrent mounts per page bounded by viewport |
| Loader/frame → manifest | 5 s, 320 KiB cap | 1 retry for network/5xx; one pointer refetch on hash mismatch | SRI script per type loaded lazily, deduplicated across instances |
| Outbox worker | Job timeout 30 s; per-row `nextAttemptAt` schedule | 10 attempts, exponential backoff with jitter (e.g. 5 s → 15 min); then `deadLetteredAt` + alert; manual retry clears the field after the cause is fixed. Direct enqueue uses `jobId = outbox.id`; duplicates are safe. | Queue concurrency bounded; sweeper claims due rows (`nextAttemptAt <= now()`, not processed/dead-lettered) in batches with `FOR UPDATE SKIP LOCKED` |
| Preview session | 10 min TTL; mint rate-limited | None | Redis memory bounded by TTL and per-user limits |

### 11.2 Consistency model

- **Admin reads** after a publish/rollback see the committed state (single primary
  database; read-your-writes).
- **Public reads** are eventually consistent with bound: origin is immediate after
  commit; the edge may serve a stale live pointer for up to its 60 s freshness lifetime
  (purge typically reduces this to seconds). Browsers receive only `Cache-Control:
  public, max-age=30` (no `stale-while-revalidate`/`stale-if-error`), so after the edge
  has the new pointer a browser observes it within 30 s; edge-only
  `stale-while-revalidate`/`stale-if-error` never extend browser staleness. During an
  origin outage the edge may serve its last cached pointer for up to 24 h
  (`stale-if-error`); a new version cannot propagate until the origin recovers or the
  entry is purged. Manifests are immutable: once a version exists, its URL is stable
  while the version is retained, and its bytes never change.
- Rollback is therefore not a synchronous "flush the world" operation; under normal
  operation the UI reports "live at origin; propagation up to about 90 seconds in the
  worst case without purge" (60 s edge freshness + 30 s browser freshness) and shows the
  exact live version from the admin API. It also states the origin-outage caveat above.

### 11.3 Degradation matrix

| Dependency down | Admin publishing | Public delivery | Mitigation |
|---|---|---|---|
| Redis | Publishing, preview/publish permissions, and idempotency remain available (idempotency is stored in PostgreSQL); endpoint rate limiting degrades to per-instance in-memory buckets and logs a warning; preview session minting/reading fails with `503` because preview sessions live in Redis | Live-pointer delivery reads PostgreSQL directly (no Redis pointer cache in the initial implementation; if an optional cache is later enabled it falls back to PostgreSQL); rate limiting degrades to edge/WAF controls plus local buckets | Monitored; Redis is not a source of truth; automatic failover |
| PostgreSQL primary | Publishing, rollback, preview minting fail with `503 SERVICE_UNAVAILABLE` | Edge-cached pointer/manifests continue; origin misses fail | Managed HA/failover; `stale-if-error` on pointer; DR runbook |
| CDN purge API | Publishes succeed | Old pointer served until TTL expires (≤ 60 s edge) | Outbox retries; alert after threshold; TTL is the safety net |
| Origin storage/assets CDN | Existing cached assets serve | New asset URLs may fail until storage/CDN recovers | Assets uploaded before publish; publish fails fast if scan/storage unavailable |
| Worker/queue | Publishes succeed; side effects delayed | No direct impact (TTL bounds staleness) | Outbox sweeper; alert on unprocessed oldest age |
| AI service | Authoring assistance unavailable | No impact | AI is not on the publish path; editor shows real error |
| Preview Redis | Preview unavailable | No impact | Preview is non-critical; editor can still save/publish after normal validation |

Rate-limit policy details: public GET limits at the edge are keyed per source IP and per
(source IP, `publicId`) with generous bursts. A **shared per-`publicId` hard quota must
not reject cached traffic**, because an attacker could exhaust a popular widget's bucket
and deny service to every legitimate visitor; aggregate per-`publicId` thresholds exist
only as origin-protection signals at high water marks (or for cache-miss accounting) and
are not a per-visitor rejection quota. Preview endpoints are additionally limited per
user/workspace and per capability token with a per-user preview quota. Admin mutation
limits are per-user and per-workspace. Limits are configuration, not hidden product
quotas, and 429 responses include `Retry-After` and a documentation link. Local
in-process fallback buckets are a safety net when Redis is unavailable; the edge/WAF
remains the primary layer for public traffic.

### 11.4 Backups and disaster recovery

- PostgreSQL: managed automated backups + point-in-time recovery; target RPO ≤ 5 min,
  RTO ≤ 1 h [Proposed]. Restore drills at least quarterly; restore runbook verifies row
  counts, newest audit timestamp, and a sample of live pointers against CDN-observed
  behavior.
- Object storage / published asset bytes: published assets are not reproducible from
  source + database, so they need their own durability path — bucket versioning **plus**
  cross-region replication or an independent backup, with the same proposed RPO ≤ 5 min
  target. Lifecycle rules must never expire or overwrite an object referenced by any
  retained version (assets are content-addressed and immutable; GC is driven by
  `WidgetVersionAsset` pins, not by age). Static SDK artifacts are reproducible from git
  + CI, so they do not need backups as a source of truth, but released bundles
  referenced by retained versions must remain retrievable from storage even if older
  than the current build.
- Redis: no durable state beyond queues; queues are reconstructible from the outbox.
  Preview sessions and caches are ephemeral by design.
- DR region: not required for v1; single-region primary PostgreSQL with CDN global edge
  and a tested restore. Published asset bytes still need off-region protection (asset
  bucket replication or backup) as above. Revisit a full multi-region setup when
  measured availability or compliance requires it.
- Restore drill scope: PostgreSQL PITR validation, newest audit timestamp, live-pointer
  spot checks against CDN behavior, asset-byte availability and sha256 spot checks for a
  sample of live/recent versions, then purging all live-pointer cache entries.

### 11.5 Runbooks (summaries; full runbooks live in `docs/deployment`)

1. **Bad version is live.** Admin uses Rollback to the last known-good version. Verify
   the admin API reports the pointer; optionally purge the pointer URL manually through
   the worker/CLI if purge is lagging. Do not edit versions. Post-incident: fix draft,
   publish a new version (number continues upward).
2. **Publish failing broadly.** Check API error-rate dashboard and traces by error code;
   pause deploys via feature flag if caused by a release; publishing is synchronous and
   reversible by rolling back the API deployment (schema is expand-only). If the registry
   build artifact is inconsistent with the API, redeploy the matched release.
3. **CDN purge failing.** Confirm outbox lag and purge error metrics. The pointer TTL
   bounds staleness; escalate to CDN provider. Do not bypass the CDN for normal traffic.
4. **Stuck outbox.** Inspect oldest unprocessed rows and `lastError`; the sweeper is
   idempotent and safe to re-run. Dead-lettered events are retried manually after fixing
   the cause.
5. **Type must be retired.** Confirm no live pointer references the type and no retained
   version of an active widget requires it for rollback, or migrate those widgets first.
   Retiring a type while a live widget uses it requires an incident process, not a silent
   registry deletion.
6. **Suspected tenant data exposure in a public manifest.** Rotate the widget's public
   ID or unpublish immediately; purge pointer URLs; audit access logs for the manifest
   URLs; follow the security incident process. Remember immutable manifests already
   fetched remain cached — treat leaked public content as disclosed and rotate/remove at
   origin; CDN purge of manifest URLs may be possible as an emergency exception.
7. **Database restore.** Follow PITR restore, point API config at the restored primary,
   validate, and replay outbox for cache invalidation. Because public pointers may be
   stale relative to restored data, purge all live pointer tags after restore.

---

## 12. Performance and scale

### 12.1 Workload assumptions [Assumption — validate in staging]

- 100k widgets across 10k workspaces; ~1k publishes/day with peak 20 publishes/s.
- Public traffic dominated by live-pointer reads and immutable manifests; target ≥ 95%
  edge hit ratio on pointers and ≥ 99% on manifests at steady state.
- Typical manifest 2–20 KiB; p99 near 64 KiB; hard cap 320 KiB serialized.
- A single embed page hosts 1–5 widgets; a large page may host more; loader overhead is
  paid once per page, type bundles once per type/version per page.

### 12.2 Caching layers

| Layer | What | TTL / invalidation | Notes |
|---|---|---|---|
| Browser HTTP cache | Live pointer | `Cache-Control: public, max-age=30` only | Per-browser staleness bound after edge update; browsers must not receive the edge SWR/SIE directives |
| CDN edge | Live pointer | `CDN-Cache-Control: max-age=60, stale-while-revalidate=300, stale-if-error=86400`; purge by tag/URL via outbox | Negative responses not cached; CDN consumes edge directives and does not forward them to browsers |
| CDN edge | Immutable manifest | `max-age=31536000, immutable`; never purged | URL contains deliveryId, version, and manifest hash |
| CDN edge | Static SDK bundles | Loader 1 h edge + purge on deploy; hashed chunks/bundles 1 y immutable | Assets deployed before API references them; SRI-protected script loading |
| CDN edge | Public assets | 1 y immutable, content-addressed | Separate cookie-less hostname |
| Redis | Live-pointer cache | **Disabled initially** — pointer reads use PostgreSQL (owner decision 2026-12-31). Enabled only if load testing demonstrates need and budget benefit; when enabled: ≤ 60 s TTL, invalidated on publish/rollback/unpublish/delete/rotation/embed-domain change via outbox, fallback to PostgreSQL on Redis failure | Redis is never the sole state; no pointer-cache dependency in the initial implementation |
| Redis | Preview session manifest | 10 min TTL | Never shared across origins/users; iframe-mode capability URL uses a separate random secret scoped to the same manifest |
| Postgres | Rows + indexes | n/a | Delivery queries are unique-index point lookups by `publicId` (pointer) and `(deliveryId, versionNumber)` (manifest) |

### 12.3 Performance budgets and scaling path

- **Publish path:** validation (schema-dependent, bounded by 256 KiB config) + asset
  lookups batched in one query + one transaction touching a handful of rows. Avoid
  per-asset queries; avoid queue waits. Target p95 ≤ 500 ms at origin.
- **Delivery path:** live pointer is one indexed PostgreSQL lookup by `publicId` joined
  to the version row (no Redis pointer cache in the initial implementation; a Redis cache
  is added only if load testing demonstrates need and budget benefit — owner decision
  2026-12-31); manifest is one indexed lookup by `(deliveryId, versionNumber)` and hash
  comparison; responses are small. Flow control at the CDN and API keeps origin load
  bounded.
- **Scaling out:** stateless API replicas behind a load balancer; CDN handles global
  read fan-out; PostgreSQL read replicas are not needed for v1 but the delivery queries
  are read-only and could use one if measured; moving delivery to a dedicated read-only
  deployment is an operational change, not a new service, until evidence justifies
  otherwise.
- **Load test plan:** k6 scenarios for (a) publish/rollback mixed workload at target
  peak with realistic config sizes, (b) pointer/manifest origin reads with Redis
  enabled and disabled, (c) embed page with multiple widgets and lazy loading in
  Playwright/Chromium, (d) cache stampede after a popular widget publish. Record actual
  results; do not treat the targets in this document as verified until then.

---

## 13. Observability

### 13.1 Structured logs

JSON logs with `timestamp`, `level`, `service`, `env`, `requestId`, `traceId`, `route`,
`status`, `durationMs`, and safe identifiers (`workspaceId`, `widgetId`, `publicId`,
`versionNumber`). Never log config bodies, session cookies, CSRF/preview tokens, auth
headers, or full referrers. Publish/rollback logs include outcome, version numbers,
`contentDigest`/`manifestHash` prefixes, and error codes. Delivery logs are sampled for
cache hits (edge logs are primary) and complete for origin errors.

### 13.2 Metrics (Prometheus-compatible)

| Metric | Type | Labels | Purpose |
|---|---|---|---|
| `publishing_publish_requests_total` | counter | `result` (`created`,`noop`,`validation_error`,`conflict`,`error`) | Publish outcomes |
| `publishing_publish_duration_seconds` | histogram | `result` | Publish SLO |
| `publishing_rollback_requests_total` | counter | `result` | Rollback outcomes |
| `publishing_rollback_duration_seconds` | histogram | `result` | Rollback SLO |
| `publishing_outbox_unprocessed_age_seconds` | gauge | — | Side-effect lag |
| `publishing_outbox_failures_total` | counter | `event_type` | Purge/effect failures |
| `publishing_cdn_purge_requests_total` | counter | `result` | CDN purge health |
| `delivery_pointer_requests_total` | counter | `result`,`cache` | Origin load, 404 spikes |
| `delivery_manifest_requests_total` | counter | `result` | Origin load, 404/hash errors |
| `delivery_request_duration_seconds` | histogram | `route`,`cache` | Delivery latency |
| `delivery_cache_hit_ratio` | gauge (from logs) | `asset` | Edge efficiency |
| `preview_sessions_created_total` | counter | — | Usage/abuse |
| `embed_client_errors_total` (optional telemetry) | counter | `code` | Loader/runtime failures by code (no PII) |
| `audit_events_total` | counter | `action` | Security/audit volume |

Resource metrics (CPU, memory, DB connections, Redis latency, queue depth) come from
standard infrastructure exporters.

### 13.3 Traces

OpenTelemetry spans across API, Prisma/PostgreSQL, Redis, and worker jobs: `publish`
span with child spans for auth, registry resolution, validation, asset check, DB
transaction, and outbox enqueue; `rollback` span; `delivery.pointer` and
`delivery.manifest` spans with low sampling (e.g. 1–5%) to keep cost proportional to
traffic; 100% sampling for errors. Trace context is propagated from the dashboard request
through outbox jobs where practical. Public delivery never traces user-identifying data.

### 13.4 Alerts (proposed thresholds; tune after baseline)

- Publish 5xx/error rate > 2% for 5 min, or p95 latency > 1 s for 10 min.
- Rollback/unpublish error rate > 0 for 5 min.
- Oldest unprocessed outbox event > 5 min, or dead-letter count > 0.
- CDN purge failure rate > 5% for 10 min.
- Delivery origin 5xx > 0.5% for 5 min, or pointer 404 rate spikes > 5× baseline
  (indicates pointer/manifest inconsistency or bad clients).
- PostgreSQL failover/replication lag above target; Redis unavailable.
- Embed client `MANIFEST_HASH_MISMATCH` or `POINTER_INVALID` rate above threshold.

### 13.5 Audit events

Listed in §8.2. Audit records include actor, action, resource, workspace, request ID,
timestamp, and safe metadata such as from/to version numbers. For public-ID rotation,
both the old and new `publicId` values are recorded because public IDs are public (not
secrets). Preview session tokens and preview manifest capability secrets are never
recorded. Admins can query audit events for a widget through an API/endpoint owned by the
audit module (not detailed here); export/shipping to an immutable store is a follow-up.
The audit table is append-only by application design; Phase 0 adds a no-update/no-delete
trigger or restricted grants for the application role.

---

## 14. Deployment and rollout

### 14.1 Build and release ordering

1. CI builds `packages/widget-core` registry snapshot, type bundles, runtime chunks,
   and loader; computes SRI hashes and content hashes; runs schema/migration/manifest
   compatibility tests and bundle-size checks.
2. Static artifacts are uploaded to object storage/CDN under immutable hashed names;
   the loader at `/sdk/v1/loader.js` is updated and purged. Verify all manifest-referenced
   URLs return 200 with expected hashes before the API can emit references to them.
3. Deploy database migrations (expand-only for this feature: new tables/constraints) via
   the migration job; Prisma migrations are committed and reviewed [Confirmed].
4. Deploy `apps/api` and `apps/worker` from the same release; confirm health checks and
   registry build-artifact compatibility (API refuses to start or reports unhealthy if
   configured bundle URLs from its build manifest are not present in the static
   artifact index).
5. Enable feature flags per environment, then per workspace cohort.

Rollback of a deployment: previous API/worker image remains deployable because schema
changes are expand-only and manifests are versioned. Static artifacts are never
overwritten at hashed URLs, so old manifests keep working. A widget rollback is a
runtime operation and does not require a deploy.

### 14.2 Feature flags [Proposed]

| Flag | Purpose | Default |
|---|---|---|
| `publishing_enabled` | Master switch for create/publish routes | Off until phase 2 exit |
| `rollback_enabled` | Exposes rollback/unpublish/rotate controls and routes | Off until phase 3 exit |
| `iframe_runtime_enabled` | Allows publishing registry types with iframe runtime and issuing iframe-mode preview manifest capabilities | Off until all Phase 4 security activation gates and a **separate human security approval** are complete (owner decision 2026-12-31) |
| `preview_sessions_enabled` | Enables preview minting | On with publishing |
| `embed_allowed_domains_enabled` | Enables soft domain check | Off initially; soft enforcement is the approved v1 policy once enabled (signed embed tokens deferred to post-v1) |
| `client_telemetry_enabled` | Optional sampled error beacon | Off initially |

Flags are evaluated server-side for admin routes and baked into build/served artifacts
for loader features where relevant (the loader checks the manifest's runtime mode
regardless; flags never allow a config to choose a mode).

### 14.3 Staged rollout

- Phase gates correspond to §18. Each phase ships behind a flag to internal/test
  workspaces first, then a small beta cohort, then all workspaces.
- Before enabling publishing for a cohort: verify dashboards, alert routing, runbooks,
  and a rollback drill in staging (publish v1, publish v2, roll back to v1, confirm
  propagation timing, confirm draft unchanged).
- Public traffic ramp: start with internal test pages, then beta embeds; watch error
  codes, CDN hit ratio, origin latency, and purge failures.
- No production deployment, migration on production, or secret rotation is performed
  without explicit human approval [Confirmed].

### 14.4 Migration order and compatibility gates

- New tables and constraints in one baseline migration; future changes expand then
  contract. The immutability trigger is created in the baseline migration.
- API must not emit a new `manifestVersion` or reference a registry type version until
  the loader/runtime supporting it is deployed to the CDN and verified. The API reads
  the build's registry manifest, so mismatch is detectable at boot.
- CI gate: every registry schema version and every manifest major that has ever been
  released to production must have (a) a contract/migration fixture and (b) a runtime
  render snapshot or loader compatibility test. A release that would remove support for
  a manifest major still referenced by any retained version, or for a schema version
  still needed by a retained version, fails CI unless the explicit retirement process
  has been executed.
- Required runtime topology before enabling public/preview/iframe features: production
  preview shell, preview manifest host, and frame host on registrable domains separate
  from the dashboard/API; CDN verified to strip edge-only directives; `/sdk/...` sends
  `Access-Control-Allow-Origin: *`; preview manifest host access logging redacts the
  capability secret.

---

## 15. Cost and abuse controls

### 15.1 Cost drivers

- **CDN egress** for loader/runtime bundles, manifests, and public assets is expected to
  dominate. Cache hit ratio, bundle size budgets, and long immutable TTLs directly reduce
  cost.
- **Origin compute** for delivery cache misses and for publishing. Publishing is
  low-volume and synchronous without extra services; delivery stays cheap through edge
  caching.
- **PostgreSQL storage** grows with versions (text manifests) and audit logs; each
  version is bounded by 320 KiB, typical much smaller. Asset storage is managed by the
  asset design (scanning/storage quotas).
- **Redis** holds small cached documents, rate-limit counters, queues, and preview
  sessions with TTLs.
- **AI inference** happens only during authoring, is bounded, and is not a publish
  dependency; its cost is attributed to the generation design, not to delivery.

### 15.2 Abuse safeguards (no artificial product limits)

- Per-IP and per-(IP, `publicId`) buckets plus per-user/per-workspace admin rate limits
  at edge and origin; aggregate per-`publicId` thresholds are origin-protection signals
  only and never a shared rejection quota for cached traffic (no victim-widget
  starvation); 429s are explicit and documented.
- Request/config/manifest size caps and JSON depth limits protect CPU and memory.
- Publish and preview-session rate limits stop scripted version spam; rollback/rotate
  are admin-only and audited.
- Outbox/queue concurrency bounds and worker retry caps prevent runaway effects.
- Public ID rotation lets an admin shed abusive traffic associated with a widely scraped
  embed.
- Soft embed-domain check deters casual unauthorized embedding.
- Optional client telemetry is sampled and capped to avoid turning observability into a
  cost or privacy problem.

The core product remains free to use with no forced branding or artificial
widget/view limits [Confirmed]; limits here are operational and visible, and a workspace
approaching storage or publish-rate thresholds receives a clear error and dashboard
guidance rather than silent throttling.

---

## 16. Alternatives and trade-offs

| # | Alternative | Why not chosen (for v1) | Trade-off / when to revisit |
|---|---|---|---|
| A1 | Mutable published widget row overwritten on each publish | No history, no audit-grade immutability, rollback impossible, cached manifests can tear | Simpler schema; revisit never for published data |
| A2 | Rollback = republish an old version's config as a new version | Requires validation/assets/registry to still pass, creates confusing duplicate versions, slower; a rollback should work even if an asset provider is having a bad day | Pointer rollback chosen. Roll-forward remains available (restore to draft + publish) |
| A3 | Multiple drafts / branches / channels per widget | More UI and data complexity before there is demand | Single draft + immutable versions covers the core journey; channels are future work (N7) |
| A4 | Single stable manifest URL with CDN purge on publish | Correctness depends on purge latency; stale or partially purged caches serve old content; harder to prove heap/edge consistency | Two-tier pointer + immutable manifest. Revisit if pointer round-trip latency proves material |
| A5 | Server-render widget HTML once at publish and serve static HTML | Freezes markup and breaks theme/responsive/accessibility updates in renderer code; CSP and asset inlining complexity; still needs JS for interactivity | Manifest + trusted runtime chosen. A future "static snapshot" type could be a registry type |
| A6 | User JS / arbitrary HTML templates executed on our origin or host page | Violates security baseline; enables account takeover, XSS, crypto-mining | If custom code is ever offered, it runs only in sandboxed iframe mode with no same-origin, or not at all |
| A7 | Pin a fully self-contained renderer bundle snapshot inside every published manifest | Guarantees rendering even if runtime code changes but bloats storage and duplicates code/assets per version, and forces deployment of every historical bundle forever | Pin type version + bundle URL and enforce runtime compatibility (ADR-0003); bundle URLs are immutable so retention is manageable |
| A8 | Migrate published versions in place when schemas evolve | Breaks immutability, invalidates manifest hashes and CDN caches, makes rollback render differently than what was published | Never. Published manifests are read-only; forward migration happens in memory/tested chains |
| A9 | Separate microservice for public delivery | Adds deployment, network, and consistency overhead before load requires it | Modular `DeliveryModule` behind CDN; split only with measured need |
| A10 | Store canonical manifest in JSONB | JSONB normalizes key order/number formatting, so re-serialized bytes can differ from what was hashed | Store canonical text; hash bytes once |
| A11 | Strictly reject schema-invalid draft saves | Loses work-in-progress and complicates AI proposals/editing | Save WIP with validation report; strict at preview/publish |
| A12 | Redis/CDN purge only after publish, no TTL safety net | Purge failures leave stale pointers indefinitely | TTL-bounded pointer + best-effort purge |
| A13 | Iframe with `allow-same-origin` + `allow-scripts` for convenience | Explicitly forbidden for untrusted content; would expose same-origin APIs, storage, and cookies | Opaque-origin handshake protocol (ADR-0004) |

---

## 17. Risks, assumptions, and open questions

### 17.1 Risks

| ID | Risk | Likelihood / impact | Mitigation / follow-up |
|---|---|---|---|
| R1 | Registry/runtime compatibility drift breaks old published versions after a release | Medium / High | ADR-0003 CI fixtures and snapshot tests for every released schema; deploy bundle before API; retention policy for bundles |
| R2 | CDN caches a stale live pointer longer than expected or purge API fails | Medium / Medium | TTL hard bound; outbox retries and alerts; runbook for manual purge; test cache behavior in staging |
| R3 | Sandboxed iframe messaging bug enables spoofed resize/lifecycle or frame breakout | Low / High | No `allow-same-origin`; source + nonce + schema + range checks; dedicated security review and Playwright attack tests before enabling `iframe_runtime_enabled` |
| R4 | Config contains personal data authors did not realize is public | Medium / Medium | Clear publish confirmation, docs, manifest allowlist, no private fields; no automated PII detection promised |
| R5 | Idempotency/race bug produces duplicate version numbers or lost updates | Low / High | Row lock, unique constraints, revision preconditions, concurrency tests |
| R6 | Public asset URLs abused/hotlinked or old versions depend on deleted assets | Medium / Medium | Cookie-less asset CDN, version-asset pinning, GC checks, optional domain check; cost alerts |
| R7 | Releasing a type version whose old schema migration is wrong | Low / High | Migration fixtures, snapshot rendering tests, CI gate; drafts blocked visibly on migration failure, published versions untouched |
| R8 | Free-tier cost growth from viral embeds | Medium / Medium | Edge caching, budgets, transparent operational rate limits, cost dashboards; no artificial product limits |
| R9 | Browser API differences (Shadow DOM, adoptedStyleSheets, observers) | Medium / Medium | Feature detection with fallback; browser matrix tests; scoped `<style>` fallback inside shadow root |
| R10 | Scope creep into analytics/templates before publishing is solid | Medium / Medium | Phased plan in §18; publishing acceptance criteria are the gate |

### 17.2 Assumptions

- **A-1** The trusted registry ships with the application build (compile-time), not in
  the database. If registry metadata must be editable at runtime, a new design/ADR is
  required.
- **A-2** Configs are structured JSON; rich-text fields are limited to allowlisted,
  sanitized content. No widget type in v1 requires user-authored script.
- **A-3** Single PostgreSQL primary in one region is sufficient for v1; CDN provides
  global read performance.
- **A-4** Uploaded assets are immutable after upload; editing an image creates a new
  asset. This is what makes pinning and immutable URLs safe.
- **A-5** The dashboard is the only client of admin publishing routes in v1; public API
  keys for publishing are out of scope (a future ADR must add scoped tokens, CSRF
  alternatives, and idempotency semantics).
- **A-6** Workspace deletion/organization erasure is orchestrated by a higher-level
  workflow that invokes this module's purge path.

### 17.3 Decisions and remaining open questions

#### Owner-approved decisions (Project Owner, 2026-12-31)

| ID | Decision | Status |
|---|---|---|
| Q1 | Rollback permission: **workspace admins only**. Editors cannot rollback, unpublish, delete, rotate public ID, or change embed domains. | **Resolved — owner-approved** |
| Q2 | Allowed domains: **soft enforcement for v1**; signed embed tokens are deferred (post-v1). | **Resolved — owner-approved** |
| Q3 | Sandbox/preview topology: in production the preview shell, preview manifest host, and frame host MUST each use registrable domain(s) separate from the dashboard/API; subdomains only in local development. | **Resolved — acceptance condition C-07, owner-approved** |
| Q4 | Retention: **30-day soft-delete grace period and 12-month audit retention** (environment-configurable per the design). | **Resolved — owner-approved** |
| Q5 | Version-pinned embeds (`data-widgetforge-version`): deferred to **post-v1**; not in v1 scope. | **Resolved — owner-approved** |
| Q6 | Usage analytics: deferred to **post-v1**; not in v1 scope. | **Resolved — owner-approved** |
| Q7 | Live pointer caching: **PostgreSQL initially**; Redis pointer caching is enabled only after load testing demonstrates a need and budget benefit. Redis remains in the stack for queues, rate limits, and preview sessions. | **Resolved — owner-approved** |

The full approval record, including conditions C-01 through C-12, is in
[`reviews/widget-publishing-acceptance-review.md`](reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record).

#### Remaining open decisions — required before stated gates; do not invent defaults

| ID | Decision needed | Owner | Required before |
|---|---|---|---|
| Q8 / O-1 | Acceptable maximum asset upload limits (bytes, allowed media kinds, per-workspace quotas), scanning provider/antivirus pipeline, and post-publish quarantine/takedown owner and runbook. Until decided, publish requires an active asset that is `scanStatus = clean` of an allowed kind; no numeric limits or scanning vendor are assumed. | Asset design + Project Owner | Phase 2/3 exit (C-12) |
| O-2 | CDN and WAF provider selection and capability verification: `CDN-Cache-Control` or equivalent edge header policy, tag/URL purge, origin shield, per-IP rate limits, and browser/edge cache verification. No provider is assumed. | Project Owner/Platform | Phase 2 exit (C-04, C-09) |
| O-3 | Concrete production registrable domain names, DNS, and TLS certificates for dashboard, API, CDN, asset CDN, preview shell, preview-manifest host, and frame host (separate registrable domain[s] per C-07). No production domain names are assumed. | Project Owner/Platform | Before any production domain or preview/iframe exposure (C-07) |
| H-08 | Separate human security approval of ADR-0004 threat model, CSP/styling results, and iframe attack suite. The 2026-12-31 owner architecture approval does not satisfy this gate. | Human security approver | Before Phase 4 exit / enabling `iframe_runtime_enabled` |

---

## 18. Implementation plan

Phased, vertical slices. Each phase ends with the listed checks actually run and
reported; no phase is "done" on mock-only UI. Owners are specialist roles from
`.opencode/agents`.

### Phase 0 — Contracts and schema foundations

- Deliverables: build on the **owner-approved** ADR-0001…0004 and conditions C-01…C-12
  (recorded 2026-12-31; approval record in
  [`reviews/widget-publishing-acceptance-review.md`](reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record));
  finalize registry manifest types; pointer v1, manifest v1, and preview manifest
  envelope JSON schemas; error codes and DTOs (including `expectedLiveVersion` on
  publish/rollback and the idempotency fingerprint definition); baseline Prisma migration
  (tables, composite FKs, checks, partial indexes, immutability trigger, append-only
  audit enforcement, outbox scheduling/dead-letter columns); canonical JSON (JCS) +
  hashing helpers; outbox claim/retry/DLQ contract; registry fixture type (e.g. `faq`)
  with schema v1 and tests; hostname/topology config and CSP/ACAO templates; verified
  iframe styling/CSP mechanism and protocol validator test vectors (see the acceptance
  review §5 and §9).
- Dependencies: none (owner approval recorded; repository foundation plan in
  [`plans/repository-foundation-plan.md`](plans/repository-foundation-plan.md) is the
  implementation starting point).
- Exit criteria: migration applies cleanly on fresh PostgreSQL; trigger rejects version
  update; schema/contract/fixture tests pass (including identifier regexes, fingerprint
  vectors, and preview envelope); security review of data model, manifest allowlist, and
  idempotency/concurrency contracts; the Phase 0 requirements list in the acceptance
  review is complete.

### Phase 1 — Draft authoring loop

- Deliverables: `WidgetsModule`/`DraftsModule` routes for create/list/get/update draft;
  optimistic concurrency; structural bounds; validation report; pure GET with in-memory
  migrated view and `migrationPending`; migration persisted only on write paths; audit
  events for create/restore; auth/workspace guard test harness; minimal editor UI with
  autosave, error summary, loading/empty/error states.
- Dependencies: Phase 0.
- Exit criteria: all draft API tests pass (positive, invalid, conflict, cross-tenant,
  oversize, pure-GET revision stability, write-path migration); editor saves valid and
  invalid drafts and displays field errors; axe checks pass on the editor page.

### Phase 2 — Publish and public delivery (shadow DOM)

- Deliverables: publish transaction, version allocation, manifest builder + hashes
  (contentDigest over full manifest minus version/publishedAt), idempotency store scoped
  by workspace + principal; `DeliveryModule` live pointer and manifest routes with the
  browser/edge cache-header split, ETag, CORS, and `deliveryId`-keyed manifest URLs; CDN
  configuration (staging); loader + runtime + FAQ renderer with SRI-enforced classic
  script loading (no dynamic `import()`), manifest hash verification, and pointer-only
  allowed-domains check; lazy mount, duplicate protection, failure states, teardown;
  install snippet UI; outbox event write + basic worker purge; feature flag
  `publishing_enabled`.
- Dependencies: Phase 1; staging CDN and object storage; loader build pipeline.
- Exit criteria: publish creates v1 atomically, no-op on unchanged republish writes
  audit + canonical draft revision with no outbox row, retry replays; pointer/manifest
  served with expected browser-versus-edge headers; Playwright embeds the widget on a
  test page with multiple instances and a tampered bundle is refused by SRI; cache TTL,
  stale behavior, and purge verified in staging with a real browser and edge; publish
  p95 measured against target.

### Phase 3 — Version history, rollback, lifecycle, and preview

- Deliverables: version list/detail; rollback, unpublish, soft delete/restore, public-ID
  rotation endpoints + admin UI dialogs; restore version to draft; `PreviewModule` +
  preview shell (Shadow DOM path) with bearer-header flow, fragment-only token,
  credential-isolated preview-origin CORS, and shared runtime path; full outbox worker
  (sweeper, retries, dead letter); purge worker with asset GC locking; allowed-domains
  persistence in pointer (flag off); `rollback_enabled` flag.
- Dependencies: Phase 2.
- Exit criteria: rollback moves pointer without changing draft or version numbers;
  rotation leaves manifest URLs/bytes working (rotate → rollback → load test);
  propagation timing measured; idempotent retries for every lifecycle mutation;
  cross-tenant denial for all new routes; preview DOM/a11y parity test with published
  output and proof that the preview origin cannot make credentialed admin requests;
  axe pass on history/rollback/publish dialogs.

### Phase 4 — Sandboxed iframe runtime and hardening

- Deliverables: frame shell origin and CSP (production and preview variants); preview
  manifest host + ephemeral preview manifest capability URL; iframe adapter and protocol
  v1 handshake; resize/error messaging with validation; registry build/CI compatibility
  gate; security hardening (headers, sanitizer fuzz corpus, ZAP baseline on
  preview/public origins); k6 load tests; dashboards and alerts; runbooks;
  domain-separated production topology; flag `iframe_runtime_enabled` (gates iframe-mode
  publication and iframe-mode preview).
- Dependencies: Phase 3; security review sign-off.
- Exit criteria: iframe security and preview tests pass (origin null required plus
  spoofed/oversized/nested/rapid messages, blocked capabilities, no session
  cookie/bearer token in messages, preview capability expiry/host-shape validation,
  preview frame `frame-ancestors` restricted to the preview origin, preview origin
  excluded from credentialed CORS, and the production frame CSP verified with the real
  styling and bundle-loading path in every supported browser); ZAP baseline has no
  high/medium findings unreviewed; load tests meet or explicitly revise proposed
  targets; runbooks exercised (rollback drill, outbox retry/DLQ, restore drill with
  asset spot checks scheduled).

### Phase 5 — Rollout and follow-ups

- Deliverables: beta cohort enablement, dashboards review, documentation in
  `docs/widgets` (embed installation, CSP guidance, publishing/rollback semantics,
  limits), post-launch tuning; open questions resolved and recorded as ADR amendments or
  new ADRs.
- Dependencies: Phase 4; explicit human approval for production changes.

Dependency summary: P0 → P1 → P2 → P3 → P4 → P5. Rollback UI can be developed in
parallel with P2 delivery once the contracts in P0 are frozen, but not enabled before P3
exit.

---

## 19. Acceptance criteria and test plan

> Status note: none of these tests exist or have been run. This section defines what
> must pass before the design can be called validated by implementation.

### 19.1 Acceptance criteria (traceable)

| AC | Criterion | Covers |
|---|---|---|
| AC-01 | A draft saved with invalid schema content persists and returns field-level validation errors; preview and publish reject it with the same error payload; valid content can be published. | FR-02, FR-03 |
| AC-02 | Publishing a widget atomically creates version 1, moves the live pointer, updates the draft to canonical config, and writes audit + outbox rows in the same transaction. An injected failure before commit leaves no version, pointer change, audit, or outbox row. | FR-05, FR-15, I2, I6 |
| AC-03 | Publishing unchanged draft content while it matches the live version returns `changed=false`, canonicalizes the draft with one revision increment, writes a `widget.publish_noop` audit record and idempotency record, and creates no version or outbox event; concurrent identical publishes with the same key + principal create exactly one version; concurrent distinct publishes serialize and allocate unique consecutive numbers; same key with different endpoint/body returns 409, same key by another principal is independent. | FR-05, FR-06 |
| AC-04 | Rollback to v1 sets the live pointer to v1 while the draft and all versions remain byte-identical; the next publish creates v(n+1), not v2. Rollback is idempotent and audited. | FR-10, D1 |
| AC-05 | Unpublish, soft delete, and public-ID rotation each make the old live pointer return `404 WIDGET_NOT_AVAILABLE` at origin immediately and produce a purge outbox event. After rotation, existing immutable manifest URLs in `/m/{deliveryId}/...` still return the same bytes; rotating does not change `deliveryId`, versions, or draft. | FR-11, D2 |
| AC-06 | A public embed of a published widget renders the manifest content in a Shadow DOM; two widgets on one page and duplicate loader script tags mount exactly once per container; a tampered type bundle is refused by browser-enforced SRI via an injected script element (dynamic `import()` is not used for bundles). | FR-08, FR-09 |
| AC-07 | Changing runtime mode in a draft/config/URL never changes how a widget renders; only the registry-resolved snapshot does. | FR-09, D3 |
| AC-08 | Preview of the same config produces the same rendered DOM (normalized) and accessibility tree as the published version; the preview origin receives no `Access-Control-Allow-Credentials`, cannot make credentialed admin API calls with a session, and preview tokens are minted only for authenticated Editor+ members. | FR-04, G5, T2 |
| AC-09 | An iframe-mode type runs with `sandbox="allow-scripts"` only, has an opaque origin, cannot read host DOM/cookies/storage, and only accepted handshake messages affect resize. Spoofed, malformed, oversized, or rapid messages are ignored without exceptions. Previewing an iframe-mode draft uses only an ephemeral unauthenticated preview manifest capability URL that works with `Origin: null`, is rejected after expiry, and is rejected when a production frame receives a non-preview host/path (or a preview frame receives an invalid one). | FR-09, T4, T5, D4 |
| AC-10 | Every admin route denies cross-workspace access with a 404-shaped response, and a non-member cannot discover whether a widget/version/public ID exists through admin routes. A direct database attempt to pin another workspace's asset into a version is rejected by the composite workspace-scoped foreign keys. | FR-15, T1 |
| AC-11 | Old published manifests with prior schema versions still render correctly after the registry advances, proven by fixture/snapshot tests; drafts migrate forward without touching published manifests. | FR-13, D3 |
| AC-12 | Host fallback content is preserved when pointer fetch fails or the widget is unavailable; no infinite retries; state attributes and error events are emitted as specified. | FR-18 |
| AC-13 | The editor, history, publish confirmation, rollback dialog, and built-in widget pass axe-core checks and keyboard-only operation; reduced-motion preference is respected. | NFR accessibility |
| AC-14 | Delivery responses carry the specified headers: browsers receive `Cache-Control: public, max-age=30` with no SWR/SIE for the pointer, the edge consumes `CDN-Cache-Control` with SWR/SIE and does not forward it, immutable manifests are `max-age=31536000, immutable`, errors are `no-store`, no cookies are set, CORS is `*`, and manifests contain no workspace/user/draft identifiers, rotatable publicId, or secrets. | FR-07, T6, T12 |
| AC-15 | Publish, rollback, delivery, and outbox metrics/traces appear in staging dashboards; alerts fire in a fault-injection test (origin down, purge failure, outbox backlog). | NFR observability, §13 |
| AC-16 | `GET draft` never changes `revision`, stored config, or audit state; when the registry has advanced it returns the migrated view plus `migrationPending`, and migration is persisted exactly once by the next PUT, publish, or restore-draft. An editor with a stale tab is not preempted by a viewer's GET; a failed old-schema migration can be recovered by an explicit current-schema PUT. | FR-02, FR-13 |
| AC-17 | Changing `allowedDomains` updates only the pointer document (outbox purge + TTL), creates no version, and changes no manifest bytes; revoking/adding a domain takes effect for new/refreshed pointer reads within the stated cache bounds. | FR-14 |
| AC-18 | A cross-workspace asset pin is rejected by the database, asset GC waits for/re-checks under row locks, and a restore racing a purge is serialized by the widget row lock so either the purge is cancelled or the restore sees 404, never a half-deleted widget. | FR-11, FR-15, I5 |
| AC-19 | Idempotency fingerprint includes method, resolved workspace/widget/version path, canonical body, and `If-Match`: the same key plus same body for two different widgets never replays the first widget's response; a changed resource or precondition returns `409 IDEMPOTENCY_CONFLICT`; an expired key is atomically replaced at reservation and re-executes; the 24 h boundary and cleanup-race cases pass. | FR-06, T10 |
| AC-20 | With `expectedLiveVersion`, a publish racing a rollback (either commit order) returns `412 LIVE_VERSION_MISMATCH` to the stale operation with no writes; the dashboard always sends the field for publish and rollback; audit shows the winning operation. | FR-05, FR-10, I2 |
| AC-21 | `allowedDomains` uses the embedding document's hostname (top-level) and ancestor origins (nested frame) and never depends on `document.referrer`; allow/deny works in Chromium, Firefox, and Safari; preview bypasses the public policy; invalid domain patterns are rejected at PUT. | FR-14, T8, §10.6 |
| AC-22 | Flooding one popular `publicId` from attacker IPs does not cause legitimate visitors on other IPs to receive 429s for cached traffic; per-IP and per-(IP, publicId) buckets only; aggregate per-publicId thresholds never reject cached responses. | FR-17, T8 |
| AC-23 | ADR-0004 conditions hold: preview frame variant sends `frame-ancestors <preview-origin>` only; parent accepts frame messages only with `event.source === iframe.contentWindow` and `event.origin === "null"`; nonces bind resizes to an instance but are not treated as parent authentication; messages over 1 KiB, nested keys/arrays, non-finite values, or rapid floods are dropped; `parentOrigin` rejects wildcard/path/userinfo and `http://localhost` outside dev builds; the production frame CSP renders real styled widgets and SRI bundles (`Access-Control-Allow-Origin: *`) in every supported browser. | FR-09, T4, T5, D4, D12 |
| AC-24 | Outbox events delivered out of order or duplicated never regress state; retries respect `nextAttemptAt`; 10 failures set `deadLetteredAt` and alert; manual retry works; processed/dead-lettered rows are pruned after retention; rotation event purges both old and new public-ID pointer URLs. | §9.5, §11.1, I6 |
| AC-25 | Loader/runtime renders and rollback works for every released manifest major referenced by a retained version, proven by the loader × manifest-major compatibility matrix and render snapshots; unknown/unreleased majors fail closed. | FR-13, D3, §9.6 |
| AC-26 | The preview manifest envelope matches the Phase 0 JSON schema and is accepted only by the preview shell/frame variants; capability URLs expire with 404, honor per-user quota/rate limits, and appear redacted (hashed prefix or absent) in every access/application log and telemetry event. | FR-04, T15, §7.6 |

### 19.2 Test strategy by layer

- **Unit (Vitest):** canonical JSON/hash determinism; `contentDigest` equals SHA-256 of
  the manifest minus version/publishedAt and changes when type version, schema version,
  runtime mode, bundle URL, or SRI value changes (and not when `allowedDomains` changes);
  registry resolution including runtime mode and bundle allowlist; strict schema
  validation + unknown-field rejection; sanitizer allowlist corpus; migration chains
  with fixtures for every released schema version; manifest/pointer builders and
  contract snapshots; iframe message validators (type, nonce, ranges, rate); cache-header
  helpers (asserting browsers never receive SWR/SIE); URL and identifier validation
  (`publicId`, `deliveryId`, `previewSecret`, and every example fixture against its
  regex).
- **Integration (Supertest + real PostgreSQL/Redis in containers):** publish atomicity
  with injected mid-transaction failure; trigger immutability; concurrency (parallel
  publishes, publish vs rollback, duplicate idempotency keys, key scope by principal);
  idempotency replay and fingerprint conflict (different widget ID, different
  precondition header, different body, same key by another principal, expired-key
  replacement at the 24 h boundary); publish/rollback compare-and-set race in both
  commit orders; no-op publish writes audit + draft revision, no outbox;
  outbox retry schedule/dead-letter/manual retry/pruning and out-of-order/duplicate
  invalidation; rollback/unpublish/delete/restore/rotate state including
  rotate → rollback → manifest read; pure `GET draft` (revision unchanged, no audit)
  followed by write-path migration once; outbox sweep and idempotent effects; preview
  token mint/consume/expire and preview-origin CORS without credentials; cross-workspace
  denial suite for every route; cross-workspace asset-pin FK rejection; purge/restore
  race under lock; rate-limit responses; negative-cache behavior (no caching of 404/5xx
  at origin).
- **Contract tests:** pointer `pointerVersion: 1`, manifest `manifestVersion: 1` JSON
  schema; manifest has `deliveryId` and no `publicId`/`allowedDomains`; pointer has
  `allowedDomains`; additive-only diff check for v1 fields; loader compatibility matrix
  (loader version × manifest version); registry→API build manifest consistency.
- **Browser (Playwright):** embed on a static test site and a host page with a strict
  CSP; multiple widgets/duplicate loaders; lazy mount; SPA dynamic insert/unmount;
  rerender cleanup (no leaked listeners/observers); failure/fallback states; allowed
  domains from the pointer (top-level hostname and nested-frame ancestor origins in
  Chromium, Firefox, and Safari; referrer-independent); tampered-bundle SRI refusal
  (served with a wrong hash) and missing-ACAO SRI failure for both Shadow DOM and iframe
  paths; iframe sandbox attack suite (host DOM/cookie access attempts, spoofed messages
  from a hostile sibling frame, nonce mismatch, oversized/nested/rapid messages,
  `event.origin` not `"null"` rejection, preview frame `frame-ancestors` enforcement,
  production frame CSP rendering real styled widgets in each supported browser); iframe
  preview via ephemeral capability URL with `Origin: null`, expiry, and host/path
  validation; preview-origin request to an admin route cannot use the user's session;
  publicId-starvation rate-limit scenario; XSS payload corpus through every content
  field; invalid preview/publish dialogs; keyboard and screen-reader sanity; axe-core.
- **Security:** threat-model review of this design before phase 2 and again before
  enabling iframe mode; OWASP ZAP baseline active scan against preview and public
  origins; secret scanning; dependency audit; log redaction tests; verify real-browser
  cache behavior for the pointer (no stale browser reuse beyond 30 s after edge update;
  edge-only SWR/SIE not forwarded).
- **Performance (k6):** publish/rollback mixed load at target peak; delivery origin
  reads with Redis on/off; stampede after a popular publish; cache-hit measurement in
  staging; compare results against §4 and record actual numbers; revise targets if
  evidence differs.
- **Accessibility (axe-core + manual):** editor pages, publish confirmation, version
  history, rollback dialog, install snippet, preview shell, and each built-in widget's
  ready/error/unavailable states.

### 19.3 Security and tenant-isolation regression suite

At minimum, automated tests must prove: a member of workspace A cannot list, read,
update draft, publish, rollback, unpublish, delete, rotate, preview, or restore-draft
any resource in workspace B (all return the same 404 shape as a nonexistent resource);
a public ID from one workspace cannot be used on admin routes to find its workspace; a
forged preview token cannot mint or read manifests; an invalid `publicId`, `deliveryId`,
or manifest tuple returns 404 without touching the database; a version row cannot be
updated even by direct SQL through the application role; `manifest` in the database
always hashes to `manifestHash`; the composite FKs reject a `WidgetVersionAsset` row
whose asset belongs to another workspace; the preview origin cannot make credentialed
admin API requests (no `Access-Control-Allow-Credentials`, no dashboard session in the
preview shell); preview manifest capability URLs are read-only, expire, and are scoped
to one manifest; an iframe preview frame rejects manifest URLs that do not match the
allowed preview host/path shape, and a production frame rejects non-CDN URLs.

---

## 20. References

- [`AGENTS.md`](../../AGENTS.md) — engineering constitution (product mission, stack,
  hybrid runtime, multi-tenancy, testing, change safety).
- [`docs/architecture/templates/system-design-template.md`](templates/system-design-template.md)
  — structure followed by this document.
- [`.opencode/commands/design-system.md`](../../.opencode/commands/design-system.md) —
  workflow used to produce this design.
- [`.opencode/skills/system-design/SKILL.md`](../../.opencode/skills/system-design/SKILL.md)
  and [`.opencode/skills/widget-security/SKILL.md`](../../.opencode/skills/widget-security/SKILL.md)
  — design sequence and widget security checklist.
- ADRs: [0001](decisions/0001-immutable-widget-versions-and-live-pointer.md),
  [0002](decisions/0002-two-tier-public-manifest-delivery.md),
  [0003](decisions/0003-registry-pinned-runtime-compatibility.md),
  [0004](decisions/0004-opaque-origin-sandboxed-iframe.md).
- Relevant external standards: RFC 8785 (JSON Canonicalization Scheme), RFC 9111 (HTTP
  Caching), Subresource Integrity, Content Security Policy Level 3, HTML Living Standard
  `sandbox`/`postMessage`, WCAG 2.2, OWASP ASVS. External links are references for the
  implementing team, not fetched or verified as part of this document.
