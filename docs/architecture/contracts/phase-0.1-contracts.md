# Phase 0.1 — Wait-Free Contract Artifacts

- Status: **COMPLETE (2027-01-01, local implementation verified in WSL)**
- Post-handoff update (2027-01-02): Phase 0.2 (database baseline) completed; see
  [`phase-0.2-database-baseline.md`](./phase-0.2-database-baseline.md). Phase 0.3
  (persistence primitives) completed 2027-01-02; see
  [`phase-0.3-persistence-primitives.md`](./phase-0.3-persistence-primitives.md). Phase
  0.4 (protocol/configuration contracts) is next.
- Requirement source:
  [`widget-publishing-acceptance-review.md`](../reviews/widget-publishing-acceptance-review.md)
  §9.1 and §10 step 2 (Phase 0.1); approved architecture ADR-0001…0004 and design §6.5,
  §7, §9, §10.6, §14.4.
- Packages added:
  [`packages/shared-types`](../../../packages/shared-types/README.md) and
  [`packages/widget-core`](../../../packages/widget-core/README.md)
- Scope: contract artifacts and unit/contract tests only. **No database migration,
  persistence service, domain API route, UI, renderer, or production configuration was
  added.** Phase 0.2 (baseline Prisma migration + constraint tests) followed on
  2027-01-02 (see the post-handoff note above).

## 1. Acceptance-review §9.1 coverage

| # | Required artifact | Implementation |
| --- | --- | --- |
| 1 | Pointer v1 and Manifest v1 JSON schemas with `additionalProperties` rules and canonical JCS bytes | `packages/shared-types/schemas/pointer-v1.schema.json`, `manifest-v1.schema.json`; Zod `pointerV1Schema`, `manifestV1Schema`; strict objects; JCS/hash helpers and `test/unit/schemas.test.ts`, `jcs-hashing.test.ts` |
| 2 | Preview manifest envelope schema + preview-manifest capability contract | `schemas/preview-manifest.schema.json`, `schemas/preview-manifest-descriptor.schema.json`; Zod `previewManifestV1Schema`, `previewManifestDescriptorSchema`; capability URL/path helpers, preview session DTOs; `test/unit/preview.test.ts` |
| 3 | Identifier/hash specs/helpers validated before DB lookup | `src/identifiers.ts` (`PUBLIC_ID_PATTERN` `^wf_[A-Z2-7]{26}$`, `DELIVERY_ID_PATTERN` `^wd_[A-Z2-7]{26}$`, `PREVIEW_SECRET_PATTERN` `^[A-Za-z0-9_-]{43}$`, `MANIFEST_HASH_PATH_PATTERN` `^[0-9a-f]{64}$`, digest helpers, If-Match/Idempotency-Key), `src/pointer.ts` manifest URL builders/parsers; `test/unit/identifiers.test.ts` |
| 4 | RFC 8785 JCS canonicalization + hashing library and golden vectors/field-change matrix | `src/jcs.ts`, `src/hashing.ts`; `test/fixtures/golden-manifest.json`, `golden-vectors.json`; `test/unit/jcs-hashing.test.ts` (type version, schema version, runtime mode, bundle URL, SRI, config, locale, deliveryId change both digests; version/publishedAt change only manifestHash; allowedDomains changes neither) |
| 5 | DTOs, headers, error taxonomy, consistent error envelope | `src/dto.ts` (publish/rollback requests with optional nullable `expectedLiveVersion`, initial response envelopes), `src/headers.ts` (`If-Match`, `Idempotency-Key`, `Retry-After`, JSON content type), `src/errors.ts` (`ERROR_CODES`, `ERROR_CATALOG`, HTTP mappings, `errorEnvelopeSchema`, `createErrorEnvelope`, validation issue/details schemas), `schemas/error-envelope.schema.json`; `test/unit/idempotency-dto-errors.test.ts`, `schemas.test.ts` |
| 6 | Idempotency fingerprint specification + test vectors | `src/idempotency.ts` (`canonicalizeQuery`, `buildIdempotencyFingerprintPayload`, `computeIdempotencyFingerprint`, `idempotencyExpiresAt`, `idempotencyScopeKey`, `classifyIdempotencyRecord`); vectors in `test/fixtures/golden-vectors.json`; behavior table in §3 |
| 7 | Registry fixture type (`faq`) schema v1, defaults, validation messages, content limits, migration fixture template, registry build-manifest format, sample config + manifest | `packages/widget-core/src/faq.ts`, `fixtures/*.json`, `fixtures/faq.bundle.js`; `test/unit/faq.test.ts` |

