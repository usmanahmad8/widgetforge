import { z } from 'zod';

import { EnvValidationError, type EnvIssue } from '../errors.js';

export type EnvSource = Record<string, string | undefined>;

export const NODE_ENVIRONMENTS = ['development', 'test', 'production'] as const;
export type NodeEnvironment = (typeof NODE_ENVIRONMENTS)[number];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export const DATABASE_PROTOCOLS = ['postgres:', 'postgresql:'] as const;
export const REDIS_PROTOCOLS = ['redis:', 'rediss:'] as const;
export const HTTP_PROTOCOLS = ['http:', 'https:'] as const;

export function parseWithSchema<TSchema extends z.ZodType>(
  schema: TSchema,
  source: EnvSource,
): z.output<TSchema> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const issues: EnvIssue[] = [];
    const seenVariables = new Set<string>();
    for (const issue of result.error.issues) {
      const variable = issue.path.length > 0 ? issue.path.map(String).join('.') : 'ENV';
      if (seenVariables.has(variable)) {
        continue;
      }
      seenVariables.add(variable);
      issues.push({ variable, message: issue.message });
    }
    throw new EnvValidationError(issues);
  }
  return result.data;
}

export function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

export function containsPlaceholder(value: string): boolean {
  return /change-me|placeholder|replace-me|example\.(?:com|org|net)/i.test(value);
}

export const nodeEnvSchema = z.enum(NODE_ENVIRONMENTS, {
  error: 'NODE_ENV must be one of development, test, or production.',
});

export const logLevelSchema = z
  .enum(LOG_LEVELS, {
    error: 'LOG_LEVEL must be one of fatal, error, warn, info, debug, trace, or silent.',
  })
  .default('info');

export function portSchema(name: string, fallback: number) {
  return z.coerce
    .number({
      error: `${name} must be a port number between 1 and 65535.`,
    })
    .refine((value) => Number.isInteger(value), {
      message: `${name} must be an integer between 1 and 65535.`,
    })
    .refine((value) => value >= 1 && value <= 65535, {
      message: `${name} must be between 1 and 65535.`,
    })
    .default(fallback);
}

export function requiredTextSchema(name: string) {
  return z
    .string({ error: `${name} is required.` })
    .trim()
    .min(1, { error: `${name} is required.` });
}

export function requiredSecretSchema(name: string) {
  return z.string({ error: `${name} is required.` }).min(1, { error: `${name} is required.` });
}

export function urlStringSchema(name: string, protocols: readonly string[]) {
  const protocolList = protocols.join(', ');
  return z
    .string({ error: `${name} is required.` })
    .trim()
    .min(1, { error: `${name} is required.` })
    .superRefine((value, ctx) => {
      const parsed = parseUrl(value);
      if (!parsed) {
        ctx.addIssue({ code: 'custom', message: `${name} must be a valid absolute URL.` });
        return;
      }
      if (!protocols.includes(parsed.protocol)) {
        ctx.addIssue({ code: 'custom', message: `${name} must use ${protocolList}.` });
      }
    });
}

export function splitOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}
