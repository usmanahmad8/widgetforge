# `@widgetforge/web`

Next.js App Router shell for WidgetForge. Foundation F6 only: no dashboard, editor,
publishing, auth, or widget runtime exists yet.

## Current state (F6)

- **Next.js 16.5.3** (App Router, Turbopack, typed routes, React strict mode) with
  **React 19.3.1** and **TypeScript 6.0.3** (strict, `moduleResolution: "Bundler"`).
- **Tailwind CSS 4.3.5** via `@tailwindcss/postcss` 4.3.5 and PostCSS 8.5.35.
- **shadcn/ui** initialized with `components.json` (radix-nova style, RSC, CSS
  variables, neutral base, `lucide` configured as the icon library). Only the minimal
  **Button** primitive is installed and used; pinned supporting packages are
  `radix-ui` 1.10.1, `class-variance-authority` 0.7.1, `cn` 0.5.2, `tw-animate-css`
  1.5.0, and `shadcn` 4.24.1 (for `shadcn/tailwind.css`).
- Minimal real shell page at `/` (`src/app/page.tsx`): product name, honest statement
  that dashboard/editor/publishing features are not built, and a **Check API health**
  button linking to `${NEXT_PUBLIC_API_BASE_URL}/healthz`. No mock metrics, fake
  dashboard, or invented success states.
- System font stack (no external font downloads at build time).

## Structure

| Path                              | Purpose                                                                     |
| --------------------------------- | --------------------------------------------------------------------------- |
| `src/app/layout.tsx`              | Root layout, metadata, imports `globals.css`                                |
| `src/app/page.tsx`                | Server component shell page; reads validated public env                     |
| `src/app/globals.css`             | Tailwind v4 + shadcn theme tokens                                           |
| `src/components/health-link.tsx`  | Client component; receives the API health URL as a prop                     |
| `src/components/ui/button.tsx`    | shadcn/ui Button primitive                                                  |
| `src/lib/env.ts`                  | `getServerEnv()` / `getPublicEnv()` wrappers over `@widgetforge/validation` |
| `src/lib/security-headers.ts`     | Baseline security-header/CSP helper used by `next.config.ts`                |
| `src/lib/utils.ts`                | shadcn `cn` helper re-export                                                |
| `scripts/check-client-bundle.mjs` | Post-build scan of `.next/static` for server-only env references            |
| `test/unit/`                      | Vitest env, security-header, and client-boundary tests                      |

## Environment

No `.env` is read by application code directly. `next.config.ts` loads the gitignored
**repository-root `.env`** when present via Node's `process.loadEnvFile` (existing
environment variables take precedence, so Next's `NODE_ENV=production` is not
overwritten). Next.js also loads `apps/web/.env*` itself. Prefer exported environment
variables in CI/production.

| Variable                   | Required             | Notes                                                                                                                                      |
| -------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_API_BASE_URL` | yes                  | Public, non-secret API root; inlined by Next at build time; used for the health link and CSP `connect-src` origin                          |
| `API_BASE_URL`             | only for server code | Server-only API root (validated by `getServerEnv()`); not exported to client code and not used by the shell page yet                       |
| `NODE_ENV`                 | via Next             | `development`, `test`, or `production`                                                                                                     |
| `WEB_PORT`                 | no                   | Validated in `getServerEnv()` (default 3000); `next dev`/`next start` use `PORT` or `-p` (default 3000; set `PORT=3000` or pass `-p 3000`) |

`parseWebPublicEnv` returns only the explicit `NEXT_PUBLIC_*` allowlist and strips
server values. `getPublicEnv()` is strict by default (production rejects
`http://`, loopback, and placeholder URLs). Because the foundation must build and
render with local placeholder values, `next.config.ts` and the shell page explicitly
call `getPublicEnv(process.env, { production: false })`; real deployments must provide
HTTPS public URLs and can tighten that call when production domain names are decided
(O-3). `getServerEnv()` keeps strict production URL checks for future server-side use.

