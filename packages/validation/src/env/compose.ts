import { z } from 'zod';

import {
  parseWithSchema,
  portSchema,
  requiredSecretSchema,
  requiredTextSchema,
  type EnvSource,
} from './helpers.js';

export const composeEnvSchema = z.object({
  POSTGRES_USER: requiredTextSchema('POSTGRES_USER'),
  POSTGRES_PASSWORD: requiredSecretSchema('POSTGRES_PASSWORD'),
  POSTGRES_DB: requiredTextSchema('POSTGRES_DB'),
  POSTGRES_PORT: portSchema('POSTGRES_PORT', 5432),
  REDIS_PORT: portSchema('REDIS_PORT', 6379),
});

export type ComposeEnv = z.output<typeof composeEnvSchema>;

export function parseComposeEnv(source: EnvSource = process.env): ComposeEnv {
  return parseWithSchema(composeEnvSchema, source);
}
