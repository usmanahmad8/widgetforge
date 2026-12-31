# ADR-0002: Two-tier public manifest delivery behind a CDN

- Status: Accepted — **owner-approved with conditions C-01 through C-12 on 2026-12-31**
  (conditions remain implementation/verification gates; approval record in
  [`../reviews/widget-publishing-acceptance-review.md`](../reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record))
- Date: 2026-12-31
- Decision participants: WidgetForge architecture lead; principal architect, application
  security architect, database architect, and CDN/infrastructure architect acceptance
  review (AI-assisted); **approved by the WidgetForge Project Owner (human) on
  2026-12-31**
- Related design: [`../widget-publishing-design.md`](../widget-publishing-design.md) §6,
  §7.3, §9.3, §12

## Context and problem

Embedded widgets are read anonymously at potentially high volume from arbitrary customer
websites. The public read path must be cheap, cacheable at the edge, resilient to origin
outages, and must reflect publish, rollback, unpublish, and public-ID rotation quickly.
Simple approaches force a trade-off between cache lifetime and freshness:

- A single stable manifest URL cached for a long time makes publish/rollback slow and
  depends on CDN purge working quickly and reliably.
- A single stable URL cached for a short time undermines edge efficiency and makes every
  widget load hit the origin.
- Pushing a rendered artifact to object storage per publish adds moving parts and still
  needs a mutable pointer for the current version.

The delivery contract must also make tampering and cache poisoning detectable and must
expose only public presentation data.

## Decision

1. **Two public documents.** Each widget exposes:
   - a small **live pointer** at `GET /p/{publicId}/live` naming the current version, the
     absolute immutable manifest URL, the manifest hash, and the current mutable
     `allowedDomains` policy. `publicId` (`wf_…`) is the rotatable embed locator;
   - an **immutable manifest** at
     `GET /m/{deliveryId}/v/{version}/{manifestHash}/manifest.json` containing the
     canonical public presentation data and registry-pinned runtime metadata.
     `deliveryId` (`wd_…`) is an immutable per-widget identifier that never rotates and
     is used in place of `publicId`; the manifest body contains `deliveryId`, never
     `publicId`. Rotating `publicId` changes only which pointer URL resolves to the
     live version; immutable manifest URLs and bytes stay valid.
2. **Pointer caching is short and purgeable, with separate browser and edge directives.**
   Browsers receive only `Cache-Control: public, max-age=30` (no
   `stale-while-revalidate`/`stale-if-error`, which browsers would also honor and which
   would break the 30 s browser bound). The CDN edge consumes
   `CDN-Cache-Control: max-age=60, stale-while-revalidate=300, stale-if-error=86400`
   (or an equivalent provider header policy) and does not forward those directives. The
   pointer also carries a strong ETag and no `Vary` on user-controlled headers. Publish,
   rollback, unpublish, delete, restore, public-ID rotation, and embed-domain policy
   changes write an outbox event in the same transaction; the worker purges the pointer
   URL/tag (`wf-widget:{publicId}`) and invalidates the Redis pointer cache, retrying
   with backoff. Purge is an optimization; the TTL is the correctness bound. The UI
   communicates the propagation window: origin immediate, edge within 60 s without
   purge, browser within 30 s after the edge updates, typically seconds with purge.
   `stale-if-error` applies only to the edge; during an origin outage an unpublish or
   publish may not propagate until the origin recovers or the cache is purged.
3. **Manifest caching is long and immutable.** Immutable manifests are served with
   `Cache-Control: public, max-age=31536000, immutable`. Because the URL includes the
   immutable `deliveryId`, the version, and the hash of the exact stored bytes, content
   never changes under a URL and manifests are never purged in normal operation.
4. **Canonical bytes are the source of truth.** The manifest is serialized once at
   publish using JSON Canonicalization Scheme (JCS) and stored as text in
   `WidgetVersion.manifest`. `manifestHash = "sha256:" + hex(SHA-256(exact bytes))` is
   stored and placed in the URL. The delivery module serves those bytes unchanged
   (no re-serialization from JSONB, which can reorder keys and normalize numbers).
