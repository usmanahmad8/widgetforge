# WidgetForge — AI Engineering Constitution

This file is the shared source of truth for every AI agent working in this repository.
Read it before planning, editing, reviewing, or running commands. More specific nested
`AGENTS.md` files may add rules but must not contradict this document.

## 1. Product mission

WidgetForge is an independent, open-source, cloud-hosted website widget builder inspired
by the broad product category of embeddable website widgets. Build original software.
Do not copy Elfsight's source code, branding, proprietary templates, text, or assets.

The core platform is intended to remain free to use, with no forced branding or artificial
widget/view limits. Infrastructure abuse protection and transparent operational safeguards
are allowed. Never pretend cloud compute, storage, bandwidth, email, or AI inference have
zero operating cost.

License: AGPL-3.0-only for the project unless a file explicitly documents a compatible
third-party license. Preserve third-party notices, asset licenses, and trademark boundaries.

## 2. Product and architecture decisions (do not silently change)

- Monorepo: pnpm workspaces + Turborepo.
- Web: Next.js App Router, React, TypeScript, Tailwind CSS, shadcn/ui.
- API: NestJS, REST-first, versioned routes, DTO validation.
- Data: PostgreSQL + Prisma.
- Cache/queues: Redis + BullMQ.
- Embed SDK: lightweight Vanilla TypeScript.
- Widget rendering: shared modular renderer package and central trusted registry.
- AI: local model runtime through Ollama; model provider is configurable.
- Storage: S3-compatible object storage; MinIO for local development.
- Containers: Docker; production deployment is a separate, hardened configuration.
- Tests: Vitest, Playwright, Supertest; k6, OWASP ZAP and axe-core where appropriate.
- Observability: structured logs, metrics, traces/error reporting; Prometheus/Grafana-compatible.
- Runtime is hybrid:
  - Shadow DOM is the default for trusted, built-in widgets.
  - A sandboxed iframe on a separate origin is used for custom HTML, complex apps,
    untrusted third-party content, and widgets requiring stronger isolation.
  - Runtime mode is trusted registry metadata, never a user-editable public config field.
  - Never grant unrestricted `allow-same-origin` together with script execution to
    untrusted iframe content. Define the minimum sandbox permissions per use case.
- No arbitrary JavaScript execution from widget config, templates, user input, or AI output.

## 3. Repository structure

Expected top-level areas (adapt only through an architecture decision record):

- `apps/web`: dashboard, marketing, auth UI.
- `apps/api`: NestJS API and domain modules.
- `apps/embed`: browser embed bootstrap/runtime.
- `apps/worker`: background jobs.
- `apps/ai-service`: local model adapter and structured generation.
- `packages/widget-core`: widget contracts, registry interfaces, lifecycle.
- `packages/widget-renderers`: built-in renderers.
- `packages/editor-core`, `packages/editor-controls`: editor state and controls.
- `packages/database`: Prisma schema/client/migrations.
- `packages/shared-types`, `packages/validation`, `packages/security`.
- `packages/api-client`, `packages/design-system`, `packages/utilities`.
- `infrastructure`: Docker, proxy, monitoring, scripts.
- `docs/architecture`, `docs/security`, `docs/deployment`, `docs/widgets`.
- `.opencode/agents`: specialized OpenCode agents.
- `.opencode/commands`: repeatable workflows.
- `.opencode/skills`: reusable domain playbooks.

Do not create all folders or services prematurely. Keep the architecture modular, not
distributed for its own sake. Prefer a modular monolith for the API until measured needs
justify service separation.

## 4. Mandatory engineering workflow

For every non-trivial task:

1. Inspect the repository, current branch, working tree, relevant source, tests, package
   scripts, and existing architecture docs. Do not assume the repo is empty.
2. Restate the goal, scope, assumptions, constraints, and acceptance criteria.
3. Identify affected packages, data flows, APIs, security boundaries, and migration impact.
4. Produce a short implementation plan. For cross-cutting or risky changes, write/update
   an RFC or ADR before implementation.