### Build / dev env examples

```bash
# Local build with placeholder public env (foundation acceptance)
NEXT_PUBLIC_API_BASE_URL=http://localhost:3001 \
API_BASE_URL=http://localhost:3001 \
pnpm --filter @widgetforge/web build
```

With a root `.env` created from `.env.example`, `pnpm --filter @widgetforge/web build`
reads the placeholders automatically. Root `pnpm build` passes `NEXT_PUBLIC_API_BASE_URL`
and `API_BASE_URL` through Turborepo's declared `build` env. No database or Redis
connection is made at build time.

## Security headers (`next.config.ts`)

`createSecurityHeaders()` returns a baseline for all routes (`/(.*)`):

- `Content-Security-Policy` — `default-src 'self'`; `script-src 'self'
'unsafe-inline'` (Next App Router bootstrap; tighten with nonces/hashes once real
  routes exist); `style-src 'self' 'unsafe-inline'`; `img-src 'self' data: blob:`;
  `font-src 'self'`; `connect-src 'self' <public API origin>`; `object-src 'none'`;
  `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`. Development only
  adds `'unsafe-eval'` and `ws: wss:` for Next dev/HMR. No third-party origins or
  wildcards are allowed.
- `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`,
  `Referrer-Policy: strict-origin-when-cross-origin`,
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` in production only
  (no `preload`); omitted in development.
- `poweredByHeader: false`; `typedRoutes: true`; `reactStrictMode: true`.
- Next's automatic `AGENTS.md` generation is disabled (`agentRules: false`,
  `experimental.agentUpgrade: false`) so `next dev` never modifies repository files.

## Client/server boundary

- `src/lib/env.ts` is imported only by the server component page, `next.config.ts`,
  and unit tests. It is never imported by a `'use client'` module.
- `HealthLink` is the only client component; it receives the already-validated health
  URL as a prop instead of reading env itself.
- `test/unit/client-boundary.test.ts` is a static check that fails if a `'use client'`
  module imports `env.ts`, `server-only`, or a relative `lib/env` path.
- `pnpm build` runs `scripts/check-client-bundle.mjs` after `next build`; it scans
  `.next/static` for server-only env references (`API_BASE_URL` not prefixed by
  `NEXT_PUBLIC_`, `DATABASE_URL`, `REDIS_URL`, `CORS_ALLOWED_ORIGINS`,
  `POSTGRES_PASSWORD`) and for the `server-only` guard message. The build fails on any
  match.

## Scripts

Run inside WSL Ubuntu from the repository root with `pnpm --filter @widgetforge/web ...`
or from this directory.

| Script      | Command / purpose                                                                            |
| ----------- | -------------------------------------------------------------------------------------------- |
| `dev`       | `next dev` — local development server (default port 3000; respects `PORT`/`-p`)              |
| `build`     | `next build` + client-bundle env check; requires `NEXT_PUBLIC_API_BASE_URL` (or root `.env`) |
| `start`     | `next start` — serve the production build after `build`                                      |
| `lint`      | ESLint for source, tests, scripts, and configs                                               |
| `typecheck` | `next typegen` then `tsc --noEmit` (includes generated route types)                          |
| `test`      | Vitest unit tests only (no browser, database, or build needed)                               |

## Local smoke

```bash
export NEXT_PUBLIC_API_BASE_URL=http://localhost:3001
export API_BASE_URL=http://localhost:3001
pnpm --filter @widgetforge/web build
pnpm --filter @widgetforge/web start
# In another shell:
curl -i http://127.0.0.1:3000/
```

The page links to `http://localhost:3001/healthz`; start `apps/api` to make that link
return JSON.

## Adding more shadcn/ui components

Use the pinned CLI so generated code stays consistent with `components.json`:

```bash
pnpm dlx shadcn@4.24.1 add <component>
```

Add only primitives that are actually used. Do not add dashboard charts, mock widgets,
or placeholder success states during the foundation.
