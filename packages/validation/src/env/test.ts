import { z } from 'zod';

import {
  DATABASE_PROTOCOLS,
  parseUrl,
  parseWithSchema,
  REDIS_PROTOCOLS,
  urlStringSchema,
  type EnvSource,
} from './helpers.js';

const testDatabaseUrlSchema = urlStringSchema('TEST_DATABASE_URL', DATABASE_PROTOCOLS).superRefine(
  (value, ctx) => {
    const parsed = parseUrl(value);
    if (!parsed) {
      return;
    }
    const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!/(?:^|_)test(?:$|_)/i.test(databaseName)) {
      ctx.addIssue({
        code: 'custom',
        message:
          "TEST_DATABASE_URL must target a dedicated test database whose name contains 'test'.",
      });
    }
  },
);

const testRedisUrlSchema = urlStringSchema('TEST_REDIS_URL', REDIS_PROTOCOLS).superRefine(
  (value, ctx) => {
    const parsed = parseUrl(value);
    if (!parsed) {
      return;
    }
    const databaseIndex = parsed.pathname.replace(/^\//, '');
    if (!/^(?:[1-9]|1[0-5])$/.test(databaseIndex)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'TEST_REDIS_URL must select a dedicated Redis database index between 1 and 15 (for example redis://localhost:6379/1).',
      });
    }
  },
);

export const testEnvSchema = z.object({
  NODE_ENV: z.literal('test', {
    error: 'NODE_ENV must be set to test for the test environment.',
  }),
  TEST_DATABASE_URL: testDatabaseUrlSchema,
  TEST_REDIS_URL: testRedisUrlSchema,
});

export type TestEnv = z.output<typeof testEnvSchema>;

export function parseTestEnv(source: EnvSource = process.env): TestEnv {
  return parseWithSchema(testEnvSchema, source);
}