5. Delegate independent research/review tasks to specialist agents when useful. Avoid
   multiple agents editing the same files concurrently.
6. Implement the smallest complete vertical slice. Follow existing conventions.
7. Add or update tests, docs, migrations, observability, and error handling.
8. Run relevant formatting, lint, typecheck, unit, integration, and build checks.
9. Review the diff for regressions, security, accidental scope creep, and secrets.
10. Report files changed, decisions, commands actually run, test results, and remaining risks.

Do not claim a command, test, migration, deployment, or manual verification succeeded unless
it was actually run and its result observed. If a check cannot be run, say why.

## 5. System design standards

Every significant system design must cover:

- Context, goals, non-goals, users, and requirements.
- Functional requirements and measurable non-functional requirements.
- Architecture diagram (Mermaid where useful), component responsibilities, and trust boundaries.
- Key user journeys and request/event/data flows.
- Domain model, ownership, relationships, constraints, indexes, and retention.
- API contracts, validation, errors, idempotency, pagination, and versioning.
- Authentication, authorization, tenant isolation, secrets, and threat model.
- Availability, failure modes, retries, timeouts, backpressure, and disaster recovery.
- Performance budgets, caching, CDN behavior, and scaling assumptions.
- Observability: logs, metrics, traces, alerts, and audit events.
- Deployment, migrations, rollback, feature flags, and operational runbooks.
- Cost drivers and abuse controls without artificial product restrictions.
- Alternatives considered, trade-offs, open questions, and ADRs.

Quantify targets when the user or evidence supplies enough information. Otherwise mark them
as proposed targets or unknowns; never invent measured capacity or SLOs.

## 6. Coding standards

- TypeScript strict mode; avoid `any`. Prefer `unknown` plus runtime validation.
- Validate all external inputs at trust boundaries (HTTP, queue, webhooks, uploads, AI output).
- Keep domain logic out of controllers and UI components.
- Use explicit DTOs, schemas, return types, and meaningful error types.
- Keep modules cohesive; avoid circular dependencies and hidden global state.
- Use dependency injection where the framework expects it, not as ceremony everywhere.
- Use UTC for persisted timestamps; define timezone behavior at presentation boundaries.
- Use database transactions for multi-step invariants.
- Add indexes based on query patterns, not speculation.
- Avoid premature abstractions and generic frameworks for one use case.
- Never add fake dashboard metrics, placeholder success states, or nonfunctional controls.
- UI must be responsive, keyboard accessible, have labels, loading/empty/error states, and
  respect reduced motion.
- Keep dependencies maintained and justify new runtime dependencies.

## 7. Multi-tenant data and identity

- Every tenant-owned record must have explicit workspace ownership or a documented
  ownership path.
- Enforce authorization server-side on every read/write; never trust a workspace ID,
  project ID, widget ID, role, or owner supplied by the browser.
- Scope database queries to the authenticated principal's authorized workspace.
- Add tests proving cross-workspace access is denied.
- Use least-privilege roles and explicit membership checks.
- Keep audit trails for security-sensitive administrative actions.
- Do not leak whether another tenant's private resource exists.

## 8. Widget platform rules

Every widget must define:

- Stable type ID, display metadata, version, defaults, and validated config schema.
- Renderer registration and trusted runtime mode.
- Editor schema/controls and useful validation messages.
- Responsive behavior, theme tokens, accessibility behavior, and lifecycle cleanup.
- Preview behavior using the same renderer and configuration path as production.
- Publish/version/rollback compatibility behavior.
- Embed installation and failure/fallback behavior.
- Unit, browser, accessibility, and security tests appropriate to its capabilities.

Published widget versions are immutable. Editing creates a new draft/version. Config
migrations must be explicit and tested. Multiple widgets on one page must work without
global CSS leakage or duplicate initialization.

Shadow DOM widgets must isolate styles and clean up listeners/observers on unmount.
Iframe widgets must use a separate origin, minimal sandbox permissions, strict origin
validation, a versioned `postMessage` schema, message size limits, and no wildcard target
origin for sensitive messages.

