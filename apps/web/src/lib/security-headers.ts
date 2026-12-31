export interface SecurityHeaderOptions {
  /** Public API base URL; only its origin is added to `connect-src`. */
  readonly apiBaseUrl: string;
  /** Adds production-only headers (HSTS) and omits development-only allowances. */
  readonly isProduction: boolean;
}

export interface SecurityHeader {
  readonly key: string;
  readonly value: string;
}

/**
 * Baseline security headers for the web shell.
 *
 * The CSP is intentionally a baseline: Next.js App Router inline bootstrap scripts and
 * styles require `'unsafe-inline'` until a nonce/hash strategy is introduced with real
 * app routes. No third-party origins are allowed; only the configured public API origin
 * is added to `connect-src`.
 */
export function createSecurityHeaders(options: SecurityHeaderOptions): SecurityHeader[] {
  const apiOrigin = new URL(options.apiBaseUrl).origin;
  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    ...(options.isProduction ? [] : ["'unsafe-eval'"]),
  ];
  const connectSrc = ["'self'", apiOrigin, ...(options.isProduction ? [] : ['ws:', 'wss:'])];

  const contentSecurityPolicy = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connectSrc.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  const headers: SecurityHeader[] = [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
  ];

  if (options.isProduction) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    });
  }

  return headers;
}
