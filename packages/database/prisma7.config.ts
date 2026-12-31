import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'prisma/config';

// Load the gitignored repository-root .env when present; never print its contents.
// Environment variables already set by the caller take precedence (dotenv default).
const rootEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../.env');
loadEnv({ path: rootEnvPath, quiet: true });

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
