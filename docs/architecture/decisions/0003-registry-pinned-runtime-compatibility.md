# ADR-0003: Registry-pinned runtime metadata and perpetual schema compatibility

- Status: Accepted — **owner-approved with conditions C-01 through C-12 on 2026-12-31**
  (conditions remain implementation/verification gates; approval record in
  [`../reviews/widget-publishing-acceptance-review.md`](../reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record))
- Date: 2026-12-31
- Decision participants: WidgetForge architecture lead; principal architect, application
  security architect, database architect, and CDN/infrastructure architect acceptance
  review (AI-assisted); **approved by the WidgetForge Project Owner (human) on
  2026-12-31**
- Related design: [`../widget-publishing-design.md`](../widget-publishing-design.md) §6.5,
  §7.7, §9.4, §14

## Context and problem

Published widget versions are immutable and may be rolled back to or remain referenced by
a pointer for a long time. Meanwhile the trusted registry evolves: config schemas gain
versions with migrations, renderers get bug fixes, and a type's runtime mode might
eventually change. Two conflicting needs must be resolved:

1. **Trusted runtime decisions must not be user-controlled or drift silently.**
   `AGENTS.md` requires runtime mode to be trusted registry metadata, never a
   user-editable config field, and requires preview to use the same renderer and
   configuration path as production.
2. **Rendering code must be able to evolve without breaking already-published
   versions or making rollback target an unrenderable snapshot.**

If the runtime always used the latest registry metadata, a deploy could change how a live
widget renders without a new publish. If each published version embedded its own full
renderer bundle, storage, release engineering, and long-term bundle retention would grow
with every publish.

## Decision

1. **One compile-time trusted registry.** `packages/widget-core` is the single authority
   for each type's stable `typeId`, display metadata, ordered config `schemaVersion`s,
   strict schemas, pure migration functions, `runtimeMode` (`shadow-dom` default or
   `sandboxed-iframe`), type version, and renderer bundle identity. It is versioned in
   the repository and deployed through the reviewed build pipeline; it is not editable
   through the API, database, or user config in v1.
2. **Runtime metadata is resolved at publish and pinned in the manifest.** The publish
   transaction resolves the registry entry and snapshots into the immutable version and
   manifest: `typeId`, `typeVersion`, `schemaVersion`, `runtimeMode`, manifest version,
   and renderer `bundle` URL + SRI integrity value. The manifest is the runtime's
   instruction set; a later registry default change does not retroactively alter an
   already published version. Rollback restores both content and the pinned runtime
   metadata of the target version.
3. **Runtime mode is output-only.** No API request field, draft/config key, URL
   parameter, `data-` attribute, or AI output can set or override runtime mode. The
   registry chooses it; a registry change to iframe mode requires security review
   (ADR-0004).
4. **Drafts migrate forward; published versions never change.** Drafts are mutable and
   are migrated lazily and deterministically to the current schema through registered
   `vN → vN+1` functions. `GET draft` is a pure read: it returns the migrated view and a
   `migrationPending` indicator without writing or changing the draft revision. Migration
   is persisted only inside a mutating path under the draft row lock: `PUT draft` stores
   the submitted current-schema config at the current schema; `publish` persists the
   canonical migrated draft with its single revision increment and records the schema
   transition in audit metadata; `restore-draft` stores the restored config migrated
   forward. A draft-based preview migrates in memory only. A published version keeps its
   original `schemaVersion` and canonical manifest forever. When rendering an older
   published schema, the runtime applies the same pure migration chain in memory before
   validation and rendering. Migrations must preserve meaning and have fixtures;
   semantic changes require a new schema version, not an in-place rewrite.
5. **Compatibility is a release gate, not a best effort.** Once a schema version has
   been released to production, the codebase must retain:
   - its migration chain functions, with a fixture test for every released schema version;
   - runtime support for its migration chain (CI snapshot test renders representative
     fixtures from every released schema version);
   - the immutable type bundle URL referenced by any manifest (hashed artifacts are never
     overwritten and remain retrievable from storage/CDN).
   A change that would remove a migration or a deployed bundle still referenced by a
   retained version fails CI unless an explicit retirement plan has been executed.
6. **Preview shares the pipeline.** Preview uses the same registry resolution, validator,
   normalizer, manifest builder, loader/runtime bundle, and pinned bundle URL + SRI as
   publish. Preview's manifest is ephemeral and short-lived, but structurally identical:
   all required manifest fields are present, with `version: 0`, `ephemeral: true`, and
   the session creation time as `publishedAt`; it is accepted only by the preview shell
   and preview frame variants (which enforce the preview host/path and CSP rules).
   Preview never uses a dashboard-only renderer.
