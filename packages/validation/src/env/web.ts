import { z } from 'zod';

import { EnvValidationError } from '../errors.js';
import {
  containsPlaceholder,
  HTTP_PROTOCOLS,
  isLoopbackHost,
  nodeEnvSchema,
  parseUrl,
  parseWithSchema,
  portSchema,
  urlStringSchema,
  type EnvSource,
} from './helpers.js';

const webServerEnvObjectSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  WEB_PORT: portSchema('WEB_PORT', 3000),
  API_BASE_URL: urlStringSchema('API_BASE_URL', HTTP_PROTOCOLS),
});

export const webServerEnvSchema = webServerEnvObjectSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV !== 'production') {
    return;
  }
  const apiBaseUrl = parseUrl(env.API_BASE_URL);
  if (
    apiBaseUrl &&
    (apiBaseUrl.protocol !== 'https:' ||
      isLoopbackHost(apiBaseUrl.hostname) ||
      containsPlaceholder(env.API_BASE_URL))
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['API_BASE_URL'],
      message:
        'API_BASE_URL must use https and must not be localhost or a placeholder in production.',
    });
  }
});

export type WebServerEnv = z.output<typeof webServerEnvSchema>;

export function parseWebServerEnv(source: EnvSource = process.env): WebServerEnv {
  return parseWithSchema(webServerEnvSchema, source);
}

const webPublicEnvObjectSchema = z.object({
  NEXT_PUBLIC_API_BASE_URL: urlStringSchema('NEXT_PUBLIC_API_BASE_URL', HTTP_PROTOCOLS),
});

export type WebPublicEnv = z.output<typeof webPublicEnvObjectSchema>;

export interface ParseWebPublicEnvOptions {
  /** Override the production check (defaults to `source.NODE_ENV === 'production'`). */
  readonly production?: boolean;
}

/**
 * Parses only browser-safe `NEXT_PUBLIC_*` values. Server variables and other
 * environment entries are stripped from the returned object.
 */
export function parseWebPublicEnv(
  source: EnvSource = process.env,
  options: ParseWebPublicEnvOptions = {},
): WebPublicEnv {
  let production = options.production;
  if (production === undefined) {
    const nodeEnvResult = nodeEnvSchema.safeParse(source.NODE_ENV);
    if (!nodeEnvResult.success) {
      throw new EnvValidationError(
        nodeEnvResult.error.issues.map((issue) => ({
          variable: 'NODE_ENV',
          message: issue.message,
        })),
      );
    }
    production = nodeEnvResult.data === 'production';
  }

  const schema = webPublicEnvObjectSchema.superRefine((env, ctx) => {
    if (!production) {
      return;
    }
    const publicApiUrl = parseUrl(env.NEXT_PUBLIC_API_BASE_URL);
    if (
      publicApiUrl &&
      (publicApiUrl.protocol !== 'https:' ||
        isLoopbackHost(publicApiUrl.hostname) ||
        containsPlaceholder(env.NEXT_PUBLIC_API_BASE_URL))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['NEXT_PUBLIC_API_BASE_URL'],
        message:
          'NEXT_PUBLIC_API_BASE_URL must use https and must not be localhost or a placeholder in production.',
      });
    }
  });

  return parseWithSchema(schema, source);
}