## 9. AI safety and reliability

AI generates structured configuration and content only; it does not generate executable
JavaScript or server code for runtime execution.

Pipeline:
1. Validate request and user authorization.
2. Determine allowed widget type and supported fields.
3. Call the configured local model with bounded input/output and timeout.
4. Parse structured output; reject malformed or unsupported fields.
5. Validate against the widget's versioned schema.
6. Normalize and enforce content/size limits.
7. Show a preview and require user approval before saving/publishing.
8. Record model/version, schema version, status, and safe audit metadata.

Treat user prompts, imported text, web content, and model output as untrusted data. Prompt
injection must not override system rules or authorize tools. Never send secrets, access
tokens, private tenant data, or hidden system instructions to a model. Do not silently
fallback to a remote model when local inference fails.

## 10. Security baseline

- Use secure, HTTP-only, appropriately SameSite cookies; protect state-changing requests
  against CSRF where applicable.
- Hash passwords with a maintained password hashing algorithm/library.
- Hash API keys at rest; show secrets only once where feasible.
- Encrypt integration credentials with a managed key; keep encryption keys separate from
  application/auth secrets.
- Sanitize user-authored HTML with a maintained allowlist sanitizer. Prefer structured
  content over HTML.
- Apply CSP, security headers, output encoding, rate limits, request size limits, and
  origin checks.
- Prevent SSRF: block private/link-local/loopback/metadata IPs, validate DNS resolution,
  re-check redirects, and restrict protocols/ports for server-side fetches.
- Validate file size, MIME by content, extension, ownership, and storage path; scan where
  appropriate. Never trust a client-provided content type.
- Protect webhooks with signatures, replay windows, and idempotency.
- Do not log passwords, tokens, cookies, API keys, personal form contents, or full secrets.
- Keep dependencies patched; run secret, dependency, and static security scans.
- Security-sensitive changes require a threat-model review.

## 11. Database and API rules

- Prisma migrations are committed and reviewed; never edit a migration already applied in
  a shared environment. Create a corrective migration.
- Add foreign keys, unique constraints, check constraints where supported, and indexes
  that reflect access patterns.
- Use transactions for consistency boundaries; make background jobs idempotent.
- APIs are versioned (`/v1` initially), validated, documented, and consistently error-shaped.
- Paginate list endpoints; enforce maximum page sizes.
- Apply request timeouts and limits; do not expose internal stack traces.
- Avoid breaking public embed/config contracts without explicit versioning and migration.

## 12. Testing and definition of done

A task is done only when:
- Acceptance criteria are met with real behavior, not mock-only UI.
- Inputs and permissions are validated.
- Relevant tests are added/updated and pass, or limitations are explicitly reported.
- Typecheck, lint, and build pass for affected packages where feasible.
- Responsive/accessibility behavior is checked for UI changes.
- Security and tenant-isolation implications are reviewed.
- Docs, migrations, and operational notes are updated where needed.
- No secrets, generated junk, unrelated formatting, or unexplained dependencies are included.

## 13. Git and change safety

- Never run destructive commands (`rm -rf`, database reset, force push, hard reset, mass
  rewrite) without explaining the impact and receiving explicit user approval.
- Never push, publish, deploy, rotate production secrets, or run production migrations
  without explicit user approval.
- Do not overwrite uncommitted user changes. Inspect `git status` and diffs first.
- Keep commits focused and descriptive. Do not create commits unless asked.
- Never read or print `.env`, private keys, credentials, or secret stores unless explicitly
  necessary and approved. Use `.env.example` with placeholders.
- Do not install, upgrade, or remove major dependencies without explaining why.

## 14. Communication contract

Be direct and technically precise. Separate facts, assumptions, proposals, and unknowns.
Ask only for decisions that materially block safe progress. Prefer sensible defaults already
approved in this document. When presenting architecture, explain trade-offs and operational
consequences. Finish implementation reports with:
- Summary
- Files changed
- Decisions/assumptions
- Checks run and actual results
- Risks or follow-up work
