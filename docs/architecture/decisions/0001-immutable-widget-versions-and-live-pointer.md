# ADR-0001: Immutable widget versions with a live pointer and pointer-based rollback

- Status: Accepted — **owner-approved with conditions C-01 through C-12 on 2026-12-31**
  (conditions remain implementation/verification gates; approval record in
  [`../reviews/widget-publishing-acceptance-review.md`](../reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record))
- Date: 2026-12-31
- Decision participants: WidgetForge architecture lead; principal architect, application
  security architect, database architect, and CDN/infrastructure architect acceptance
  review (AI-assisted); **approved by the WidgetForge Project Owner (human) on
  2026-12-31**
- Related design: [`../widget-publishing-design.md`](../widget-publishing-design.md) §7,
  §8, §9

## Context and problem

WidgetForge separates private authoring from public delivery. Editors need a working
copy they can change freely, while visitors need a stable widget that never renders a
half-validated configuration. The platform constitution already requires that published
widget versions are immutable and that editing creates a new draft/version, with
explicit publish/version/rollback behavior and tested config migrations. It does not say:

1. whether rollback creates a new version or moves a pointer to an existing version;
2. whether version numbers keep increasing across rollbacks and unpublishes;
3. how the live version is represented alongside the latest allocated version;
4. how publish state, audit trail, and cache invalidation stay consistent when a process
   crashes mid-publish.

These choices affect every admin API response, the UI for version history, the public
delivery contract, audit semantics, and incident response.

## Decision

1. **One mutable draft per widget.** A `Widget` has exactly one `WidgetDraft` holding the
   working configuration and a monotonic `revision`. Draft writes are full-replacement,
   optimistic-concurrency updates (`If-Match`/`revision`). Saving a schema-invalid but
   structurally bounded config is allowed; preview and publish require a valid config.
2. **Publish creates an immutable snapshot.** Publishing validates and normalizes the
   draft against the trusted registry, resolves registry metadata (type version, schema
   version, runtime mode, renderer bundle), builds a canonical manifest, and inserts a
   new `WidgetVersion`. Versions are append-only; a database trigger rejects any update
   to the version table.
3. **Version numbers are monotonic per widget and never reused.** The first publish is
   v1. `Widget.latestVersionNumber` starts at 0 and is incremented by exactly one per
   successful publish, even after rollback or unpublish. A widget's versions are never
   deleted while the widget exists.
4. **The live version is a separate pointer.** `Widget.publishedVersionNumber` is a
   nullable composite foreign key to `(widgetId, versionNumber)` of the widget's own
   versions. Public delivery and the admin UI read the live version from this pointer,
   never from `MAX(versionNumber)`.
5. **Publishing is atomic and symmetric with rollback.** In one database transaction:
   lock the widget row; verify draft revision; validate/normalize; allocate
   `latestVersionNumber + 1`; insert the version and asset pins; set the live pointer;
   set the draft to the canonical normalized config with a new revision; insert the
   audit log and a transactional outbox event; store the idempotency response. A failure
   before commit changes nothing.
6. **Rollback moves the live pointer only.** An admin may set
   `publishedVersionNumber` to any retained version of that widget that the deployed
   runtime still supports. Rollback does not create a version, does not decrement
   `latestVersionNumber`, does not change any version row, and does not modify the draft.
   The next publish after a rollback creates `latestVersionNumber + 1`.
7. **Unpublish clears the pointer.** It keeps versions, draft, and the latest version
   number. Re-publishing creates the next number.
8. **Publishing identical content is a no-op.** `contentDigest` is the SHA-256 of the
   canonical manifest with only `version` and `publishedAt` removed, so it covers every
   pinned input: manifest version, immutable delivery ID, type ID/version/schema version,
   runtime mode, renderer bundle URL + integrity, locale, and normalized config. Mutable
   embed policy (allowed domains) is delivered by the pointer and is not part of it. If
   the normalized draft produces the same digest as the live version, publish allocates
   no version and creates no outbox event; the draft is still rewritten to the canonical
   normalized config with one revision increment, and a `widget.publish_noop` audit
   record plus the idempotency response are written in the same transaction. The response
   is `200 changed=false` with the new draft revision. A registry change that alters the
   pinned bundle URL/integrity or type version changes the digest and therefore produces
   a new version rather than a no-op.
9. **Idempotency.** Publish, rollback, unpublish, delete, restore, public-ID rotation, and
   restore-to-draft accept `Idempotency-Key`; records are unique per
   `(workspaceId, principalId, key)` with a 24-hour TTL from completion. The request
   fingerprint is SHA-256 over the method, the **resolved** resource path (workspace,
   widget, and version IDs — not only the route template), canonical query and body, and
   precondition headers such as `If-Match`. Replays with the same key, fingerprint, and
   principal return the stored result; the same key with a different fingerprint returns
   `409 IDEMPOTENCY_CONFLICT`. Another principal using the same key string in the same
   workspace is an independent request. Before reserving a key inside the mutation
   transaction, the server deletes/replaces any record whose `expiresAt <= now()`, so an
   expired key is never blocked by an uncleaned row. The reservation is then completed
   with the committed result; a concurrent duplicate blocks on the unique constraint,
   rolls back its failed insert, and replays the committed result. A rolled-back attempt
   leaves no record and the retry re-evaluates safely.
