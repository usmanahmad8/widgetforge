import { describe, expect, it } from 'vitest';

import { createSecurityHeaders, type SecurityHeader } from '@/lib/security-headers';

function header(headers: readonly SecurityHeader[], key: string): string | undefined {
  return headers.find((candidate) => candidate.key === key)?.value;
}

describe('createSecurityHeaders', () => {
  it('builds a production CSP that only allows the configured API origin', () => {
    const headers = createSecurityHeaders({
      apiBaseUrl: 'https://api.widgetforge.test/v1?ignored=yes',
      isProduction: true,
    });
    const csp = header(headers, 'Content-Security-Policy') ?? '';

    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("connect-src 'self' https://api.widgetforge.test");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain('ws:');
    expect(csp).not.toContain('/v1');
    expect(csp).not.toContain('*');
  });

  it('adds baseline headers and production-only HSTS', () => {
    const headers = createSecurityHeaders({
      apiBaseUrl: 'https://api.widgetforge.test',
      isProduction: true,
    });

    expect(header(headers, 'Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(header(headers, 'Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(header(headers, 'Permissions-Policy')).toBe(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    expect(header(headers, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(header(headers, 'X-Content-Type-Options')).toBe('nosniff');
    expect(header(headers, 'X-Frame-Options')).toBe('DENY');
    expect(header(headers, 'Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('allows development-only Next.js tooling without enabling HSTS', () => {
    const headers = createSecurityHeaders({
      apiBaseUrl: 'http://localhost:3001',
      isProduction: false,
    });
    const csp = header(headers, 'Content-Security-Policy') ?? '';

    expect(csp).toContain('unsafe-eval');
    expect(csp).toContain("connect-src 'self' http://localhost:3001 ws: wss:");
    expect(header(headers, 'Strict-Transport-Security')).toBeUndefined();
  });

  it('rejects a malformed API URL', () => {
    expect(() => createSecurityHeaders({ apiBaseUrl: 'not-a-url', isProduction: true })).toThrow();
  });
});
