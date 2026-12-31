import type { Server } from 'node:http';

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@widgetforge/database';
import { parseApiEnv, type ApiEnv } from '@widgetforge/validation';

import { createApiApp } from '../../src/app.factory.js';
import { DATABASE_CLIENT } from '../../src/infra/prisma/prisma.module.js';
import { REDIS_CLIENT } from '../../src/infra/redis/redis.module.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL;

if (!databaseUrl || !redisUrl) {
  throw new Error(
    'Integration tests require DATABASE_URL (or TEST_DATABASE_URL) and REDIS_URL (or TEST_REDIS_URL).',
  );
}

function buildEnv(overrides: Record<string, string>): ApiEnv {
  return parseApiEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    API_PORT: '3001',
    CORS_ALLOWED_ORIGINS: ALLOWED_ORIGIN,
    ...overrides,
  });
}

describe('API shell with live PostgreSQL and Redis', () => {
  let app: NestExpressApplication;
  let initialized = false;

  beforeAll(async () => {
    app = await createApiApp(
      buildEnv({
        DATABASE_URL: databaseUrl,
        REDIS_URL: redisUrl,
      }),
      { logger: false },
    );
    await app.init();
    initialized = true;
  });

  afterAll(async () => {
    if (initialized) {
      await app.close();
    }
  });

  it('returns 200 from unversioned /healthz with security headers and the configured CORS origin', async () => {
    const response = await request(app.getHttpServer())
      .get('/healthz')
      .set('Origin', ALLOWED_ORIGIN)
      .expect(200);

    expect(response.body).toEqual({ status: 'ok', service: 'widgetforge-api' });
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant CORS headers to an origin outside the allowlist', async () => {
    const response = await request(app.getHttpServer())
      .get('/healthz')
      .set('Origin', 'https://not-allowed.example')
      .expect(200);

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows a CORS preflight from the allowlist', async () => {
    const response = await request(app.getHttpServer())
      .options('/v1/not-yet-implemented')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization')
      .expect(204);

    expect(response.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']).toContain('Authorization');
  });

  it('returns 200 from /readyz after real PostgreSQL SELECT 1 and Redis PING', async () => {
    const response = await request(app.getHttpServer()).get('/readyz').expect(200);

    expect(response.body).toEqual({
      status: 'ready',
      checks: { postgres: 'ok', redis: 'ok' },
    });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('keeps health endpoints outside the /v1 business prefix and returns safe 404s', async () => {
    await request(app.getHttpServer()).get('/v1/healthz').expect(404);
    await request(app.getHttpServer()).get('/v1/readyz').expect(404);

    const missing = await request(app.getHttpServer()).get('/v1/not-yet-implemented').expect(404);
    expect(missing.body).toMatchObject({ statusCode: 404 });
    expect(JSON.stringify(missing.body)).not.toContain('stack');
  });

  it('rejects request bodies larger than 512 KiB with 413', async () => {
    const response = await request(app.getHttpServer())
      .post('/v1/not-yet-implemented')
      .set('Content-Type', 'application/json')
      .send({ payload: 'x'.repeat(600 * 1024) });

    expect(response.status).toBe(413);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain('stack');
  });

  it('configures bounded request, headers, and keep-alive timeouts on the HTTP server', () => {
    const server = app.getHttpServer() as Server;

    expect(server.requestTimeout).toBe(10_000);
    expect(server.headersTimeout).toBe(8_000);
    expect(server.keepAliveTimeout).toBe(5_000);
  });

  it('closes PostgreSQL and Redis clients through shutdown hooks', async () => {
    const database = app.get<PrismaClient>(DATABASE_CLIENT);
    const redis = app.get<Redis>(REDIS_CLIENT);
    const disconnect = vi.spyOn(database, '$disconnect');
    const quit = vi.spyOn(redis, 'quit');

    await app.close();
    initialized = false;

    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(quit).toHaveBeenCalledTimes(1);
    expect(redis.status).toBe('end');
  });
});

describe('readiness when dependencies are unreachable', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createApiApp(
      buildEnv({
        DATABASE_URL:
          'postgresql://unavailable:super-secret-unavailable@127.0.0.1:1/widgetforge_unavailable',
        REDIS_URL: 'redis://127.0.0.1:1/0',
      }),
      { logger: false },
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports 503 with a safe summary while liveness stays 200', async () => {
    await request(app.getHttpServer()).get('/healthz').expect(200);

    const startedAt = Date.now();
    const response = await request(app.getHttpServer()).get('/readyz').expect(503);
    const elapsedMs = Date.now() - startedAt;

    expect(response.body).toEqual({
      status: 'unavailable',
      checks: { postgres: 'error', redis: 'error' },
    });
    expect(elapsedMs).toBeLessThan(5_000);
    expect(response.headers['cache-control']).toBe('no-store');

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain('super-secret-unavailable');
    expect(serialized).not.toContain('ECONNREFUSED');
    expect(serialized).not.toContain('127.0.0.1');
    expect(serialized).not.toContain('stack');
  });
});
