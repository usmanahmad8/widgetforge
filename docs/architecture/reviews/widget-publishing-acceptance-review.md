# Widget Publishing Architecture — Final Architecture Acceptance Review

- Review type: Final architecture acceptance review before implementation
- Date: 2026-12-31
- Reviewing roles: Principal Software Architect; Application Security Architect; Database
  Architect; CDN and Infrastructure Architect
- Inputs read in full:
  - [`AGENTS.md`](../../../AGENTS.md)
  - [`widget-publishing-design.md`](../widget-publishing-design.md)
  - [`ADR-0001`](../decisions/0001-immutable-widget-versions-and-live-pointer.md)
  - [`ADR-0002`](../decisions/0002-two-tier-public-manifest-delivery.md)
  - [`ADR-0003`](../decisions/0003-registry-pinned-runtime-compatibility.md)
  - [`ADR-0004`](../decisions/0004-opaque-origin-sandboxed-iframe.md)
- Nature of review: document and contract review. No application code, migration, test
  suite, or deployment exists in the repository; no implementation test was run and no
  statement below claims runtime validation.
- Review verdict: **ACCEPT WITH CONDITIONS**. The core publishing architecture (Phases
  0–3) is accepted subject to the conditions register (§5). **ADR-0004 runtime activation
  is REJECTED for now**: the iframe runtime stays disabled (`iframe_runtime_enabled` off)
  until its hardening conditions and a separate human security approval are complete.
