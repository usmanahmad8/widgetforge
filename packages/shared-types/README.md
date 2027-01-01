# `@widgetforge/shared-types`

Phase 0.1 contract artifacts for WidgetForge: JSON Schemas, Zod/TypeScript schemas,
identifier helpers, RFC 8785 JCS canonicalization + SHA-256 helpers, DTOs, headers, error
taxonomy/envelope, idempotency fingerprint helpers, and preview manifest/capability
contracts.

Pure library: no database, network, filesystem, or logging side effects (only Node's
`node:crypto` for randomness/hashing). **No domain routes, persistence, or migrations
live here** (Phase 0.2/0.3).

## JSON Schemas (`schemas/`)

All are JSON Schema Draft 2020-12 with stable URN `$id`s; exported at
`@widgetforge/shared-types/schemas/<file>`. Tests compile them with Ajv 8.21
(`ajv/dist/2020` + `ajv-formats`) and validate both accepted and rejected fixtures.

| File                                      | `$id`                                                   | Contract                                                                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pointer-v1.schema.json`                  | `urn:widgetforge:schema:pointer:v1`                     | Live pointer (`pointerVersion`, `publicId`, `version`, `manifestUrl`, `manifestHash`, `runtimeMode` hint, `allowedDomains`, `updatedAt`); strict top-level (`additionalProperties: false`)                          |
| `manifest-v1.schema.json`                 | `urn:widgetforge:schema:manifest:v1`                    | Immutable stored manifest (`manifestVersion: 1`, positive `version`, `deliveryId`, `publishedAt`, `type`, `runtime`, `locale`, `config`); strict top-level/type/runtime; no `publicId`/`allowedDomains`/`ephemeral` |
| `preview-manifest.schema.json`            | `urn:widgetforge:schema:preview-manifest:v1`            | Ephemeral preview manifest: all manifest fields plus `version: 0` and `ephemeral: true`; never accepted by the stored manifest schema                                                                               |
| `preview-manifest-descriptor.schema.json` | `urn:widgetforge:schema:preview-manifest-descriptor:v1` | `GET /v1/preview/manifest` envelope `{ manifest, previewManifestUrl?, previewManifestHash?, expiresAt }`; capability URL/hash required only for `sandboxed-iframe`                                                  |
| `error-envelope.schema.json`              | `urn:widgetforge:schema:error-envelope:v1`              | One consistent `{ error: { code, message, details?, requestId } }` envelope                                                                                                                                         |

`config` is an open JSON object at the manifest layer; the registry's per-type schema
validates its contents. `manifestVersion: 1` is additive-only in future; breaking shape,
semantics, or hashing rules require a new manifest major.

## Canonicalization and hashing

- `canonicalizeJcs(value)` — RFC 8785 JCS using UTF-16 code-unit key sorting and
  ECMAScript number serialization (including `-0` → `0`). Rejects non-finite numbers,
  non-plain objects, holes, `undefined`, functions, symbols, BigInt, and lone surrogates
  with `JcsCanonicalizationError` (no partial output).
- `canonicalManifestBytes(manifest)` — exact JCS text of a manifest (stored or preview).
- `sha256Hex(data)` — lowercase 64-hex SHA-256 over UTF-8 text or bytes.
- `manifestHash = "sha256:" + sha256Hex(JCS(manifest))` via `computeManifestHash`.
- `contentDigest = "sha256:" + sha256Hex(JCS(manifest without ONLY version and
publishedAt))` via `computeContentDigest` (stored manifests only; preview manifests
  throw because they have no contentDigest semantics).
- `allowedDomains` is deliberately absent from every manifest; changing policy in the
  pointer never changes either digest. Changing `type.version`, `type.schemaVersion`,
  `runtime.mode`, `runtime.bundle`, `runtime.integrity`, `locale`, `deliveryId`, or
  `config` changes both digests; changing only `version`/`publishedAt` changes only
  `manifestHash`.
- Golden vectors/fixtures: `test/fixtures/golden-manifest.json` and
  `test/fixtures/golden-vectors.json`; tests cover the field-change matrix, preview
  separation, and canonical byte limits (`MAX_POINTER_BYTES = 4 KiB`,
  `MAX_MANIFEST_BYTES = 320 KiB`). A production manifest document is stored as canonical
  text; serve/hash the exact bytes, never re-serialize from JSONB.

## Identifiers and lookup validation

Validate format **before any DB lookup** (invalid public delivery identifiers return 404
without a query):

| Value                     | Regex/format                              | Helpers                                                                |
| ------------------------- | ----------------------------------------- | ---------------------------------------------------------------------- |
| `publicId`                | `^wf_[A-Z2-7]{26}$` (128-bit Base32)      | `PUBLIC_ID_PATTERN`, `isPublicId`, `generatePublicId`                  |
| `deliveryId`              | `^wd_[A-Z2-7]{26}$` (128-bit Base32)      | `DELIVERY_ID_PATTERN`, `isDeliveryId`, `generateDeliveryId`            |
| `previewSecret`           | `^[A-Za-z0-9_-]{43}$` (256-bit base64url) | `PREVIEW_SECRET_PATTERN`, `isPreviewSecret`, `generatePreviewSecret`   |
| manifest hash path        | `^[0-9a-f]{64}$`                          | `MANIFEST_HASH_PATH_PATTERN`, `isManifestHashPath`                     |
| manifest hash/digest      | `^sha256:[0-9a-f]{64}$`                   | `isSha256Digest`, `stripSha256Prefix`, `formatSha256Digest`            |
| `Idempotency-Key`         | 16–128 visible ASCII chars, no whitespace | `IDEMPOTENCY_KEY_PATTERN`, `isIdempotencyKey`, `idempotencyKeySchema`  |
| `If-Match` draft revision | `"<positive integer>"`                    | `formatIfMatchRevision`, `parseIfMatchRevision`, `ifMatchHeaderSchema` |

Manifest delivery helper: `buildManifestPath`/`buildManifestUrl` produce
`/m/{deliveryId}/v/{version}/{manifestHashPath}/manifest.json` (HTTPS, immutable
`deliveryId`, never `publicId`); `parseManifestUrl` returns `{ deliveryId, version,
manifestHashPath, manifestHash }` or null. Generated IDs are random and validated in
tests over many samples.

## DTOs, headers, errors

- `publishWidgetRequestSchema`: strict `{ draftRevision, expectedLiveVersion?,
note? }`; `expectedLiveVersion` is a positive integer or `null` (never-published /
  unpublished), optional only for API compatibility (the dashboard always sends it).
- `rollbackWidgetRequestSchema`: strict `{ toVersion, expectedLiveVersion?, reason? }`.
- Initial response envelopes: `publishWidgetResponseSchema` enforces
  `changed=true → version allocated and liveVersion===version` and
  `changed=false → version null, liveVersion non-null`; `rollbackWidgetResponseSchema`
  reports `{ changed, liveVersion }`. Additive fields may be added within `/v1`.
- Header constants: `IF_MATCH_HEADER`, `IDEMPOTENCY_KEY_HEADER`, `RETRY_AFTER_HEADER`,
  `JSON_CONTENT_TYPE` (`application/json; charset=utf-8`).
- `ERROR_CODES` = `API_ERROR_CODES` + `LOADER_ERROR_CODES`; `ERROR_CATALOG` gives a safe
  default message and HTTP status for every API code; `createErrorEnvelope` produces the
  strict `ErrorEnvelope` (`details` optional, `requestId` required matching
  `req_[A-Za-z0-9]{8,64}`). Never put stack traces, SQL, internal hostnames, secrets,
  tokens, or request headers in `message`/`details`.
- API codes include `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `CSRF_INVALID`,
  `NOT_FOUND`, `WIDGET_NOT_AVAILABLE`, `VERSION_NOT_FOUND`, `IDEMPOTENCY_CONFLICT`,
  `NOT_DELETED`, `DRAFT_REVISION_MISMATCH`, `LIVE_VERSION_MISMATCH`, `WIDGET_CHANGED`,
  `PAYLOAD_TOO_LARGE`, `WIDGET_CONFIG_INVALID`, `DRAFT_MIGRATION_FAILED`,
  `WIDGET_TYPE_UNAVAILABLE`, `ASSET_NOT_PUBLISHABLE`, `VERSION_NOT_SUPPORTED`,
  `RATE_LIMITED`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`.
- Loader codes: `POINTER_UNAVAILABLE`, `POINTER_INVALID`, `DOMAIN_NOT_ALLOWED`,
  `MANIFEST_FETCH_FAILED`, `MANIFEST_HASH_MISMATCH`, `UNSUPPORTED_MANIFEST_VERSION`,
  `BUNDLE_FAILED`, `RENDER_FAILED`.
- `VALIDATION_FAILED` / `WIDGET_CONFIG_INVALID` details use
  `{ errors: [{ path, code, message }] }` (`validationIssueSchema`,
  `widgetConfigInvalidDetailsSchema`; codes are stable uppercase tokens like
  `INVALID_URL`).

## Idempotency fingerprint contract

`computeIdempotencyFingerprint(input)` returns **SHA-256 hex (64 chars, no prefix)** of
the JCS payload produced by `buildIdempotencyFingerprintPayload(input)`:

```json
{
  "body": "<JCS(request body), or null when no body>",
  "method": "POST",
  "path": "/v1/workspaces/{workspaceId}/widgets/{widgetId}/...",
  "preconditionHeaders": { "ifMatch": "\"4\"" },
  "query": "cursor=abc&limit=20"
}
```

- `method` is uppercased; `path` is the **resolved** request path (actual workspace,
  widget, and version IDs, never the route template) without query/fragment.
- `query`: decoded pairs re-encoded with RFC 3986 percent-encoding (space `%20`),
  sorted by encoded name then encoded value; duplicates preserved; empty → `""`.
- `body`: JCS text of the parsed JSON body; absent body → JSON `null` (so absent ≠ `{}`).
- `ifMatch`: trimmed raw `If-Match` value or `null`; quoted revision changes fingerprint.
- The key itself and workspace/principal IDs are **not** in the payload. Record scope is
  `idempotencyScopeKey(workspaceId, principalId, key)` (unique
  `(workspaceId, principalId, key)`); another principal using the same key string is
  independent.
- TTL: `IDEMPOTENCY_TTL_MS` = 24 h from completion (`idempotencyExpiresAt(completedAt)`).
  `expiresAt <= now` is expired and treated as absent/replaceable even before cleanup.
- `classifyIdempotencyRecord(record, { requestFingerprint, now })` returns:
  - `absent` — no record for `(workspaceId, principalId, key)`;
  - `expired` — record exists but `expiresAt <= now` (replace and execute);
  - `replay` — unexpired + same fingerprint (return stored status/body, no re-execution);
  - `conflict` — unexpired + different fingerprint → `409 IDEMPOTENCY_CONFLICT`.
- Same key across different widgets/endpoints changes the resolved path (and usually
  body), producing a different fingerprint → `conflict` within the same
  workspace/principal. Same bytes for another principal are independent.
- Concurrent duplicates (persistence contract, Phase 0.2/0.3): the key row is reserved in
  the mutation transaction before work; a concurrent duplicate blocks on the unique
  constraint, rolls back its aborted insert, and replays the committed result. A
  transaction that fails before commit stores nothing, so retry re-evaluates safely.
- Test vectors: `test/fixtures/golden-vectors.json` (`idempotencyVectors`) pin
  canonical payloads and fingerprints for publish, rollback, and duplicate-query cases;
  tests also cover query canonicalization, key-order/method case, resource/header
  sensitivity, expiry boundary, scope isolation, and replay/conflict/expired/absent
  classification.

## Preview contracts

- `PreviewSessionRequest`: exactly one of `{ draftRevision }` or `{ config }`.
- `PreviewSessionResponse`: `{ previewUrl, expiresAt }`; `previewUrl` is HTTPS and
  carries the 43-char preview token **only in the URL fragment** (`#<token>`), never in
  path/query. `PREVIEW_SESSION_TTL_MS` = 10 minutes.
