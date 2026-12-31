import 'reflect-metadata';

import { EnvValidationError, parseApiEnv } from '@widgetforge/validation';

import { createApiApp } from './app.factory.js';
import { JsonLogger } from './logging/json-logger.js';

function errorLogger(): JsonLogger {
  // Pre-validation failures never include stack traces; messages are redacted and safe.
  return new JsonLogger('production', (line) => {
    process.stderr.write(`${line}\n`);
  });
}

async function bootstrap(): Promise<void> {
  let env;
  try {
    env = parseApiEnv(process.env);
  } catch (error) {
    errorLogger().error(
      error instanceof EnvValidationError ? error.message : 'Invalid environment configuration.',
      'Bootstrap',
    );
    process.exitCode = 1;
    return;
  }

  const logger = new JsonLogger(env.NODE_ENV, undefined, env.LOG_LEVEL);
  const app = await createApiApp(env, { logger });
  app.enableShutdownHooks();
  await app.listen(env.API_PORT);
  logger.log(`WidgetForge API listening on port ${env.API_PORT}`, 'Bootstrap');
}

void bootstrap().catch(() => {
  errorLogger().error('WidgetForge API failed to start.', 'Bootstrap');
  process.exitCode = 1;
});
