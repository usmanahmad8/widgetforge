# ADR-0004: Opaque-origin sandboxed iframe runtime with a capability-minimal handshake

- Status: Accepted — **owner-approved with conditions C-01 through C-12 on 2026-12-31**;
  **runtime remains disabled** (`iframe_runtime_enabled` off) until every activation gate
  in this ADR and the acceptance review is met and a **separate human security approval**
  is granted. The 2026-12-31 owner architecture approval is not that security approval.
- Date: 2026-12-31
- Decision participants: WidgetForge architecture lead; principal architect, application
  security architect, database architect, and CDN/infrastructure architect acceptance
  review (AI-assisted); **approved by the WidgetForge Project Owner (human) on
  2026-12-31**. A separate human security approval is a hard activation gate and has not
  yet been granted.
- Related design: [`../widget-publishing-design.md`](../widget-publishing-design.md) §6.5,
  §7.3, §10.3, §10.4, §7.6; acceptance review and approval record:
  [`../reviews/widget-publishing-acceptance-review.md`](../reviews/widget-publishing-acceptance-review.md#human-architecture-approval-record)

## Context and problem

`AGENTS.md` mandates a hybrid runtime. Shadow DOM is the default for trusted built-in
widgets. A sandboxed iframe on a separate origin is used for custom HTML, complex apps,
untrusted third-party content, and widgets requiring stronger isolation. It also states:

- runtime mode is trusted registry metadata, never user-editable config;
- never grant unrestricted `allow-same-origin` together with script execution to
  untrusted iframe content;
- iframe widgets need minimal sandbox permissions, strict origin validation, a versioned
  `postMessage` schema, message size limits, and no wildcard target origin for sensitive
  messages.

A browser constraint complicates the messaging requirement: a frame with
`sandbox="allow-scripts"` but **without** `allow-same-origin` has an opaque origin. Its
messages arrive at the parent with `event.origin === "null"`, and a parent must use
`targetOrigin = "*"` to post to it because there is no stable origin string to match.
Naively applying "validate `event.origin` equals the frame origin" is impossible in this
mode, while adding `allow-same-origin` to make origin checks "work" would defeat the
sandbox for untrusted content. The design must resolve this tension explicitly.

## Decision

1. **Shadow DOM remains the default.** Iframe mode is selected only by the trusted
   registry entry for a type (see ADR-0003) when stronger isolation is required. It is
   never selected by config, request data, URL parameters, or AI output.
2. **Separate origin and strict framing attributes.** The iframe document shell is a
   static, reviewed page served from a dedicated origin. **In production the frame host,
   preview shell, and preview manifest host MUST be on registrable domain(s) separate
   from the dashboard and API** (for example `widgetforge-sandbox.example`); subdomains
   are acceptable only in local development. The loader creates the iframe with
   `sandbox="allow-scripts"`, `referrerpolicy="no-referrer"`, `loading="lazy"`, a
   descriptive `title`, and `allow` set to deny powerful features. It never includes
   `allow-same-origin`, `allow-top-navigation*`, `allow-popups`, `allow-modals`,
   `allow-forms`, or `allow-downloads` in the baseline. A registry type that genuinely
   needs an enumerated capability declares it in trusted metadata; each addition
   requires security review. Sandbox tokens are never derived from user input. The
   **preview frame variant** is the only variant with a narrowed `frame-ancestors`:
   it allows only the preview origin, not `*`.
3. **Frame CSP (production and preview variants).** The production frame shell sends:
   `default-src 'none'; script-src <frame-origin> <cdn-origin>; connect-src <cdn-origin>;
   img-src <asset-origin> data:; style-src <frame-origin> <cdn-origin>; font-src
   <asset-origin>; frame-ancestors *; base-uri 'none'; form-action 'none'`. The preview
   variant sends the same policy with `frame-ancestors <preview-origin>` and adds only
   the preview manifest origin to `connect-src`. `frame-ancestors *` on the production
   shell is required so customer sites can embed it; it does not limit the frame's own
   loads, which the other directives restrict. **CSP-compatible styling is a hard
   requirement:** renderers ship styles from the CDN or another allowed style origin (or
   use a constructed-stylesheet mechanism proven under this exact CSP in every
   supported browser); inline `<style>` elements/attributes are not relied on. Frame
   shell scripts are external files (no inline script), and runtime/type bundles load
   through SRI-protected script elements whose responses carry
   `Access-Control-Allow-Origin: *`. The frame has no cookies, no storage access to any
   application origin, no admin API credentials, and no ability to read or modify the
   host page DOM. `media-src` or other directives are added only for registry types with
   a reviewed capability that needs them. The exact CSP and styling path are verified in
   Playwright in Chromium, Firefox, and Safari before activation.
4. **Only public data enters the production frame; preview is a narrow, explicit
   exception.** In production the frame fetches its immutable public manifest from the
   CDN with `credentials: "omit"`, verifies `manifestHash`, checks that runtime mode is
   `sandboxed-iframe`, loads the pinned bundle through an SRI-protected `<script
   integrity="..." crossorigin="anonymous">` element (never dynamic `import()`, which
   has no integrity parameter), and renders. No secrets, session tokens, or private
   tenant data are ever sent to or stored in a production sandboxed frame. Custom HTML
   content is sanitized and rendered as data, not script; user JavaScript remains
   forbidden. **Preview exception:** after an authenticated Editor+ user explicitly
   requests a preview of a draft, the API may mint a single ephemeral, unauthenticated,
   unguessable, read-only **preview manifest capability URL** (≤ 10 minute TTL,
   `no-store`, cookie-less host, `Access-Control-Allow-Origin: *`, rate-limited) that
   yields exactly that one draft manifest. The preview sandboxed frame fetches that URL
   with `credentials: "omit"` (its opaque origin sends `Origin: null`, which is why the
   endpoint must be unauthenticated and CORS-open). The capability is not a session or
   preview bearer token, grants no admin access, is never placed in a public manifest,
   and expires automatically; only the draft the user chose to preview is exposed to
   the frame. Preview tokens are minted only for authenticated members and are
   possession-based capabilities after minting.
5. **Versioned handshake (protocol 1).**
   - Each mount generates a random 128-bit `instanceNonce`. It is a correlation and
     duplicate-init/replay tag, **not** an authentication secret: a page embedding the
     frame can always message its own `contentWindow`. The frame holds no secrets, so
     the nonce is not asked to prove the parent's identity.
   - The loader registers its `message` listener before inserting the iframe.
   - Frame → parent: `{ protocol: 1, type: "wf:ready" }` sent with targetOrigin `"*"`
     (the frame does not know the parent origin; the message is constant and
     non-sensitive). It is followed by `wf:resize`/`wf:error` only after init.
   - Parent → frame: `wf:init` sent to the specific `iframe.contentWindow` with
     targetOrigin `"*"` (required for an opaque-origin receiver):
     `{ protocol: 1, type: "wf:init", instanceNonce, manifestUrl, manifestHash,
     parentOrigin, locale, preview? }`. In production the payload is public data only.
     In preview mode `manifestUrl` is the single ephemeral, unauthenticated, read-only
     preview manifest capability URL from item 4 and `preview: true` selects the preview
     CSP frame variant; no bearer token, session cookie, or admin credential is
     included. The parent sends it on `wf:ready` and/or iframe `load`. The frame accepts
     **only** `wf:init` from its parent, stores the first nonce, treats duplicate init
     with the same nonce as idempotent, and rejects init with a different nonce.
     `parentOrigin` must be a strict absolute `https://host[:port]` origin (no path,
     query, fragment, userinfo, or wildcard); `http://localhost[:port]` is accepted only
     by a development-build frame shell and rejected by production builds.
   - Frame → parent: `wf:resize` and safe lifecycle messages are sent with
     `targetOrigin = parentOrigin` (never `"*"`). Each message is a **flat object with an
     allowlisted key set**, contains `instanceNonce`, protocol, type, and only
     primitive numeric/size or safe enum values (no nested objects/arrays), and is
     **capped at 1 KiB serialized**. Example:
     `{ protocol: 1, type: "wf:resize", instanceNonce, height: 420 }`.
6. **Validation on both ends.**
   - **Parent validating frame messages:** a message is accepted only when
     `event.source === iframe.contentWindow` **and** `event.origin === "null"` (the
     expected opaque origin), and `wf:ready` is accepted only before init. Because the
     opaque origin carries no identity, the source identity and the per-instance nonce
     bind the message to this iframe. The parent also checks `protocol === 1`, an
     allowlisted `type`, an exact flat key set, a 1 KiB serialized size cap, primitive
     JSON types, finite numeric ranges (`height` clamped to 0–20,000 px), and a
     per-instance message rate limit (for example a small token bucket). Messages that
     fail any check are dropped silently; the loader never stringifies unbounded data
     and never inserts message content as HTML or executes it.
   - **Frame validating parent messages:** accepts only `wf:init` with
     `event.source === window.parent`, protocol 1, and the preview flag consistent with
     the loaded shell variant. In production `manifestUrl` must be HTTPS on the
     configured CDN host with the expected
     `/m/{deliveryId}/v/{version}/{hash}/manifest.json` path shape. Only when
     `preview: true` is set and the preview CSP frame variant is loaded may
     `manifestUrl` be HTTPS on the configured preview manifest host with the
     `/v/{previewSecret}/manifest.json` shape; any other host or path is rejected. The
     frame uses `parentOrigin` only as the `targetOrigin` for non-sensitive
     resize/lifecycle messages.
   - `event.origin` is never used as the sole authentication factor for opaque frames;
     the design relies on source identity, the opaque-origin assertion, protocol/schema
     checks, and the fact that the frame holds no session secrets, cookies, or bearer
     tokens. The only capability a preview frame holds is the single read-only preview
     manifest URL in `manifestUrl`. If a future widget type needs authenticated or
     private data in an iframe beyond this narrow preview path, that is a new design and
     ADR—do not weaken this one.
7. **Sizing.** The loader gives the iframe `width: 100%`, `display: block`, `border: 0`,
   and an initial height from registry metadata (for example 150 px). Height changes come
   only from validated `wf:resize` messages; the loader clamps updates and ignores
   out-of-range or too-frequent messages. Renderers emit resize after measuring content
   with `ResizeObserver`. On teardown, the loader aborts pending work, removes the
   listener, and removes the iframe.
8. **Failure and fallback.** Frame load failure, manifest hash mismatch, bundle failure,
   or renderer error is reported as a terminal per-instance error: the loader sets
   `data-wf-state="error"`, preserves/projects host fallback according to the loader
   contract, and dispatches `widgetforge:error` with a safe code. No retry loops.
9. **Security review gate and activation conditions.** `iframe_runtime_enabled` stays
   off until all of the following are satisfied: a **separate human security approval**
   is recorded for the threat model and this ADR (the 2026-12-31 owner architecture
   approval is not that approval); production topology uses registrable domain(s) separate
   from the dashboard/API for preview, preview-manifest, and frame hosts; the exact
   production frame CSP is verified with the real styling and SRI bundle path in every
   supported browser; the Playwright attack suite in design §19.2 (including
   `event.origin === "null"` enforcement, 1 KiB/flat-key message caps, preview frame
   `frame-ancestors`, host/path validation, and nonce-confusion tests) passes; preview
   capability secrets are redacted in access logs/telemetry and quota-limited; and an
   explicit decision record is approved. Only registry types approved for iframe mode
   may be published while the flag is on. Until then, iframe-mode preview and publish
   are unavailable and the loader/runtime iframe path is not enabled for any workspace.

## Alternatives considered

- **`sandbox="allow-scripts allow-same-origin"`.** Would give the frame a real origin
  and make origin-string matching straightforward, but for untrusted content it is
  explicitly forbidden by `AGENTS.md`: script in the frame can remove its own sandbox,
  reach same-origin storage/cookies, and interact with anything else on that origin.
  Rejected.
- **Real-origin frame on an isolated registrable domain without `allow-same-origin`...**
  This is the chosen model; its only complication is opaque-origin messaging, handled by
  the source + nonce protocol. Serving the frame from a separate registrable domain
  further ensures any accidental cookie scope mistake does not share cookies.
- **`srcdoc` iframes.** Weaker control over the document origin/CSP and harder to keep
  static shell code separate from per-widget parameters; CSP can inherit from the host
  page in surprising ways. Rejected.
- **Web Worker or `OffscreenCanvas`.** No DOM; cannot render arbitrary widget UI or
  support accessibility semantics. Rejected.
- **Passing the config in the iframe URL fragment or query.** Leaks public config into
  logs/history and hits URL-length limits; the manifest fetch keeps one source of truth
  and lets the frame verify the hash itself. Rejected.
- **Handshake with a shared secret/token so the parent can authenticate frame messages.**
  The frame still has an opaque origin; a secret embedded in the static shell or sent to
  it would be readable by anyone loading the shell and would imply a security property
  the frame cannot keep. Source identity + nonce + public-only data is the honest model.
  Rejected for v1.

## Consequences and trade-offs

- **Positive:** untrusted/complex content gets a true browser-enforced sandbox with no
  access to host DOM, cookies, storage, or admin APIs; runtime mode is registry-pinned;
  the messaging contract is versioned, bounded, and testable; the frame can be embedded
  on arbitrary customer domains via `frame-ancestors *`.
- **Negative / accepted costs:** opaque-origin frames cannot use origin-string
  authentication, so parent-side validation relies on `event.source` +
  `event.origin === "null"` + nonce + schema; the nonce is a correlation tag, not parent
  authentication. Init/resize messages use `"*"` for parent→frame delivery, which is
  acceptable because production payloads are public by construction and the preview
  payload adds only a short-lived, one-manifest, read-only capability URL. Two-layer
  hosting (loader in host page plus a frame shell on another origin) adds a network
  request, a separate registrable domain, and a small protocol surface. The production
  `frame-ancestors *` is required but means anyone can frame the production shell; it
  exposes only public data. The preview frame variant restricts `frame-ancestors` to the
  preview origin; its capability URL is unguessable, expires within 10 minutes, is
  redacted from logs, and is only disclosed to the preview frame. Sandboxed frames lack
  some browser features (storage, cookies, forms by default); registry types must be
  designed for that and tested. The frame CSP requires a verified styling path
  (CDN-hosted CSS or proven constructed stylesheets) and an external-script frame shell;
  an inline-style renderer will break under the production CSP until adapted. Iframe-mode
  preview needs a second static host (or host path) for the ephemeral preview manifest
  and a preview CSP variant; non-iframe types stay on the simpler preview path.
  Deploying three additional origins (frame, preview, preview-manifest) adds DNS, TLS,
  and certificate operations.
- **Electron/WebView and older browsers:** sandbox and postMessage semantics vary; the
  browser support matrix and Playwright projects cover supported evergreen browsers;
  unsupported environments get the terminal error/fallback state.

## Security, operations, migration, and cost implications

- **Security:** this ADR is a security-critical boundary. Controls: no
  `allow-same-origin`; explicit capability allowlist per type; scope-minimal CSP in
  production and preview frame variants (including preview `frame-ancestors` restricted
  to the preview origin and a verified CSP-compatible styling path); no session secrets,
  cookies, or bearer tokens in any frame; `event.source` plus `event.origin === "null"`
  checks, protocol/schema/range validation, 1 KiB flat-message cap, and rate limiting;
  bundle origin allowlist + SRI-protected script loading + manifest hash + CORS `*` on
  SRI scripts; preview sessions are minted only for authenticated Editor+ members and
  the preview manifest capability is a separate unguessable, read-only URL with a
  10-minute TTL, per-user quotas, and log/telemetry redaction; the preview origin is
  never in a credentialed CORS allowlist and production uses separate registrable
  domains for preview, preview-manifest, and frame hosts. Independent human security
  review and all attack tests are required before flag enablement. Cross-origin framing
  by hostile sites only yields public rendering in production.
- **Operations:** three additional static hostnames/origins (frame, preview,
  preview-manifest) to deploy, monitor, and certificate-manage, plus preview-manifest
  access-log redaction configuration. CSP and frame shell versioned with the SDK release
  (artifacts-first deploy order in ADR-0003). Alert on elevated frame load failures,
  blocked CSP/style failures, `MANIFEST_HASH_MISMATCH`, and preview capability 404/429
  spikes. Runbooks include disabling the iframe feature flag to stop new iframe
  publishes/previews (existing production iframe widgets remain renderable because their
  pinned bundles and mode are served) and, in an incident, serving a new frame shell
  version (static, short-TTL cached shell) while preserving the protocol.
- **Migration:** no existing data. Registry types move to iframe mode only through a
  reviewed registry change; already-published versions keep their pinned mode until
  republished (ADR-0003). Old protocol versions, if introduced later, must be supported
  during a documented overlap window.
- **Cost:** one additional small static frame shell fetch on another origin and, for
  iframe widgets, a manifest fetch from the frame instead of the host page; negligible
  compared to CDN egress for renderer bundles and assets. No server-side isolation
  compute is needed.
