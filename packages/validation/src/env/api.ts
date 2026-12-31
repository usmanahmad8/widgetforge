import { z } from 'zod';

import {
  containsPlaceholder,
  DATABASE_PROTOCOLS,
  isLoopbackHost,
  logLevelSchema,
  nodeEnvSchema,
  parseUrl,
  parseWithSchema,
  portSchema,
  REDIS_PROTOCOLS,
  splitOrigins,
  urlStringSchema,
  type EnvSource,
} from './helpers.js';

const corsOriginsSchema = z
  .string({ error: 'CORS_ALLOWED_ORIGINS is required.' })
  .superRefine((value, ctx) => {
    const origins = splitOrigins(value);
    if (origins.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'CORS_ALLOWED_ORIGINS must contain at least one origin.',
      });
      return;
    }
    for (const origin of origins) {
      if (origin.includes('*')) {
        ctx.addIssue({
          code: 'custom',
          message: 'CORS_ALLOWED_ORIGINS must not contain wildcard origins.',
        });
        continue;
      }
      const parsed = parseUrl(origin);
      if (!parsed) {
        ctx.addIssue({
          code: 'custom',
          message: 'CORS_ALLOWED_ORIGINS must be a comma-separated list of valid absolute origins.',
        });
        continue;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        ctx.addIssue({
          code: 'custom',
          message: 'CORS_ALLOWED_ORIGINS entries must use http or https.',
        });
        continue;
      }
      if (parsed.origin !== origin) {
        ctx.addIssue({
          code: 'custom',
          message:
            'CORS_ALLOWED_ORIGINS entries must be bare origins (scheme://host[:port]) without paths, queries, fragments, or credentials.',
        });
      }
    }
  })
  .transform((value) =>
    splitOrigins(value).flatMap((origin) => {
      const parsed = parseUrl(origin);
      return parsed ? [parsed.origin] : [];
    }),
  );

const apiEnvObjectSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  LOG_LEVEL: logLevelSchema,
  API_PORT: portSchema('API_PORT', 3001),
  DATABASE_URL: urlStringSchema('DATABASE_URL', DATABASE_PROTOCOLS),
  REDIS_URL: urlStringSchema('REDIS_URL', REDIS_PROTOCOLS),
  CORS_ALLOWED_ORIGINS: corsOriginsSchema,
});

export const apiEnvSchema = apiEnvObjectSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  const databaseUrl = parseUrl(env.DATABASE_URL);
  if (
    databaseUrl &&
    (isLoopbackHost(databaseUrl.hostname) || containsPlaceholder(env.DATABASE_URL))
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['DATABASE_URL'],
      message: 'DATABASE_URL must not use localhost or placeholder credentials in production.',
    });
  }

  const redisUrl = parseUrl(env.REDIS_URL);
  if (redisUrl && (isLoopbackHost(redisUrl.hostname) || containsPlaceholder(env.REDIS_URL))) {
    ctx.addIssue({
      code: 'custom',
      path: ['REDIS_URL'],
      message: 'REDIS_URL must not use localhost or placeholder credentials in production.',
    });
  }

  const invalidCorsOrigin = env.CORS_ALLOWED_ORIGINS.some((origin) => {
    const parsed = parseUrl(origin);
    return parsed !== null && (parsed.protocol !== 'https:' || isLoopbackHost(parsed.hostname));
  });
  if (invalidCorsOrigin) {
    ctx.addIssue({
      code: 'custom',
      path: ['CORS_ALLOWED_ORIGINS'],
      message: 'CORS_ALLOWED_ORIGINS must use only explicit https origins in production.',
    });
  }
});

export type ApiEnv = z.output<typeof apiEnvSchema>;

export function parseApiEnv(source: EnvSource = process.env): ApiEnv {
  return parseWithSchema(apiEnvSchema, source);
}