5. **The pointer is derived from the widget and live pointer row.** It is built
   deterministically from the widget's `publicId`, its immutable `deliveryId`, the live
   version's `versionNumber`, `manifestHash`, `runtimeMode` as a preload hint, and the
   widget's current `allowedDomains` policy. It contains no user-specific data. Allowed
   domains live only in the pointer (mutable policy, changes take effect through pointer
   purge/TTL without a new version); they are not in manifests or versions. Allowed-domain
   enforcement is **soft for v1** (owner-approved 2026-12-31); signed embed tokens are
   deferred to post-v1. The loader treats the manifest as authoritative for runtime mode
   and verifies the fetched bytes against the pointer's hash.
6. **Read-only, credential-free delivery.** `DeliveryModule` is a read-only module inside
   the NestJS modular monolith. All public routes are `GET`, set no cookies, send
   `Access-Control-Allow-Origin: *`, `X-Content-Type-Options: nosniff`,
   `Content-Type: application/json; charset=utf-8`, and ignore credentials. Origin
   reads use indexed PostgreSQL lookups (`Widget.publicId`, `(deliveryId, versionNumber)`).
   **The live pointer is read from PostgreSQL in the initial implementation; no Redis
   pointer cache is enabled (owner decision 2026-12-31).** A Redis pointer cache may be
   added only if load testing demonstrates a need and budget benefit; if enabled, Redis
   failure must fall back to PostgreSQL. Redis remains in the stack for rate limits,
   preview sessions, and queues.
7. **Error responses are not cached.** Missing/unpublished/deleted widgets and bad
   manifest tuples return generic `404 WIDGET_NOT_AVAILABLE` / `404 NOT_FOUND` bodies
   with `Cache-Control: no-store`. CDN/WAF rate limits protect the origin from 404
   floods.
8. **Static runtime artifacts are immutable too.** The loader, shared runtime chunks, and
   type bundles are built from the reviewed repository, uploaded before the API can
   reference them, served from the same CDN host under `/sdk/v1/...`, and content-hashed
   (except the stable major loader URL, which has a short TTL and is purged on deploy).
   The manifest pins bundle URL + SRI; the loader validates bundle origin and loads the
   bundle through an injected `<script integrity="..." crossorigin="anonymous">` element
   (classic script that registers its type renderer once per type/version/bundle hash)
   so the browser enforces SRI; each mount then receives its own context. The shared
   runtime chunk URL + SRI are pinned in the loader build and loaded the same way.
   Dynamic `import()` is not used for manifest-referenced code because it has no
   integrity parameter. The CDN MUST send `Access-Control-Allow-Origin: *` on `/sdk/...`
   script responses (including for opaque-origin frames, which send `Origin: null`);
   otherwise `crossorigin="anonymous"` SRI scripts fail to load. A missing CORS header
   fails closed, not open.
9. **One hostname and cache key shape.** Public docs live on `cdn.widgetforge.example`
   (placeholder); the cache key is the normalized path only. Incoming cookies,
   authorization headers, and arbitrary query strings do not vary cached responses, and
   `publicId`, `deliveryId`, and hash path segments are format-validated before use.
   Rotation of `publicId` keeps already-cached immutable manifest URLs valid; a browser
   holding a cached old pointer can still render its existing manifest URL until the
   browser's 30 s pointer TTL expires, while old snippet URLs fail at origin immediately.
10. **Edge in front, monolith behind.** No delivery microservice in v1. CDN + WAF +
    origin shield absorb traffic; the delivery origin is horizontal API replicas. If
    measurements later justify separation, the URL/cache contract does not change.

## Alternatives considered

- **Single stable manifest URL with purge.** Simpler client (one request), but
  freshness and correctness depend on purge latency and cache behavior; during a purge
  failure or a partial edge rollout, old and new content coexist unpredictably for the
  full cache lifetime. Rejected. It could be revisited if the extra pointer round trip
  proves to be a material latency cost; the immutable manifest layer would remain.
- **Short-TTL single manifest URL.** Fresh enough, but effectively disables edge caching
  for the payload and multiplies origin egress/compute; poorer resilience during origin
  outages. Rejected.
