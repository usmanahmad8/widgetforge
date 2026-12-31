import {
  parseWebPublicEnv,
  parseWebServerEnv,
  type EnvSource,
  type ParseWebPublicEnvOptions,
  type WebPublicEnv,
  type WebServerEnv,
} from '@widgetforge/validation';

export type { EnvSource, ParseWebPublicEnvOptions, WebPublicEnv, WebServerEnv };

/**
 * Server-only settings (`API_BASE_URL`, `NODE_ENV`, `WEB_PORT`).
 * Import this module only from server components, route handlers, server actions,
 * build configuration, or tests — never from a `'use client'` module.
 */
export function getServerEnv(source: EnvSource = process.env): WebServerEnv {
  return parseWebServerEnv(source);
}

/**
 * Browser-safe `NEXT_PUBLIC_*` settings. Only the explicit allowlist is returned, so
 * server values passed in the source are stripped from the result.
 *
 * Foundation builds/CI run with local placeholder public URLs, so callers may pass
 * `{ production: false }` for build-time and shell rendering. The default remains strict
 * for production use and rejects loopback/placeholder/non-HTTPS URLs.
 */
export function getPublicEnv(
  source: EnvSource = process.env,
  options: ParseWebPublicEnvOptions = {},
): WebPublicEnv {
  return parseWebPublicEnv(source, options);
}