- `PreviewManifestDescriptor`: `{ manifest: previewManifest, previewManifestUrl?,
previewManifestHash?, expiresAt }`. For `runtime.mode === "sandboxed-iframe"` both
  capability URL and hash are required and `previewManifestHash` must equal
  `computeManifestHash(manifest)`; for `shadow-dom` both must be absent.
- Capability URL: `buildPreviewCapabilityUrl(origin, secret)` →
  `https://<preview-manifest-host>/v/{previewSecret}/manifest.json`; helpers
  `parsePreviewCapabilityUrl`, `isPreviewCapabilityUrl`, `parsePreviewCapabilityPath`.
  Single-purpose, read-only, possession-based, `no-store`, CORS `*`, TTL ≤ 10 minutes,
  secrets never logged (redact/hashed prefix only); preview shell/frame variants only.

## Scripts

| Script      | Purpose                                                 |
| ----------- | ------------------------------------------------------- |
| `build`     | Compile `src/` to `dist/` (declarations + sourcemaps)   |
| `typecheck` | `tsc -p tsconfig.json --noEmit` (source, tests, config) |
| `test`      | Vitest unit/contract tests (no database/Redis required) |
| `lint`      | ESLint for source, tests, config                        |

Run inside WSL Ubuntu via `pnpm --filter @widgetforge/shared-types <script>` from the
repo root.