7. **Manifest versioning is additive within a major.** New optional manifest fields may
   appear in `manifestVersion: 1`; consumers ignore unknown fields. Removing or changing
   field semantics, hashing rules, or required fields requires a new `manifestVersion`
   and a loader that supports the old and new majors. The loader/runtime MUST retain
   support for **every released manifest major referenced by any retained widget
   version** (current and previous is not sufficient), with a loader × manifest-major
   compatibility matrix in CI; a major may be retired only through the explicit
   retirement process after no retained version or rollback target needs it. The loader
   refuses unknown or retired major versions instead of guessing. Protocol versioning
   for iframe messaging follows the same rule.
8. **Deployment order is artifacts-first.** CI builds registry metadata, type bundles,
   and loader; uploads static artifacts and verifies hashes/availability; then deploys
   the API/worker that emit references to them. The API checks at startup that bundle
   URLs from its build's registry metadata are present in the static artifact index and
   reports unhealthy if not.
9. **Type retirement is explicit.** A type may be disabled for new publishes at any
   time (existing live versions keep rendering). Removing a type's runtime support or
   bundles requires confirming no live pointer and no retained version of any active
   widget still needs it, or migrating those widgets first through an explicit,
   announced process.

## Alternatives considered

- **Always render with the latest registry metadata and renderer.** Simpler deploy
  story, but live widgets change behavior without a publish, rollback cannot restore the
  old rendering, and a registry regression breaks all versions at once. Rejected.
- **Snapshot the entire renderer bundle per published version.** Maximum isolation, but
  duplicates code per publish, bloats storage/CDN, and still requires retaining old
  bundles indefinitely; the marginal safety over a pinned bundle URL + compatibility
  gate is small for trusted first-party code. Rejected for v1. The manifest already pins
  a bundle URL per type version, so a future per-type/channel bundle pin is possible.
- **Migrate published version rows in place on deploy.** Would break immutability,
  invalidate manifest hashes and CDN caches, and make rollback show something other than
  what was published. Rejected.
- **Store the trusted registry in PostgreSQL so operators can edit types at runtime.**
  Rejected for v1: increases attack surface and deploy/audit complexity; registry changes
  belong in reviewed code and builds.
- **User-selectable runtime mode (for example a "use iframe for security" checkbox).**
  Explicitly rejected by `AGENTS.md`; mode is security architecture, not presentation.
- **Drop old schema support once widgets are republished.** Tempting for code size, but
  rollback targets and in-flight caches make "no live widget uses it" insufficient;
  migrations are small pure functions and should be retained.

## Consequences and trade-offs

- **Positive:** live rendering only changes when a version is published or the pointer is
  moved; rollback restores exactly the content and runtime metadata that were live;
  preview and production cannot diverge on runtime mode; registry changes are reviewed
  in code; compatibility requirements are explicit and testable in CI.
- **Negative / accepted costs:** the runtime carries a growing chain of migration
  functions; old bundles and schemas must remain deployable indefinitely. The registry
  release process is coupled to static artifact deployment (artifacts before API).
  `typeVersion` in the manifest may be older than the current registry; operators must
  fix bugs for old versions through backward-compatible runtime/bundle updates or by
  publishing new versions, not by removing old support.
- **Bundle fix policy:** a critical fix to a renderer applies to the runtime code that
  renders that type version (the pinned bundle URL is immutable, so fixes ship by
  publishing a new type version/bundle that new publishes reference; a security-critical
  fix for old pinned bundles may require an explicit registry security release that
  updates the bundle mapping and republishes affected widgets, or an emergency
  script-level mitigation in the loader). `contentDigest` covers the pinned bundle URL
  and integrity value, so a publish after a bundle remap is never treated as a no-op.
  This policy is a risk item (R1) to finalize with security review.
- **Draft migrations:** a buggy migration can block a draft. Failure keeps the stored
  draft intact, `GET draft` reports a visible `migrationError` without writing, and
  publish/draft-based preview are blocked. The user can overwrite the draft with a
  current-schema config via PUT or restore a published version into the draft;
  published versions are unaffected.

## Security, operations, migration, and cost implications

- **Security:** runtime mode and bundle URLs are never client-controlled, preventing
  downgrade attacks (for example forcing untrusted content into Shadow DOM or pointing
  at an attacker script). Bundle origin allowlisting plus SRI protects integrity; SRI
  script loading requires `Access-Control-Allow-Origin: *` on the CDN's `/sdk/...`
  responses and fails closed without it. The registry is part of the trusted computing
  base and changes to runtime mode, sandbox capabilities, or iframe messaging require
  threat-model review.
- **Operations:** build pipeline is the single path to production code; CI enforces
  migration fixtures, render snapshots for released schemas, and compatibility tests
  for every released manifest major. Static artifacts are validated before API rollout.
  Alerts cover startup artifact mismatch and client bundle-load failures.
- **Migration:** no data migration required at launch. Future releases add migration
  functions and fixtures; the CI gate prevents accidental removal. Storage keeps old
  bundles under content-addressed names.
- **Cost:** old bundles are small static files in object storage/CDN; migration chains
  are negligible runtime code. Avoided cost is per-publish bundle duplication. The
  artifacts-first deploy adds a short release step, not infrastructure.