- **Per-publish upload of a static JSON/HTML artifact to object storage.** Removes the
  manifest read from the API but still needs a mutable pointer and introduces dual-write
  consistency between PostgreSQL and object storage. The CDN can cache origin-backed
  routes just as effectively. Deferred as a possible bandwidth optimization for very
  large manifests.
- **Server-rendered HTML snapshot at publish.** Not chosen: freezing markup breaks
  responsive layout, accessibility, theming, and renderer bug fixes; still needs script
  for interactivity. A static HTML widget type could later be a registry type that emits
  static content.
- **Dedicated delivery microservice.** Rejected for v1: more deployment and network
  surface without measured need. The module boundary keeps the option open.
- **Storing manifests in JSONB and re-serializing on read.** Rejected: storage
  normalization can change bytes so the URL hash no longer matches; hashing at serve
  time is wasteful and error-prone.

## Consequences and trade-offs

- **Positive:** immutable payloads can be cached indefinitely; rollback is a pointer
  change; freshness has a hard upper bound independent of purge success; the origin is
  shielded by cache even during database incidents (`stale-if-error` at the edge);
  tampering is detectable via hash verification; rotating `publicId` never invalidates
  manifests; the cache model is simple to reason about and test.
- **Negative / accepted costs:** a widget load requires two sequential requests in
  Shadow DOM mode (pointer then manifest; the iframe frame fetches its own manifest).
  A newly published version starts with a cold manifest cache (first visitors pay origin
  latency, typically small). Newly published widgets can be unavailable for a few
  seconds if a negative response was somehow cached—mitigated by `no-store` errors.
  Unpublish/rotation/domain-policy changes are not instantaneous for every visitor; the
  UI and docs state the TTL window. Edge `stale-if-error=86400` deliberately favors
  availability of the last pointer during origin outages, which means an unpublish
  during an outage may not propagate until the origin recovers or the cache entry is
  purged. Browsers never receive `stale-while-revalidate`/`stale-if-error`, so their
  staleness is bounded by the 30 s `max-age` under normal operation.
- **Cache directives require verification:** staging tests must confirm the CDN consumes
  `CDN-Cache-Control` (or its configured equivalent) and that browsers receive only
  `Cache-Control: public, max-age=30`; otherwise the stated browser bounds are false.
- **Cache stampede:** after a publish of a very popular widget, the edge may revalidate
  the pointer concurrently; `stale-while-revalidate` and origin request coalescing limit
  origin impact, and manifest URLs are unique per publish. Load tests cover this.

## Security, operations, migration, and cost implications

- **Security:** public responses contain only presentation data; the pointer and
  manifest builders are allowlists, not raw dumps of database rows. The loader validates
  pointer shape, manifest host/path, hash, manifest version, and bundle origin before
  rendering, and loads the pinned bundle through an injected `<script integrity
  crossorigin="anonymous">` element so SRI is actually browser-enforced (not dynamic
  `import()`, which has no integrity parameter); a compromised or stale pointer cannot
  redirect script loading to an arbitrary origin. No cookies/credentials on delivery
  routes prevents CSRF/session confusion and allows shared caches. `no-store` errors
  avoid caching access decisions. Cache keys exclude headers to prevent cache poisoning
  via `Vary` abuse.
- **Operations:** alerts on delivery 5xx, pointer 404 spikes, manifest hash-mismatch
  client reports, outbox lag, and CDN purge failures. Runbooks cover manual purge, purge
  outage, origin outage, and post-restore cache purges. Staging must verify actual cache
  behavior (TTL, SWR, purge latency) before launch; proposed numbers are not yet measured.
- **Migration:** new tables/routes only; no legacy URL compatibility required. Public
  contract versioning is covered in ADR-0003 and the design's §9.6. A future `/v2` can
  introduce a new pointer/manifest version without invalidating old manifests.
- **Cost:** CDN egress is the dominant cost. Immutable long TTLs and compressed small
  pointers minimize origin egress; `no-store` 404s trade a modest origin load for
  correctness and require WAF rate limits. No extra infrastructure beyond the existing
  CDN/object storage.