## 2. Key contract decisions

- **Package placement follows the approved architecture:** `@widgetforge/shared-types`
  owns DTO/types/schemas/contract helpers for widgets, versions, pointer, manifest, and
  preview; `@widgetforge/widget-core` is the trusted registry and owns the `faq` fixture
  type and registry build-manifest format. Both are ESM, strict TypeScript, private,
  AGPL-3.0-only.
- **Two representations, one contract:** JSON Schema Draft 2020-12 files (with URN `$id`s)
  are the language-neutral artifacts; Zod 4.6.7 schemas in `shared-types` give runtime
  validation and inferred types. Ajv 8.21 (dev dependency) compiles and validates every
  JSON Schema against accepted/rejected fixtures in tests.
- **Strict producer schemas, tolerant consumers where versioning allows:** all contract
  objects reject unknown fields with `additionalProperties: false` / `z.strictObject`.
  Manifest v1 is additive-only in future: new optional fields can be added to v1 while
  older consumers ignore them; breaking shape/semantics/hashing requires a new manifest
  major. `config` remains an open JSON object at the manifest layer; the per-type schema
  validates it.
- **Manifest never contains `publicId` or `allowedDomains`:** the manifest uses immutable
  `deliveryId`; `allowedDomains` is mutable pointer policy only. This is enforced by
  strict schemas and the digest tests.
- **Preview is structurally separate:** preview envelopes require `version: 0` and
  `ephemeral: true`; stored manifest validation rejects them and preview validation
  rejects stored manifests. `contentDigest` throws for previews.
- **JCS is implemented in-repo (no extra runtime dependency):** `canonicalizeJcs` follows
  RFC 8785/ECMAScript serialization: UTF-16 code-unit key sort, `JSON.stringify` string
  escaping with well-formed Unicode enforcement, finite numbers only, `-0` → `0`, plain
  JSON values only. It throws `JcsCanonicalizationError` without emitting partial output.
- **DTO envelopes are initial v1 shapes:** publish response `{ changed, draftRevision,
  liveVersion, version }` with invariants (changed=true allocates version and moves live
  pointer to it; changed=false has `version: null` and an existing live version);
  rollback response `{ changed, liveVersion }`. Additive response fields within `/v1` are
  allowed later. `note` is trimmed and capped at 280 characters (matches
  `widget_versions.note` in the Phase 0.2 baseline); `reason` is trimmed and capped at
  500 characters.
- **Error catalog:** `API_ERROR_CODES` includes the acceptance-review codes plus the
  standard auth/request/internal codes; `LOADER_ERROR_CODES` covers the public loader
  contract (`POINTER_*`, `DOMAIN_NOT_ALLOWED`, `MANIFEST_*`, `UNSUPPORTED_MANIFEST_VERSION`,
  `BUNDLE_FAILED`, `RENDER_FAILED`). Every API code has a safe default message and HTTP
  status. `requestId` matches `req_[A-Za-z0-9]{8,64}`; `details` is an optional JSON
  object; no stack traces/SQL/hosts/secrets/tokens in messages or details.
- **`allowedDomains` contract in Phase 0.1** rejects schemes/ports/paths/uppercase/wildcards
  that are not `*.hostname`; detailed IDNA/wildcard/ancestor-origin evaluation is the
  Phase 0.4 embed-domain checker (`acceptance review §9.3 item 14`) and is intentionally
  not implemented here.

## 3. Idempotency behavior contract

Scope: unique `(workspaceId, principalId, key)`; key string itself is 16–128 visible ASCII
characters (no whitespace), generated by the client. The fingerprint is SHA-256 over the
JCS payload documented in `packages/shared-types/README.md`:

`{ method, path, query, body, preconditionHeaders: { ifMatch } }`

