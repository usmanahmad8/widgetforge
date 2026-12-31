import 'reflect-metadata';

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { Server } from 'node:http';

import type { ApiEnv } from '@widgetforge/validation';

import { AppModule } from './app.module.js';
import { JsonLogger } from './logging/json-logger.js';

const REQUEST_BODY_LIMIT = '512kb';
const REQUEST_TIMEOUT_MS = 10_000;
// headersTimeout must be greater than keepAliveTimeout and no greater than requestTimeout.
const HEADERS_TIMEOUT_MS = 8_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;

export interface CreateApiAppOptions {
  /** Pass `false` to disable logging in tests, or a custom JsonLogger instance. */
  readonly logger?: false | JsonLogger;
}

/**
 * Builds the NestJS application shell with global security/validation/body-limit
 * configuration. Does not listen; callers (main.ts/tests) call `listen()` or `init()`.
 */
export async function createApiApp(
  env: ApiEnv,
  options: CreateApiAppOptions = {},
): Promise<NestExpressApplication> {
  const logger =
    options.logger === false
      ? false
      : (options.logger ?? new JsonLogger(env.NODE_ENV, undefined, env.LOG_LEVEL));

  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), {
    logger,
    bodyParser: false,
  });

  app.disable('x-powered-by');
  app.use(helmet());
  app.useBodyParser('json', { limit: REQUEST_BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: REQUEST_BODY_LIMIT, extended: true });

  app.enableCors({
    origin: [...env.CORS_ALLOWED_ORIGINS],
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'Idempotency-Key',
      'If-Match',
    ],
    maxAge: 600,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Business API routes live under /v1; health endpoints remain unversioned.
  app.setGlobalPrefix('v1', { exclude: ['healthz', 'readyz'] });

  const server = app.getHttpServer() as Server;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

  return app;
}