- **Owner decision: APPROVED WITH CONDITIONS C-01 through C-12 on 2026-12-31** (see
  [Human architecture approval record](#human-architecture-approval-record)).

---

## Human architecture approval record

- **Approver:** WidgetForge Project Owner (human)
- **Approval date:** 2026-12-31
- **Approved scope:** ADR-0001, ADR-0002, ADR-0003, ADR-0004, the Widget Publishing
  Architecture design, this acceptance review, and conditions **C-01 through C-12**.
- **Approval effect:** all four ADRs and the design are **Accepted** as the architecture
  baseline for implementation, subject to the conditions register (§5) and the gates
  below. This approval does not assert that any condition is implemented or verified;
  every condition remains an implementation/verification gate.
- **Adopted architecture decisions (Project Owner, 2026-12-31):**

  | ID | Owner decision |
  |---|---|
  | A-1 | **Rollback permission:** workspace admins only (editors cannot roll back, unpublish, delete, rotate public ID, or change embed domains). |
  | A-2 | **Allowed domains:** soft enforcement for v1; signed embed tokens are deferred (post-v1). The loader still uses the approved hostname/ancestor-origin evaluation (C-08). |
  | A-3 | **Retention:** 30-day soft-delete grace period and 12-month audit retention (environment-configurable per the design). |
  | A-4 | **Live pointer caching:** PostgreSQL initially; Redis pointer caching is enabled only after load testing demonstrates a need and the budget benefit (Q7/H-05). Redis remains part of the stack for queues, rate limits, and preview sessions. |
  | A-5 | **Usage analytics:** post-v1; not in v1 scope. |
  | A-6 | **Pinned embed versions:** post-v1; not in v1 scope. |
  | A-7 | **Iframe runtime:** remains disabled (`iframe_runtime_enabled` off) until all ADR-0004 security activation gates (§4 checklist, C-06/C-07/C-11) and a **separate human security approval** are completed. This owner approval is not that security approval. |

- **Decisions deliberately NOT made by this approval (do not invent defaults; required
  before the stated gates):**

  | ID | Decision still required | Required before |
  |---|---|---|
  | O-1 | Asset upload limits (maximum size/bytes, allowed media kinds, per-workspace quota), scanning provider/antivirus pipeline, and post-publish quarantine/takedown owner and runbook. | Phase 2/3 exit (C-12; Q8/H-06) — design/asset owner + Project Owner |
  | O-2 | CDN and WAF provider selection and capability verification (`CDN-Cache-Control` or equivalent edge header policy, tag/URL purge, origin shield, per-IP rate limits). | Phase 2 exit (C-04/C-09; H-07) — Project Owner/Platform |
  | O-3 | Concrete production registrable domain names, DNS, and TLS certificates for dashboard, API, CDN, asset CDN, preview shell, preview-manifest host, and frame host (separate registrable domain[s] per C-07). | Before any production domain/preview exposure; C-07/H-07 |

  The asset, scanning, CDN/WAF, and production-domain names remain **unspecified** in
  all architecture documentation until those decisions are recorded. The foundation plan
  uses local/example placeholders only and does not select a provider or domain.

---

## 1. Scope and method

The review traced the twelve critical areas through every layer of the documents and
against `AGENTS.md`:

1. Publishing atomicity and transaction boundaries
2. Draft revision conflicts and concurrent publishing
3. Idempotency reservation, replay, and expiration
4. Immutable version guarantees and rollback behavior
5. CDN cache behavior and browser cache correctness
6. SRI verification and script-loading security
7. Iframe opaque-origin handshake, nonce validation, and replay protection
8. Preview capability URL security and expiration
9. Domain restrictions and public widget abuse prevention
10. Cross-workspace asset ownership and database enforcement
11. Public ID rotation and manifest URL compatibility
12. Outbox delivery, retries, and duplicate event handling

Each area was checked for: invariants enforceable at the database, races between
concurrent actors, trust-boundary correctness, browser behavior that is easy to assume
wrongly, cache and failure semantics, and whether the stated compatibility and security
promises can actually be kept. Findings were then re-checked against the original
`AGENTS.md` constraints (hybrid runtime, no arbitrary JavaScript, trusted registry
runtime mode, workspace isolation, immutable published versions, preview parity, no
artificial product limits, honest unmeasured targets).

Every confirmed flaw and material hardening gap was corrected in the design and ADRs
during this review (§7). The issue log below records the issue as found, its scenario,
and the resolution; residual risk is mapped to a condition in §5.

---

## 2. Issue log

Legend: **Confirmed design flaw** = the documents, as written, specify behavior that is
incorrect, unsafe, or internally inconsistent. **Confirmed design gap** = a required
contract or control is missing. **Unresolved risk** = the design direction is acceptable
but closure needs a test, a platform capability check, or a human decision. Every
issue below is marked **Remediated in docs** with any residual condition.

### ISS-01 — Idempotency fingerprint omitted the resolved resource and precondition headers

- **Severity:** High
- **Location:** design §8.2 `IdempotencyKey`, §9.1 Idempotency; ADR-0001 decision 9
- **Classification:** Confirmed design flaw
- **Scenario:** `endpoint` was described as a route template
  (`/widgets/{widgetId}/publish`) and `requestHash` covered only the request body. A
  client reusing key `K` with body `{ "draftRevision": 5 }` for widget A and then widget B
  in the same workspace and under the same principal produces the same stored endpoint
  template and body hash. The second request matches A's record and is replayed A's
  `201` response; widget B is never published while the client is told it was. The same
  gap applies to `restore-draft`, which also carries an `If-Match` precondition in a
  header outside the body hash.
- **Recommended solution / resolution:** Fingerprint = SHA-256 over HTTP method,
  **resolved** request path (workspace, widget, version IDs), canonical query, canonical
  body, and precondition headers (`If-Match`). The route template is retained only as
  metadata. Same key + matching fingerprint replays; a different fingerprint returns
  `409 IDEMPOTENCY_CONFLICT`. Added contract tests and AC-19. **Remediated in docs;
  closure requires C-02.**

### ISS-02 — Publish had no live-pointer compare-and-set; late publish could silently override a rollback

- **Severity:** High
- **Location:** design §7.1, §7.4, §7.8, §9.2; ADR-0001 decisions 5–6
- **Classification:** Confirmed design gap (concurrent publishing semantics)
- **Scenario:** An admin confirms rollback to v3. Before that transaction commits, an
  editor's publish transaction is already waiting on the widget row lock. Rollback moves
  live to v3 and returns success. The publish then acquires the lock, validates its
  draft, publishes v4 as live, and the admin's rollback is silently superseded moments
  after a successful response. Row locking serialized the transactions but did not
  protect either actor's intent. Only rollback had an optional `expectedLiveVersion`;
  publish had none, and the dashboard did not require it.
- **Recommended solution / resolution:** Publish and rollback accept `expectedLiveVersion`
  (the current live version number, or null). The check runs under the widget row lock
  after acquiring it; mismatch returns `412 LIVE_VERSION_MISMATCH` with no writes. The
  dashboard always sends it; API clients may omit it and fall back to documented
  last-commit-wins. Added to DTOs, flow, failure table, API table, D1/D9/ADR-0001 #12
  and AC-20. **Remediated in docs; closure requires C-01.**

### ISS-03 — Expired idempotency keys could block or confuse reuse until cleanup ran

- **Severity:** Medium
- **Location:** design §8.2 `IdempotencyKey`, §9.1; ADR-0001 decision 9
- **Classification:** Confirmed design flaw (expiry/unique-constraint interaction)
- **Scenario:** A key record is older than 24 hours but the cleanup worker has not yet
  deleted it. A legitimate new request with the same key (and a different body) hits the
  unique `(workspaceId, principalId, key)` constraint before insertion. Depending on the
  implementation it either fails with a database error, returns a spurious `409`, or
  replays the expired response. Expiry was not part of the reservation protocol.
- **Recommended solution / resolution:** Inside the mutation transaction, reservation
  first deletes/replaces any row for that key with `expiresAt <= now()`, so expired keys
  are treated as absent regardless of cleanup timing. `expiresAt` is measured from
  completion. Tests cover the boundary, expired-with-conflicting-body, and concurrent
  duplicate paths. **Remediated in docs; closure requires C-02.**

### ISS-04 — Production frame CSP blocked ordinary renderer styling paths

- **Severity:** High (iframe runtime activation blocker)
- **Location:** ADR-0004 decision 3; design §10.4
- **Classification:** Confirmed design gap; residual browser-behavior risk until the
  chosen styling mechanism is verified under the exact CSP
- **Scenario:** The frame CSP was `style-src <frame-origin>` with `default-src 'none'`.
  A renderer that ships CSS from the trusted CDN, uses a `<style>` element, or relies on
  a style attribute is blocked by CSP: the widget renders unstyled or invisible inside
  the frame. `font-src`/`media-src` were also omitted, so any built-in type using fonts
  or media would lose them. Constructed stylesheets (`adoptedStyleSheets`) may or may not
  satisfy this CSP depending on browser behavior and must not be assumed.
- **Recommended solution / resolution:** Production frame CSP now allows styles from
  `<cdn-origin>` as well as the frame origin, and fonts from the asset origin
  (`style-src <frame-origin> <cdn-origin>; font-src <asset-origin>`). Renderers must
  ship styles via an allowed origin or a constructed-stylesheet mechanism **proven under
  this exact CSP** in every supported browser; inline `<style>`/style attributes are not
  relied on. Frame shell uses external scripts only. `media-src` is added only via a
  reviewed registry capability. A minimal styled-widget CSP spike in Chromium, Firefox
  and Safari is a Phase 0 requirement and a Phase 4 activation gate (AC-23).
  **Remediated in docs; closure requires C-11.**

### ISS-05 — Iframe messaging lacked an explicit message-size cap, flat-schema rule, opaque-origin assertion, and clear nonce semantics

- **Severity:** Medium (security boundary hardening; residual DoS risk)
- **Location:** ADR-0004 decisions 5–6; design §10.4, T5, §6.3 B5
- **Classification:** Confirmed design gap; residual implementation risk
- **Scenario:** A compromised or hostile sandboxed frame (for example an untrusted
  custom-HTML type) repeatedly posts very large or deeply nested objects to the parent.
  Structured clone and any naive size or schema check consume host-page CPU/memory,
  freezing the customer's page. The prior text required "message size limits" only in
  general terms, did not require the parent to assert `event.origin === "null"`, did not
  state that the frame accepts only `wf:init`, and could be read as treating the nonce as
  parent authentication even though the first `wf:init` introduces the nonce.
- **Recommended solution / resolution:** Parent accepts frame messages only with
  `event.source === iframe.contentWindow` **and** `event.origin === "null"`. Messages must
  be flat objects with an allowlisted key set, primitive JSON values only, ≤ 1 KiB
  serialized; size/key/type/range/rate failures are dropped without stringifying
  unbounded data. `wf:ready` is accepted only before init. The frame accepts only
  `wf:init` from `window.parent`; `parentOrigin` must be a strict absolute `https://`
  origin (no wildcard/path/userinfo), `http://localhost` only in development builds;
  duplicate init with the same nonce is idempotent, a different nonce is rejected. The
  nonce is documented as a correlation/replay tag, not parent authentication; the frame
  holds no secrets. **Remediated in docs; closure requires C-11.**

### ISS-06 — Preview frame variant was not restricted by `frame-ancestors`

- **Severity:** Medium
- **Location:** ADR-0004 decisions 2, 3, 9; design §6.4, §6.6, §10.4
- **Classification:** Confirmed design flaw
- **Scenario:** The same `frame-ancestors *` shipped for production would also apply to
  the preview frame variant. Any website could frame the preview frame shell. Without a
  capability URL it yields nothing, but it needlessly exposes the preview surface to
  clickjacking/overlay and widens the attack surface if a capability URL leaks or is
  pasted somewhere.
- **Recommended solution / resolution:** The preview frame variant sets
  `frame-ancestors <preview-origin>` (only the preview shell may embed it) and accepts
  `preview: true` only in that variant. The production shell keeps `frame-ancestors *`.
  The preview capability URL plus `frame-ancestors` restriction are both required.
  **Remediated in docs; closure requires C-11.**

### ISS-07 — Preview shell CSP omitted `frame-src`; iframe previews would be blocked

- **Severity:** Medium
- **Location:** design §6.6 step 4, §10.3
- **Classification:** Confirmed design flaw (CSP omission)
- **Scenario:** The preview shell CSP was described only as "`default-src 'none'` plus
  the CDN and API preview origins". With `default-src 'none'` and no `frame-src`, the
  browser blocks the preview shell from creating the sandboxed iframe, so iframe-mode
  previews fail. The dashboard also needs an explicit `frame-src` for the preview shell.
- **Recommended solution / resolution:** Explicit CSP in §6.6:
  `default-src 'none'; script-src 'self' <cdn>; connect-src <api>;
  frame-src <frame-origin>; img-src <asset-origin> data:; style-src 'self'; base-uri
  'none'; form-action 'none'`, plus dashboard `frame-src <preview-origin>`, verified by a
  zero-violation Playwright test. **Remediated in docs; closure requires C-06 and C-11.**

### ISS-08 — Preview host was only "recommended" to use a separate registrable domain

- **Severity:** Medium (session/CSRF boundary weakness in default production topology)
- **Location:** design §6.4, §6.6, §10.1 T9, §14.4; ADR-0004 decision 2
- **Classification:** Confirmed design weakness; residual risk depends on deployment
- **Scenario:** With `preview.widgetforge.example` and `api.widgetforge.example` sharing
  the registrable domain, the preview origin is same-site with the API. A renderer or
  sanitizer bug that achieves script execution on the preview origin could issue
  same-site requests that carry `SameSite=Lax` session cookies. CORS without
  `Access-Control-Allow-Credentials` prevents reading responses, but the request may
  still be sent; CSRF tokens and JSON preflights are the remaining barrier, not a
  designed boundary. `AGENTS.md` requires deliberate isolation, and "should" is not an
  enforceable topology rule.
- **Recommended solution / resolution:** In production the preview shell, preview
  manifest host, and frame host **MUST** use registrable domain(s) separate from the
  dashboard/API (subdomains allowed only in local development). The API also rejects any
  admin-route request whose `Origin` is the preview or frame origin, independent of
  CORS, and credentialed CORS stays dashboard-origin only. Q3 is resolved to this
  mandatory rule; recorded as **C-07**. **Remediated in docs; closure requires C-07.**

### ISS-09 — `allowedDomains` check used `document.referrer` as the embedding-page identity

- **Severity:** Medium (functional breakage and false sense of enforcement)
- **Location:** design §7.3 "Embed-domain policy", §10.6
- **Classification:** Confirmed design flaw
- **Scenario:** The loader executes in the host page. `document.referrer` is the page
  that navigated to the host page, not the host page's own origin. A visitor arriving
  directly (bookmark, typed URL, many SPAs) has an empty referrer, so Firefox and Safari
  (without `location.ancestorOrigins`) wrongly reject widgets with `DOMAIN_NOT_ALLOWED`,
  while a visitor arriving from an allowed site could be allowed on a disallowed host.
- **Recommended solution / resolution:** Evaluate the current document's
  `window.location.hostname`; for a loader running in a nested frame also check
  `location.ancestorOrigins` where supported. Never use `document.referrer` as the
  embedding page's identity. Preview shells bypass the public policy. Matching rules are
  now explicit (lowercase ASCII/punycode, exact or `*.` subdomain excluding apex, ports
  ignored, IP literals exact-only); tests cover Chromium, Firefox and Safari. The control
  remains documented as soft, not access control. **Remediated in docs; closure requires
  C-08.**

### ISS-10 — Shared per-`publicId` rate quota allowed attacker-driven denial of service against a victim widget

- **Severity:** Medium (availability/abuse control flaw)
- **Location:** design §11.3 rate-limit policy, §15.2, §10.1 T8, FR-17
- **Classification:** Confirmed design flaw
- **Scenario:** The design listed "per-IP and per-`publicId`" public GET limits and
  allowed an origin token bucket per `publicId`. An attacker who knows a popular widget's
  public ID (it is in the customer's page source) floods it from many IPs. If the
  per-`publicId` limit is enforced as a shared rejection quota, every legitimate visitor
  then gets `429` for that widget: a cheap denial of service against any customer.
- **Recommended solution / resolution:** Public edge limits are keyed per source IP and
  per (source IP, `publicId`). Aggregate per-`publicId` thresholds are origin-protection
  signals at high water marks only and **must not reject cached traffic**. Added AC-22
  and a starvation test to the load/security plan; wording fixed in §11.3, T8, §15.2.
  **Remediated in docs; closure requires C-09.**

### ISS-11 — Outbox schema could not express retry scheduling or dead-lettering; ordering semantics and retention were missing

- **Severity:** Medium (operational/reliability gap)
- **Location:** design §8.2 `OutboxEvent`, §8.4, §9.5, §11.1, §13
- **Classification:** Confirmed design gap
- **Scenario:** With only `processedAt`, `attempts`, and `lastError`, the sweeper had no
  due-time field; a failed event could be reclaimed immediately in a tight loop or not
  reclaimed according to any deterministic schedule, and there was no durable
  dead-letter marker or retention rule, so processed rows grew without bound. The
  documents also did not say that outbox delivery order is not guaranteed or that
  consumers must treat events as invalidation hints rather than state deltas. The
  rotation event needed to name both old and new public IDs to purge both pointer tags.
- **Recommended solution / resolution:** `OutboxEvent` now has `workspaceId`,
  `nextAttemptAt`, `processedAt`, `deadLetteredAt`, `attempts`, `lastError`; claim index
  `(nextAttemptAt) WHERE processedAt IS NULL AND deadLetteredAt IS NULL`; workers claim
  with `FOR UPDATE SKIP LOCKED`; direct BullMQ enqueue uses `jobId = outbox.id`; retries
  use jittered exponential backoff; 10 failures set `deadLetteredAt` with alert and
  manual retry path; processed/dead-lettered rows are pruned after 30 days [Proposed].
  Events are order-insensitive invalidation hints, consumers read current state, and
  `widget.public_id_rotated` carries `oldPublicId` and `newPublicId`. Added AC-24 and
  tests for duplicates, out-of-order delivery, backoff, DLQ, retry, pruning.
  **Remediated in docs; closure requires C-03.**

### ISS-12 — Manifest-major compatibility promised only current + previous major

- **Severity:** Medium (long-term rollback and retained-version breakage)
- **Location:** design §9.6; ADR-0003 decisions 5 and 7
- **Classification:** Confirmed design gap
- **Scenario:** Manifest and bundle compatibility was "perpetual" for config schema
  versions but only "current and previous major" for the manifest format. After majors
  2 and 3 ship, a widget still holding a retained v1 manifest (a rollback target or a
  cache entry) can no longer be rendered by the loader. Rollback would fail or render
  incorrectly even though the version row and bundle still exist.
- **Recommended solution / resolution:** Loader/runtime must support **every released
  manifest major referenced by any retained widget version**, with a loader ×
  manifest-major CI compatibility matrix. A major is retired only through the explicit
  retirement process once no live pointer or retained version needs it. Added AC-25,
  CI/operator notes, and ADR-0003 wording. **Remediated in docs; closure requires C-10.**

### ISS-13 — SRI bundle registration wording conflicted with load deduplication; runtime-chunk integrity and CDN CORS requirement were not explicit

- **Severity:** Low–Medium (security control implementation ambiguity)
- **Location:** design §7.3 rendering, §9.3 static bundle rows, §9.4; ADR-0002 decision 8
- **Classification:** Confirmed inconsistency + unresolved infrastructure risk
- **Scenario:** §7.3 said renderer registrations are keyed by type/version/bundle hash
  so one script serves many instances, while §9.4 said the bundle registers "under a
  per-mount token". Implementers could build per-instance script loads or a global
  registration channel. Separately, the shared runtime chunk's SRI source was unstated,
  and `crossorigin="anonymous"` SRI scripts fail if the CDN does not send
  `Access-Control-Allow-Origin: *` on `/sdk/...` responses — including from an opaque
  frame that sends `Origin: null`. Missing CORS would make every widget fail to load.
- **Recommended solution / resolution:** Single model: the runtime chunk URL + SRI are
  pinned in the loader build; bundles register their type renderer once per
  type/version/bundle hash; each mount gets its own context token. All SRI script
  responses carry `Access-Control-Allow-Origin: *`; a missing CORS header fails closed
  (`BUNDLE_FAILED`), not open. Added to tables, tests (tampered bundle + missing CORS),
  and AC-05/AC-06/AC-23. **Remediated in docs; closure requires C-05.**

### ISS-14 — Preview manifest envelope was not a complete, testable contract

- **Severity:** Medium (contract ambiguity across four surfaces)
- **Location:** design §6.6, §7.6, §9.3; ADR-0003 decision 6; ADR-0004 decision 4
- **Classification:** Unresolved contract risk (direction accepted; schema required)
- **Scenario:** Preview manifests were described as "same `manifestVersion` shape" with
  "`version: 0`, `ephemeral: true`" in one section and "no version number" earlier; it
  was unclear which required manifest fields (`deliveryId`, type, runtime, locale,
  config) the loader validates for a preview document fetched from
  `/v/{previewSecret}/manifest.json`, and how the runtime distinguishes preview from
  production documents. Implementations could accept preview envelopes on the production
  path or reject valid preview manifests.
- **Recommended solution / resolution:** Preview manifest = all required manifest fields
  plus `version: 0`, `ephemeral: true`, session creation time as `publishedAt`; accepted
  only by the preview shell/preview frame variant, which also enforce the preview host
  and path shape and `frame-ancestors`; `previewManifestHash` verifies exact bytes.
  Phase 0 must publish this JSON schema and validators; AC-26 covers it. **Specified in
  docs; closure requires C-06.**

### ISS-15 — Contract and documentation inconsistencies

- **Severity:** Low
- **Location:** design §9.2, §6.3 B5, §10.4, §13.5; ADR text
- **Classification:** Confirmed inconsistencies
- **Scenario / items:**
  - `PUT /draft` listed `422 DRAFT_MIGRATION_FAILED` even though §7.2/§7.7 define PUT as
    replacing the draft with a current-schema config and explicitly able to recover a
    failed old migration; clients could implement dead error handling.
  - `DELETE /widgets/{id}` returned `202 Accepted` for a synchronous soft delete.
  - `PUT /embed-domains` listed an optional `Idempotency-Key` although the idempotency
    list did not include it (the PUT is naturally idempotent).
  - B5/§10.4 said "no secrets or auth tokens ever sent to the frame" beside a preview
    capability URL that is an unguessable read-only bearer capability; the honest rule is
    no session cookie/bearer token/admin credential/production private data, with the
    preview capability as the single explicit exception.
  - §13.5 audit text still contained unresolved drafting questions about public-ID
    prefixes vs full IDs.
  - `manifestHash` path segments had no pre-lookup format validation next to the other
    identifier regexes.
- **Recommended solution / resolution:** All corrected in the design/ADRs during this
  review (PUT error list, `200` delete response, embed-domains idempotency cell, B5 and
  §10.4 wording, §13.5 final rule, `^[0-9a-f]{64}$` path validation). **Remediated in
  docs.**

### ISS-16 — Published-asset eligibility, retention, and lifecycle expiry boundaries

- **Severity:** Low (asset design dependency; residual operational risk)
- **Location:** design §7.1 step 5, §8.2 `Asset`, §11.4; ADR-0001 consequences
- **Classification:** Partially confirmed gap (fixed); unresolved asset-design
  dependency (owned outside this design)
- **Scenario:** Publish validated "exists, belongs, scan-clean, allowed kind" but did not
  explicitly require `deletedAt IS NULL`, so a workspace-removed asset could still be
  pinned. §11.4 forbade lifecycle rules from expiring referenced objects, but the
  concrete bucket lifecycle configuration and the process for quarantining an asset that
  is later found malicious after it is referenced by live versions were not assigned.
- **Recommended solution / resolution:** Publish now requires active, scan-clean assets;
  asset bucket lifecycle rules must not age out or overwrite any object (GC by pins
  only); DB/GC locking and tests are in AC-18/AC-12. Quarantine/takedown of
  post-publish-flagged assets and exact asset size/scan limits remain owned by the asset
  design (Q8) and are a Phase 2/3 condition (C-12).

---

## 3. Acceptance matrix

### 3.1 Critical areas

| # | Area | Verdict | Basis / conditions |
|---|---|---|---|
| 1 | Publishing atomicity and transaction boundaries | **ACCEPT WITH CONDITIONS** | Single-transaction publish with row lock, asset locks, audit/outbox/idempotency in the same commit is correct. Conditions: C-01, C-02, C-03, C-12 (protocols, DLQ fields, tests). |
| 2 | Draft revision conflicts and concurrent publishing | **ACCEPT WITH CONDITIONS** | Revisions, `If-Match`, pure GET, and row locking are sound. Live-pointer CAS added and required by dashboard. Conditions: C-01, C-02. |
| 3 | Idempotency reservation, replay, expiration | **ACCEPT WITH CONDITIONS** | Model is sound after fingerprint and expired-row remediation. Conditions: C-02 (protocol vectors, unique-violation replay, 24 h boundary tests). |
| 4 | Immutable version guarantees and rollback | **ACCEPT WITH CONDITIONS** | Trigger + no-update role + monotonic numbering + pointer-only rollback + delivered bundle checks are correct. Condition: C-01 for rollback/publish race. |
| 5 | CDN cache behavior and browser cache correctness | **ACCEPT WITH CONDITIONS** | Browser `max-age=30` only, edge-only `CDN-Cache-Control` SWR/SIE, immutable manifests, no-store errors are correct on paper. Condition: C-04 — staging must prove the CDN consumes/does not forward the edge directives and real browsers observe the bound. |
| 6 | SRI verification and script-loading security | **ACCEPT WITH CONDITIONS** | Injected classic script with `integrity` + `crossorigin=anonymous`, self-contained bundles, pinned runtime chunk, and fail-closed CORS are correct. Condition: C-05 — tampered bundle and missing-CORS tests. |
| 7 | Iframe opaque-origin handshake, nonce validation, replay protection | **ACCEPT WITH CONDITIONS** | Core opaque-origin model and no-`allow-same-origin` stance are correct and constitutional. Hardening (origin `"null"` assertion, 1 KiB flat message schema, strict `parentOrigin`, nonce purpose, preview framing, CSP styling) added. Condition: C-07, C-11; **runtime stays disabled** until Phase 4 and human security sign-off. |
| 8 | Preview capability URL security and expiration | **ACCEPT WITH CONDITIONS** | Bearer-header session flow, fragment-only token, separate unauthenticated capability URL, TTL/no-store/CORS `*`, quotas, redaction, preview CSP and framing are sound after remediation. Conditions: C-06, C-07, C-11 (iframe preview). |
| 9 | Domain restrictions and public widget abuse prevention | **ACCEPT WITH CONDITIONS** | Soft-control honesty is correct; hostname identity bug and rate-limit starvation fixed. Conditions: C-08, C-09; human decision Q2 on signed tokens. |
| 10 | Cross-workspace asset ownership and database enforcement | **ACCEPT WITH CONDITIONS** | Composite FKs, FK-share/update locks, pinned asset GC, and active/scan checks are correct. Condition: C-12 (FK/GC/race tests, bucket lifecycle no-age-expiry, asset-design quarantine/takedown). |
| 11 | Public ID rotation and manifest URL compatibility | **ACCEPT WITH CONDITIONS** | Immutable `deliveryId` separates manifest URLs from rotatable `publicId`; rotation only changes pointer resolution; old manifest URLs remain valid. Condition: C-10 for retained manifest-major compatibility. |
| 12 | Outbox delivery, retries, and duplicate event handling | **ACCEPT WITH CONDITIONS** | Transactional outbox + idempotent, order-insensitive invalidation hints are correct after adding scheduling/DLQ/retention semantics. Condition: C-03. |

### 3.2 ADR and activation decisions

| Item | Verdict | Conditions |
|---|---|---|
| ADR-0001 — Immutable versions, live pointer, rollback | **ACCEPTED WITH CONDITIONS — owner-approved 2026-12-31** | C-01 (live-pointer CAS), C-02 (idempotency fingerprint/expiry) |
| ADR-0002 — Two-tier public manifest delivery | **ACCEPTED WITH CONDITIONS — owner-approved 2026-12-31** | C-04 (cache-directive verification), C-05 (SRI/CORS/runtime chunk) |
| ADR-0003 — Registry-pinned runtime and schema compatibility | **ACCEPTED WITH CONDITIONS — owner-approved 2026-12-31** | C-05, C-06 (preview envelope), C-10 (manifest-major compatibility) |
| ADR-0004 — Opaque-origin sandboxed iframe runtime (architecture) | **ACCEPTED WITH CONDITIONS — owner-approved 2026-12-31** | C-07 (separate registrable domains), C-11 (hardening + separate human security approval), C-06 (iframe preview capability) |
| **ADR-0004 — iframe runtime activation (`iframe_runtime_enabled`) as of this approval** | **REJECTED for activation** | No activation until C-07, C-11 (all ADR-0004 hardening, Playwright attack suite, verified CSP/styling path) and a **separate human security approval** are complete. Phases 0–3 may proceed without it. |
| **Overall architecture** | **APPROVED WITH CONDITIONS C-01 THROUGH C-12 — owner-approved 2026-12-31** | Phase 0 proceeds after the Phase 0 requirements in §9 are met; Phases 1–3 per gates; Phase 4 requires the separate human security approval. |

No area is rejected at the architecture level after the corrections in §7. The single
**REJECT** is the attempt to enable the iframe runtime at the current stage; the Project
Owner's approval does not grant that activation.

---

## 4. Focused ADR-0004 review

**What is right:** Shadow DOM default; iframe mode selected only by trusted registry
metadata; separate origin; baseline `sandbox="allow-scripts"` with no
`allow-same-origin`; no secrets in production frames; opaque-origin messaging recognized
honestly (`event.origin === "null"` cannot be matched to a URL); `wf:init` targeted to the
specific `contentWindow`; frame→parent `resize/error` messages target a real
`parentOrigin`; preview isolated from credentialed CORS; manifest hash and SRI bundles
verified inside the frame. This respects `AGENTS.md` ("Never grant unrestricted
`allow-same-origin` together with script execution…", versioned `postMessage` schema,
message size limits, no wildcard target origin for sensitive messages).

**What was missing and has been added during this review:**

1. Verified CSP-compatible styling path (`style-src` CDN/frame, fonts from asset origin,
   no inline-style assumption, browser matrix test) — ISS-04.
2. 1 KiB flat-schema message cap, strict `parentOrigin` syntax, dev-only `localhost`,
   frame accepts only `wf:init`, parent requires `event.origin === "null"` in addition to
   source, explicit nonce-as-correlation framing — ISS-05.
3. Preview frame variant `frame-ancestors <preview-origin>` — ISS-06.
4. Preview shell/dashboard CSP including `frame-src` — ISS-07.
5. Production registrable-domain separation for preview/frame/preview-manifest hosts and
   API rejection of preview/frame `Origin` on admin routes — ISS-08 (C-07).
6. Preview manifest envelope shape, capability log redaction, per-user quota and expiry
   handling — ISS-14/ISS-15.

**Activation gate (cannot be waived silently):**

- [ ] Separate registrable domains for preview, preview-manifest, and frame hosts in
      production; API rejects preview/frame `Origin` on admin routes (C-07).
- [ ] Frame CSP + styling spike passes in Chromium, Firefox, Safari with the real
      built-in renderer stylesheet path and SRI bundles (`Access-Control-Allow-Origin: *`).
- [ ] Protocol validators: source + `event.origin === "null"` + nonce + protocol + type +
      flat key allowlist + ≤1 KiB + ranges + rate; only `wf:init` accepted by the frame.
- [ ] Preview variant `frame-ancestors` restricted to preview origin; preview capability
      expiry/redaction/quota tested.
- [ ] Playwright attack suite in design §19.2 passes (spoofed sibling frame, oversized,
      nested, rapid, non-null origin, nonce mismatch, preview/production host confusion,
      no session cookie/bearer/admin credential in frame).
- [ ] Threat model updated and signed off by a named human security reviewer.
- [ ] Only registry types approved for iframe mode are publishable while the flag is on.

Until every box is checked, `iframe_runtime_enabled` remains off and no iframe-mode type
is publishable or previewable.

---

## 5. Conditions register

**Owner approval (2026-12-31):** the Project Owner approved conditions **C-01 through
C-12** as the conditions of architecture acceptance. Approval adopts the conditions; it
does not mark any condition complete. Each remains an implementation/verification gate
at the stated stage.

| ID | Condition | Gate / owner | Verification |
|---|---|---|---|
| C-01 | Live-pointer compare-and-set on publish and rollback (`expectedLiveVersion`; dashboard always sends it; null is a valid expected value). | Phase 0 contract; Phase 2/3 by Backend + Frontend | Unit + Superset/Supertest race tests with both commit orders (AC-20) |
| C-02 | Idempotency fingerprint (method, resolved path, canonical query/body, precondition headers), expired-row replacement at reservation, unique-violation replay protocol. | Phase 0 contract; Phase 2/3 by Backend | Fingerprint vectors; same key on two widgets; different `If-Match`; expired at 24 h boundary; concurrent duplicate; different principal (AC-19) |
| C-03 | Outbox `nextAttemptAt`/`deadLetteredAt`, SKIP LOCKED claim, BullMQ `jobId = outbox.id`, jittered backoff, DLQ alert/manual retry, order-insensitive consumers, old/new publicId payload, 30-day retention. | Phase 0 schema; Phase 3 exit by Backend/DevOps | Integration tests for out-of-order, duplicate, backoff, 10-failure DLQ, manual retry, prune, rotation purge (AC-24) |
| C-04 | CDN verified in staging: browser `Cache-Control: public, max-age=30` only; edge consumes `CDN-Cache-Control` SWR/SIE and never forwards it; purge by tag/URL works; 404/5xx not cached. | Phase 2 exit by DevOps + CDN | Real-browser + edge cache tests, fault injection, cache-header assertions (AC-14) |
| C-05 | SRI enforcement: classic script injection with integrity + `crossorigin="anonymous"`, no dynamic `import()`, pinned runtime-chunk URL+SRI, `Access-Control-Allow-Origin: *` on all `/sdk/...` scripts, fail closed on missing CORS. | Phase 2 exit by Frontend/Widget + DevOps | Tampered-bundle and missing-CORS Playwright tests, shadow + iframe (AC-06, AC-23) |
| C-06 | Preview manifest envelope JSON schema (all required manifest fields, `version: 0`, `ephemeral: true`), preview shell/dashboard CSP with `frame-src`, preview-origin CORS without credentials, capability TTL/redaction/quota, preview frame accepts only preview host/path. | Phase 0 schema; Phase 3 exit (shadow preview); Phase 4 (iframe preview) by Backend/Frontend/Security | Contract schema tests, preview CORS denial, capability expiry, log-redaction test, CSP zero-violation Playwright (AC-26) |
| C-07 | Production registrable-domain separation for preview shell, preview-manifest host, and frame host; API rejects preview/frame `Origin` on admin routes; subdomains only in local dev. | Phase 0 topology config; enforced before any production preview/iframe exposure by DevOps + Security | Terraform/config test, DNS/TLS review, live/staging origin-matrix test (AC-08, AC-09) |
| C-08 | Embed-domain check uses `window.location.hostname` (+ `location.ancestorOrigins` when nested), never `document.referrer`; matching rules (IDNA, wildcard excludes apex, ports ignored, IP exact); preview bypass; tests Chromium/Firefox/Safari. | Phase 3 exit when `embed_allowed_domains_enabled` is turned on; Frontend | Unit + Playwright cross-browser tests (AC-21) |
| C-09 | Public rate limits per IP and per (IP, publicId); no shared per-`publicId` hard quota rejecting cached traffic; aggregate thresholds only for origin protection; 429 includes `Retry-After`. | Phase 2 exit / CDN config by DevOps + Backend | k6 starvation scenario, header/config review (AC-22) |
| C-10 | Manifest-major and schema compatibility gate: loader/runtime supports every released major referenced by a retained version; CI matrix; retirement requires no retained/live references. | Phase 0 CI mechanism; every release by Widget Platform + QA | Loader × released-major snapshot matrix; template type fixture v1 (AC-25) |
| C-11 | ADR-0004 activation gate: all hardening changes implemented and tested; Phase 4 attack suite passes; **separate human security approval** recorded (not granted by the 2026-12-31 owner architecture approval); `iframe_runtime_enabled` off until then. | Phase 4 exit; Security Architect (separate human security approval) | §4 checklist, Playwright suite, threat-model review record (AC-23) |
| C-12 | Database/asset enforcement: composite workspace FKs, immutability trigger, append-only audit trigger/grants, asset active/scan check, GC/purge locking, asset bucket lifecycle has no age expiry, quarantine/takedown owner assigned. | Phase 0 migration tests; Phase 3 exit by Database + DevOps; Asset design | Constraint-denial integration tests, purge/restore race test, bucket lifecycle config review (AC-18) |

---

## 6. Material changes applied during this review

All changes are documentation only; no code, migration, or deployment was created.

### `widget-publishing-design.md`

- Status updated to **Accepted with conditions** with a link to this review; key
  decisions D9–D12 added.
- B5 and §6.4 topology hardened: preview, preview-manifest and frame hosts on separate
  registrable domains in production (MUST); API rejects preview/frame `Origin` on admin
  routes; SRI scripts require `Access-Control-Allow-Origin: *`; preview shell CSP
  includes `frame-src`; preview frame `frame-ancestors` restricted to preview origin.
- Publish flow and API: `expectedLiveVersion` added to publish/rollback with compare-and-
  set semantics and `412 LIVE_VERSION_MISMATCH`; failure table updated; publish errors now
  include `422 DRAFT_MIGRATION_FAILED`; idempotency reservation/fingerprint/expiry
  protocol corrected; PUT draft error list corrected; DELETE returns `200`; embed-domains
  idempotency cell corrected.
- Data model: `OutboxEvent` gains `workspaceId`, `nextAttemptAt`, `deadLetteredAt`,
  ordering/retention/DLQ contract and old/new publicId payload; `IdempotencyKey` gains
  `requestFingerprint` over resolved resource and preconditions, `completedAt`, expiry
  replacement rule; Asset requires active (`deletedAt IS NULL`) and bucket lifecycle
  restriction; audit append-only enforcement noted.
- Public endpoints: `manifestHash` pre-lookup validation added; preview manifest envelope
  and capability contract specified; SRI/CORS requirements added to bundle rows; preview
  manifest host access-log redaction and quota added.
- Security: threat table T4/T5/T8/T9/T15 updated; §10.4 rewritten for production and
  preview CSP, verified styling path, strict `parentOrigin`, 1 KiB flat message cap,
  `event.origin === "null"` assertion, nonce-as-correlation semantics, external frame
  scripts; §10.6 rewritten for hostname/ancestor-origin evaluation and matching rules.
- Reliability: outbox retry/DLQ/retention details; rate-limit anti-starvation policy;
  `CDN-Cache-Control`/browser split reaffirmed; manifest-major compatibility gate in
  §9.6/§14.4; Q3 resolved as mandatory C-07.
- Phase 0 deliverables expanded; Phase 4 exit criteria expanded; acceptance criteria
  AC-19 through AC-26 added; test strategy updated (idempotency races, CAS races, outbox
  DLQ/order, domain checks across browsers, tampered/missing-CORS SRI, iframe CSP/attack
  suite, preview envelope/redaction).

### ADRs

- **ADR-0001:** status Accepted with conditions; decision 9 rewritten for resolved-path
  fingerprint/expiry; new decision 12 for live-pointer compare-and-set.
- **ADR-0002:** status Accepted with conditions; decision 8 now pins the shared runtime
  chunk, single-registration model, and `Access-Control-Allow-Origin: *` requirement for
  SRI scripts (fail closed).
- **ADR-0003:** status Accepted with conditions; preview envelope contract clarified;
  manifest-major compatibility expanded from "current + previous" to every released
  major referenced by a retained version, with CI matrix and operations update.
- **ADR-0004:** status **Accepted with conditions — runtime disabled until activation
  gates pass**; CSP expanded to cover styling/fonts and both frame variants; preview
  frame `frame-ancestors` restriction; cross-origin/domain topology made mandatory;
  protocol hardened (1 KiB flat schema, origin `"null"`, only `wf:init`, strict
  `parentOrigin`, dev-only localhost, nonce purpose); security review gate replaced with
  an explicit activation checklist; N4/operations/consequences updated.
- **README/index:** statuses updated for design, ADRs, and this review.

---

## 7. Final architecture status

**APPROVED WITH CONDITIONS C-01 THROUGH C-12 — owner-approved 2026-12-31.** The core
publishing architecture is accepted as the implementation baseline.

- The Project Owner's approval (2026-12-31) is recorded at the top of this document. It
  approves ADR-0001…0004 and conditions C-01…C-12 and adopts decisions A-1…A-7.
- Phases 0–3 (contracts, draft authoring, shadow-DOM publish/delivery, version history,
  rollback, lifecycle, preview) may proceed once the Phase 0 requirements in §9 are met.
  Conditions C-01…C-12 remain implementation/verification gates; approval does not mark
  them complete.
- The iframe runtime (ADR-0004) is **not activated**: `iframe_runtime_enabled` stays off
  and iframe-mode types cannot be published or previewed until C-06, C-07, C-11, the
  Phase 4 exit criteria, and a **separate human security approval** are complete. The
  owner approval is an architecture approval, not that security approval.
- Decisions O-1 (asset limits/scanning/quarantine), O-2 (CDN/WAF provider), and O-3
  (production domain names/DNS/TLS) remain open and must not be invented; they are
  required before their stated gates.
- Nothing in this review validates actual runtime behavior; all verification items are
  implementation gates, not results.

---

## 8. Human decisions after owner approval

### 8.1 Resolved by Project Owner approval (2026-12-31)

| ID | Decision | Resolution |
|---|---|---|
| H-01 | Formal human architecture approval of ADR-0001…0004 and conditions C-01…C-12 | **Resolved 2026-12-31** — approved by WidgetForge Project Owner (see approval record) |
| H-02 / Q1 | Who may rollback/unpublish? | **Resolved** — workspace admins only; editors cannot rollback, unpublish, delete, rotate public ID, or change embed domains |
| H-03 / Q2 | Allowed-domain enforcement model | **Resolved** — soft enforcement for v1; signed embed tokens deferred (post-v1) |
| H-04 / Q4 | Retention periods | **Resolved** — 30-day soft-delete grace period; 12-month audit retention (environment-configurable per design) |
| H-05 / Q7 | Live-pointer caching | **Resolved** — PostgreSQL initially; Redis pointer caching only after load testing demonstrates need and budget benefit |
| H-10 / Q5 | Version-pinned embeds | **Resolved** — post-v1, not in v1 scope |
| H-10 / Q6 | Usage analytics | **Resolved** — post-v1, not in v1 scope |
| Q3 | Sandbox/preview/host domain topology | **Resolved** — production preview shell, preview-manifest host, and frame host MUST use registrable domain(s) separate from dashboard/API (C-07); owner-approved as part of the conditions |

### 8.2 Decisions still required — do NOT invent

| ID | Decision needed | Owner / required before |
|---|---|---|
| H-06 / O-1 / Q8 | Asset upload limits (max bytes, allowed media kinds, per-workspace quotas), scanning provider/antivirus pipeline, and post-publish quarantine/takedown owner + runbook. Publish still requires an active, scan-clean asset of an allowed kind. | Asset design + Project Owner; before Phase 2/3 exit (C-12) |
| H-07 / O-2 | CDN/WAF provider selection and capability verification (`CDN-Cache-Control` or equivalent edge header policy, tag/URL purge API, origin shield, per-IP rate limits). | Project Owner/Platform; before Phase 2 exit (C-04, C-09) |
| H-07 / O-3 | Concrete production registrable domain names, DNS, and TLS certificates for dashboard, API, CDN, asset CDN, preview shell, preview-manifest host, and frame host (separate registrable domain[s] per C-07). | Project Owner/Platform; before any production domain or preview/iframe exposure |
| H-08 | **Separate human security approval** of ADR-0004 threat model, CSP/styling results, and iframe attack suite. | Human security approver; before Phase 4 exit / `iframe_runtime_enabled` |
| H-09 | Explicit human approval for any production deployment, production migration, or secret rotation per `AGENTS.md`. | Project Owner/human operator; before Phase 5 / each production action |

---

## 9. Phase 0 implementation requirements

Phase 0 is complete only when every item below exists, is reviewed, and its tests pass
on a fresh environment. No deployable business functionality is required in Phase 0.

### 9.1 Contracts and schemas

1. **Pointer v1 JSON schema** (`pointerVersion`, `publicId`, `version`, `manifestUrl`,
   `manifestHash`, `runtimeMode` hint, `allowedDomains`, `updatedAt`) and **Manifest v1
   JSON schema** (`manifestVersion`, `deliveryId`, `version`, `publishedAt`, `type`
   `{id,version,schemaVersion}`, `runtime` `{mode,bundle,integrity}`, `locale`, `config`)
   with `additionalProperties` rules and canonical JCS byte requirements.
2. **Preview manifest envelope schema** (all required manifest fields + `version: 0`,
   `ephemeral: true`, `publishedAt`; no stored-version semantics) and the
   preview-manifest capability contract.
3. **Identifier and hash validation specs/helpers:** `publicId` `^wf_[A-Z2-7]{26}$`,
   `deliveryId` `^wd_[A-Z2-7]{26}$`, `previewSecret` `^[A-Za-z0-9_-]{43}$`,
   `manifestHash` path `^[0-9a-f]{64}$`, `contentDigest`/`manifestHash` formats, and
   validation before any DB lookup.
4. **Canonicalization and hashing library** using RFC 8785 JCS: deterministic manifest
   serialization, `manifestHash = sha256(exact bytes)`, `contentDigest = sha256(JCS(manifest
   without version/publishedAt))`; golden vectors including a field-change matrix
   (type version, schema version, runtime mode, bundle URL, SRI, config each change the
   digest; `allowedDomains` does not).
5. **DTOs, headers, and error taxonomy:** publish/rollback bodies including
   `expectedLiveVersion`, `If-Match`, `Idempotency-Key`, response envelopes, stable error
   codes (`LIVE_VERSION_MISMATCH`, `DRAFT_REVISION_MISMATCH`, `IDEMPOTENCY_CONFLICT`,
   `WIDGET_CONFIG_INVALID`, `DRAFT_MIGRATION_FAILED`, `WIDGET_TYPE_UNAVAILABLE`,
   `ASSET_NOT_PUBLISHABLE`, `VERSION_NOT_SUPPORTED`, `VERSION_NOT_FOUND`, etc.) and the
   consistent error envelope.
6. **Idempotency fingerprint specification + test vectors:** method + resolved path
   (workspace/widget/version) + canonical query + canonical body + precondition headers;
   same key behavior across widgets, endpoints, principals, expired records, and
   concurrent duplicates.
7. **Registry fixture type** (for example `faq`): schema v1, defaults, validation
   messages, content limits, migration fixture template, registry build-manifest format
   (type/version → bundle URL + SRI), and sample config + manifest.

### 9.2 Data layer baseline (Prisma + reviewed raw SQL)

8. **Baseline migration on a fresh PostgreSQL:**
   - `Widget` (`publicId` unique, `deliveryId` unique, `latestVersionNumber`,
     `publishedVersionNumber` composite FK + check, `allowedDomains`, `deletedAt`,
     `UNIQUE (id)`, `UNIQUE (workspaceId, id)`, partial listing index);
   - `WidgetDraft` (`widgetId` PK, `revision`, `schemaVersion`, `config` size check,
     `baseVersionNumber`, audit fields);
   - `WidgetVersion` (`workspaceId` + composite FK to Widget, `widgetId`, unique
     `(widgetId, versionNumber)`, `UNIQUE (workspaceId, id)`, checks for version ≥ 1 and
     runtime mode enum, manifest text, digests, trigger blocking UPDATE);
   - `Asset` (`UNIQUE (workspaceId, sha256)`, `UNIQUE (workspaceId, id)`, scan status,
     storage key, deletedAt) and `WidgetVersionAsset` (`workspaceId`, PK
     `(versionId, assetId)`, composite FKs to version and asset with same workspace,
     `ON DELETE CASCADE`/`RESTRICT`);
   - `Membership`/`Workspace` minimal FKs per identity module boundary;
   - `AuditLog` append-only trigger or restricted grants + indexes;
   - `OutboxEvent` with `workspaceId`, `nextAttemptAt`, `processedAt`, `deadLetteredAt`,
     `attempts`, `lastError`, partial claim index;
   - `IdempotencyKey` with `principalId`, `requestFingerprint`, resolved-path metadata,
     `statusCode`, `responseBody`, `completedAt`, `expiresAt`, unique
     `(workspaceId, principalId, key)`, expiry index.
9. **Constraint and trigger tests:** direct-SQL denial of version UPDATE, cross-workspace
   version/asset pin rejection, pointer FK behavior, partial-index/claim query plan
   check, audit update/delete denial, purge/restore lock ordering test plan.

### 9.3 Protocol and operational contracts

10. **Outbox worker contract:** claim query + lease, BullMQ `jobId = outbox.id`,
    backoff/jitter schedule, DLQ transition at 10 attempts, manual retry operation,
    cleanup job, idempotency and order-insensitivity tests.
11. **Iframe protocol v1 spec and validators:** message schemas (flat, 1 KiB cap, exact
    key allowlists, primitive types, ranges), opaque-origin (`"null"`) assertion plus
    source + nonce validation, duplicate-init rules, strict `parentOrigin` validation,
    production vs preview host/path rules, preview `frame-ancestors` variant. Include
    adversarial test vectors before any frame implementation.
12. **CSP and topology configuration:** production and preview frame CSP templates;
    preview shell CSP (including `frame-src`) and dashboard `frame-src`; environment
    config validator that refuses production topology where preview/preview-manifest/
    frame share a registrable domain with dashboard/API; API origin-rejection rule for
    preview/frame `Origin` on admin routes; CDN config contract for browser/edge cache
    headers, CORS `*` on SRI scripts, purge tags.
13. **Iframe styling/CSP spike:** minimal frame shell + one styled fixture widget tested
    under the exact production CSP in Chromium, Firefox, and Safari; choose and record the
    styling delivery mechanism (e.g. CDN-hosted CSS with `style-src` allowlist) before
    Phase 4 planning is locked.
14. **Embed-domain checker spec/algorithm:** hostname normalization, IDNA/punycode,
    wildcard semantics, ports ignored, IP literals, ancestor-origin handling, preview
    bypass; test vectors.
15. **Rate-limit policy spec:** bucket keys, thresholds, local fallback behavior, and
    explicit prohibition on shared per-`publicId` rejection quotas for cached traffic.
16. **Test harness and CI gates:** Vitest with Testcontainers PostgreSQL/Redis, Supertest
    harness, Playwright baseline with isolated preview/frame hosts (HTTPS or documented
    local equivalent), contract fixture validation (including example IDs and JSON
    blocks), SRI tamper/missing-CORS fixtures, loader × manifest-major compatibility
    fixture mechanism, bundle-size check, migration test command. No production deploy
    job or secrets.

---

## 10. Exact implementation order

H-01 is complete: the Project Owner approved ADR-0001…0004 and conditions C-01…C-12 on
2026-12-31 (approval record at the top of this document). Phase 0 may start; implement in
this exact order, with each step ending in the listed local checks passing before the
next starts. Decisions O-1/O-2/O-3 and the separate iframe security approval (H-08)
remain open for their later gates and do not block Phase 0.

1. **Approval recorded (complete 2026-12-31).** ADR-0001…0004 and conditions C-01…C-12
   are owner-approved; H-02…H-05 and H-10 are resolved. No further action here; O-1, O-2,
   O-3, H-08 remain tracked for Phase 2/3/4 gates.
2. **Wait-free contract artifacts (Phase 0.1):** write pointer/manifest/preview JSON
   schemas, identifier/hash helpers, canonical JCS/crypto golden vectors, error code
   catalog, DTO definitions, idempotency fingerprint vectors, preview capability envelope,
   and registry fixture type. Unit/contract tests only.
3. **Database baseline (Phase 0.2):** baseline Prisma migration with raw SQL for
   composite FKs, checks, partial indexes, immutability/append-only triggers, outbox and
   idempotency columns; test migration on fresh PostgreSQL and constraint denial tests.
4. **Persistence primitives (Phase 0.3):** idempotency reservation/replay/expiry
   primitive, outbox claim/retry/DLQ/cleanup jobs, audit writer, draft row-lock helper,
   asset pin/GC lock helpers; integration tests against real PostgreSQL/Redis.
5. **Protocol/configuration contracts (Phase 0.4):** iframe protocol schema + validators
   + adversarial vectors; CSP/topology templates and production config validator; iframe
   styling/CSP browser spike; embed-domain checker; rate-limit policy; contract/CI gates.
   Complete the Phase 0 exit checklist.
6. **Phase 1 — Draft authoring:** `WidgetsModule`/`DraftsModule` create/list/get/update
   draft, pure GET with in-memory migration view, `If-Match`, validation report, audit
   for create/restore, auth/workspace guard harness; minimal editor UI with autosave and
   accessible error states; run all Phase 1 tests including pure-GET revision stability.
7. **Phase 2a — Publish core:** publish transaction with row lock, draft revision and
   `expectedLiveVersion` checks, registry resolution/migrations, strict validation,
   normalization, asset locking/pinning, manifest build + hashes, version allocation,
   no-op path (draft canonicalization, audit, idempotency, no outbox), audit/outbox/
   idempotency in one commit; injected-failure and concurrency tests.
8. **Phase 2b — Shadow-DOM delivery:** `DeliveryModule` pointer + manifest routes with
   browser/edge header split, ETag, CORS, `deliveryId` paths, validation regexes; CDN
   staging config with purge/rate limits; loader/runtime + FAQ renderer with SRI classic
   script loading, CORS `*`, hash checks, pointer `allowedDomains` soft check, lazy mount,
   duplicate protection, teardown, fallback; install snippet UI; outbox event write +
   basic worker purge; staging cache and tampered/missing-CORS tests; `publishing_enabled`
   flag per §14.
9. **Phase 3a — Lifecycle and history:** version list/detail, rollback (with
   `expectedLiveVersion`), unpublish, soft delete/restore, public-ID rotation, restore
   version to draft; full outbox scheduler/DLQ/manual retry/cleanup; purge worker with
   locked asset GC; allowed-domains persistence in pointer; feature flags
   `rollback_enabled`, `embed_allowed_domains_enabled` (off until C-08 tests); tests
   including rotate → rollback → manifest load and purge/restore race.
10. **Phase 3b — Preview (Shadow DOM path):** `PreviewModule`, preview session minting
    (fragment token), bearer-header manifest retrieval, preview-origin CORS without
    credentials, preview manifest envelope/Redis TTL/quota, preview shell + CSP
    (`frame-src` included), capability redaction, preview DOM/a11y parity and origin
    isolation tests; `preview_sessions_enabled`.
11. **Phase 4a — Iframe runtime build (flag off):** frame shell host on separate
    registrable domain with production and preview CSP variants (verified styling path,
    external scripts, SRI bundle loading), preview manifest host + ephemeral capability
    URL, iframe adapter + protocol v1 handshake and validators (1 KiB flat messages,
    origin `"null"`, source/nonce, strict `parentOrigin`, only `wf:init`), preview frame
    `frame-ancestors`, resize/error handling, teardown; threat-model update.
12. **Phase 4b — Iframe security verification and sign-off:** run Playwright attack suite
    (spoofed frames, oversized/nested/rapid, non-null origin, nonce mismatch, host/path
    confusion, preview frame-ancestors, no secrets/cookies/bearer in frame), ZAP baseline
    on preview/public origins, cross-browser CSP/styling test, capability redaction and
    quota tests; resolve findings; obtain **human security sign-off (H-08)**; only then
    enable `iframe_runtime_enabled` for internal/test workspaces, then cohort. If any
    condition fails, keep the flag off and ship Phases 0–3 without iframe types.
13. **Phase 5 — Staged rollout:** beta cohort enablement, dashboards/alerts verified,
    rollback/DLQ/restore drills (restore drill includes asset hash spot checks and
    pointer purges), documentation in `docs/widgets` and runbooks; any production
    deployment/migration/secret action requires explicit human approval (H-09).

Implementation dependencies: Phase 0 → Phase 1 → Phase 2a → Phase 2b → Phase 3a →
Phase 3b → Phase 4a → Phase 4b → Phase 5. Rollback UI may be developed in parallel with
Phase 2b once Phase 0 contracts are frozen, but must not be enabled before Phase 3a exit.
Phase 4 work stays flag-off and does not block Phase 2/3 rollout of Shadow DOM widgets.

---

## 11. Review checks actually performed

- Read `AGENTS.md` and all six design/ADR documents in full from disk (including checking
  file inventory and SHA-256 fingerprints for the reviewed inputs).
- Cross-checked every flow, data-model constraint, API row, event type, cache header,
  CSP/sandbox rule, identifier regex, and acceptance criterion against the twelve review
  areas and `AGENTS.md`.
- Applied the documentation remediations listed in §6, then ran static checks: all
  internal Markdown links resolve; all example JSON blocks parse; all example `wf_`/`wd_`
  identifiers match their validation regex; code fences are balanced; Mermaid blocks are
  syntactically reviewed (no semicolons; not rendered with a Mermaid CLI).
- Not run: application unit/integration/Playwright/k6/ZAP tests, Prisma migration,
  typecheck/lint/build, browser CSP spike, or any deployment. No application code exists
  in the repository at review time; every verification item above is a forward
  implementation condition, not a completed check.
