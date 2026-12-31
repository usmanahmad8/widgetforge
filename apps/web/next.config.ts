import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import type { NextConfig } from 'next';

import { getPublicEnv } from './src/lib/env';
import { createSecurityHeaders } from './src/lib/security-headers';

// Local development stores shared values in the gitignored repository-root `.env`.
// Next.js also loads apps/web/.env* itself; existing environment variables win.
const rootEnvPath = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
  // Do not let `next dev` create/modify AGENTS.md files in this repository.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  async headers() {
    // Foundation builds and CI builds use local placeholder public URLs; production
    // domain decisions remain open (O-3). Strict production URL rules stay the default
    // in `getPublicEnv`/`parseWebPublicEnv` for real deployments and future server code.
    const publicEnv = getPublicEnv(process.env, { production: false });
    return [
      {
        source: '/(.*)',
        headers: createSecurityHeaders({
          apiBaseUrl: publicEnv.NEXT_PUBLIC_API_BASE_URL,
          isProduction: process.env.NODE_ENV === 'production',
        }),
      },
    ];
  },
};

export default nextConfig;