10. **Post-commit effects are asynchronous.** Audit and outbox rows are written in the
    publish/rollback transaction. CDN purges, Redis invalidations, and future
    side effects are performed by an idempotent worker/sweeper and never change the
    outcome of the synchronous operation.
11. **No channels in v1.** There is exactly one live pointer per widget. Staged
    environments, preview links as channels, and scheduled publishing are out of scope.
12. **Live-pointer compare-and-set.** Publish and rollback accept an optional
    `expectedLiveVersion` (the current `publishedVersionNumber`, or null when never
    published/unpublished); the dashboard always sends it. Under the widget row lock a
    mismatch returns `412 LIVE_VERSION_MISMATCH` with no writes. This prevents a publish
    begun before an admin rollback from silently overwriting that rollback when it
    commits later, and vice versa. API clients that omit the field remain serialized by
    the row lock under last-commit-wins, and both outcomes are visible in the responses
    and audit trail.

## Alternatives considered

- **Mutable published widget record overwritten on each publish.** Rejected: no history,
  no atomic rollback, cached manifests can disagree with the database, and audit cannot
  reconstruct what was live.
- **Rollback implemented as republishing an old config as a new version.** Not chosen
  for rollback. It produces a linear "latest equals live" history and avoids a live
  version number that is lower than the highest allocated number, but it requires the
  old config to pass today's validation, assets, and registry checks again, creates a new
  version number for identical content, and is slower. Pointer rollback works even when
  validation dependencies are degraded, as long as the version is retained and
  renderable. Users who want the newer numbering can still restore the old version into
  the draft and publish it explicitly.
- **Separate `published_versions` table or boolean `is_live` flags on versions.**
  Rejected: multiple sources of truth and harder atomicity. A single nullable pointer
  with a composite foreign key is one fact with a database-enforced constraint.
- **Multiple drafts or branches.** Deferred; one draft covers the authoring need without
  branch/merge UI complexity.
- **CQRS/event-sourced version store.** Over-engineered for v1; PostgreSQL rows with an
  append-only trigger give the needed immutability and simpler operations.
- **Purging old versions automatically.** Rejected: destroys rollback targets and
  contradicts the low storage cost of bounded manifests. Hard purge happens only when
  the whole widget is intentionally deleted after grace.

## Consequences and trade-offs

- **Positive:** atomic, auditable publish and rollback; instant rollback that cannot be
  blocked by a transient validation or asset-processing failure; complete history; a
  clean invariant set that can be enforced in PostgreSQL; easy cache contract (pointer
  changes, version content never does).
- **Negative / accepted costs:** the live version number can be lower than
  `latestVersionNumber` after rollback, so all clients must read a dedicated `live`
  field and never infer live state from the maximum version number. Version history UI
  must clearly label "live v3 / latest v5 / draft". Storage grows with every publish;
  each version is bounded (manifest cap 320 KiB) and retained for the widget lifetime.
  Rollback depends on the old version still being renderable, which drives ADR-0003.
- **Draft after publish:** the publish transaction rewrites the draft to the canonical
  normalized config and increments its revision, so "draft equals live" immediately
  after publish; a no-op publish does the same without allocating a version. `GET draft`
  never writes or changes the revision (draft schema migration is applied in memory for
  reads and persisted only by a mutating path). The publish response returns the new
  revision; clients that still hold the old revision get `412` on their next write and
  reload.
- **Assets:** publishing locks referenced asset rows for share and pins them in
  `WidgetVersionAsset` using workspace-scoped composite foreign keys, so no retained
  version can lose its images and no validation bug can pin another workspace's asset;
  asset GC re-checks pins under an asset row lock before deleting.

## Security, operations, migration, and cost implications

- **Security:** rollback/unpublish are admin-only and audited with from/to versions,
  actor, request ID, and optional reason. Cross-workspace access is denied by workspace
  scoping and 404 semantics. Immutable versions are a defense against a compromised
  editor account silently rewriting what visitors already saw; any change requires a
  visible new version or pointer move, both audited.
- **Operations:** publish and rollback are short synchronous transactions; cache purge
  and other effects are retried via outbox with alerting. Runbooks cover "bad version
  live" (rollback to a known-good version) and "stuck outbox". Backups/PITR restore must
  be followed by pointer cache purges, since the edge may briefly hold a pointer that no
  longer matches restored data.
- **Migration:** greenfield—no backfill. The baseline migration creates the composite
  pointer foreign key, check constraints, unique `(widgetId, versionNumber)`, and the
  no-update trigger. Future schema changes are expand/contract; versions are never
  rewritten by migrations.
- **Cost:** one version row + manifest text per publish and one live-pointer lookup per
  widget on delivery; no new infrastructure. CDN egress remains the dominant cost and is
  unaffected by version count except for storage of old manifests.
- **Follow-ups:** if per-widget version storage ever becomes material, add a reviewed
  retention/archival policy—not silent pruning.