| Scenario | Request fingerprint | Record scope | Expected result |
| --- | --- | --- | --- |
| Same workspace/principal/key + same method/resolved path/query/body/If-Match | Equal | Same | Replay stored status/body; no re-execution; concurrent duplicate waits on the unique constraint, rolls back its aborted insert, replays committed result |
| Same workspace/principal/key, different widget/version resolved path | Different (path included) | Same | `409 IDEMPOTENCY_CONFLICT`; replaying widget A's response for widget B is impossible |
| Same workspace/principal/key, different endpoint/route (e.g. publish vs rollback) | Different (path + body included) | Same | `409 IDEMPOTENCY_CONFLICT` |
| Same workspace/principal/key, different body, query, or `If-Match` | Different | Same | `409 IDEMPOTENCY_CONFLICT` |
| Another principal in the same workspace uses the same key string | Same payload may produce same fingerprint | **Different** scope (`principalId`) | Independent request/record; neither replays the other |
| Another workspace uses the same key/principal string | Same/independent | **Different** scope (`workspaceId`) | Independent request/record |
| Existing record is expired (`expiresAt <= now`, including exact boundary) | Any | Same | Treated as absent/replaceable before reservation; request executes and new record supersedes it even if cleanup hasn't run |
| Existing unexpired record | Same | Same | Replay committed successful/no-op response |
| Operation rolls back before commit | — | No committed record | Retry re-evaluates safely; no partial idempotency row |
| TTL | — | 24 h from completion (`IDEMPOTENCY_TTL_MS`) | `expiresAt = completedAt + 24h`; expired records are reclaimable |

Storage/transaction implementation (reservation inside the mutation transaction, unique
constraint, concurrent duplicate wait/rollback/replay) is a Phase 0.2/0.3 persistence
obligation; Phase 0.1 pins the fingerprint, scope, TTL, and pure classification
(`classifyIdempotencyRecord` → `absent` / `expired` / `replay` / `conflict`). Test vectors
cover publish, rollback, and duplicate-query cases plus sensitivity to widget, endpoint,
workspace, query, body, and `If-Match`; scope/expiry/classification are unit-tested.

## 4. Preview-manifest capability contract

- Preview session request: exactly one of `{ draftRevision }` or `{ config }`.
- Preview URL token: 43-char base64url (256 bits), delivered **only** in the URL fragment
  (`https://<preview-host>/#<token>`); never in path/query/logs/referrer. TTL 10 min.
- `GET /v1/preview/manifest` returns `{ manifest, previewManifestUrl?, previewManifestHash?,
  expiresAt }`; capability URL + hash are present **only** for `sandboxed-iframe` types.
- Capability URL: `https://<preview-manifest-host>/v/{previewSecret}/manifest.json`;
  single-purpose, read-only, possession-based, `no-store`, `Access-Control-Allow-Origin:
  *`, no cookies, ≤ 10 min TTL, rate-limited; access logs redact the secret (hashed prefix
  or no path). Descriptor `previewManifestHash` must equal `sha256(JCS(preview manifest))`.
- Preview caps are rejected by the stored production manifest schema; only preview shell
  and preview-frame variants accept them. Full protocol/CSP host topology validators are
  Phase 0.4.

## 5. Verification performed (Phase 0.1)

- `@widgetforge/shared-types`: build, typecheck, lint pass; **5 test files / 121 tests**
  (JCS/hash/golden/field-change, identifiers/manifest URLs, idempotency/DTO/errors,
  preview envelope/capability, JSON Schema + Zod valid/invalid matrix).
- `@widgetforge/widget-core`: build, typecheck, lint pass; **1 test file / 12 tests**
  (FAQ schema/defaults/messages/limits, strictness, registry build manifest + real SRI of
  fixture bundle, sample config/manifest, preview derivation, migration template,
  metadata consistency).
- New tests total **133**. Root workspace checks (format, lint, typecheck, unit tests,
  build, integration, CI) are run after docs/status updates; no database migration was
  added.

## 6. Handoff to Phase 0.2

Next per acceptance review §10 step 3 is the **database baseline**: baseline Prisma
migration on fresh PostgreSQL with reviewed raw SQL for composite FKs, checks, partial
indexes, immutability/append-only triggers, outbox/idempotency columns, and constraint
tests, plus enabling the CI migration/drift gate. `faq` schema v1, manifest/pointer
contracts, idempotency fingerprint vectors, error/DTO contracts, and the registry
build-manifest format are now fixed inputs for that step. Open owner decisions O-1/O-2/O-3
and the separate iframe security approval (H-08) remain open; no production deployment,
migration, or domain feature is implied by this phase.
