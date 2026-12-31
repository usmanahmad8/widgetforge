import { afterEach, describe, expect, it, vi } from 'vitest';

import { HealthService } from '../../src/health/health.service.js';
import type { HealthCheck } from '../../src/health/health.types.js';

function passingChecks(): HealthCheck[] {
  return [
    { name: 'postgres', run: vi.fn(async () => undefined) },
    { name: 'redis', run: vi.fn(async () => undefined) },
  ];
}

describe('HealthService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports liveness without touching dependency checks', () => {
    const checks = passingChecks();
    const service = new HealthService(checks);

    expect(service.liveness()).toEqual({ status: 'ok', service: 'widgetforge-api' });
    for (const check of checks) {
      expect(check.run).not.toHaveBeenCalled();
    }
  });

  it('reports ready when both dependency checks succeed', async () => {
    const checks = passingChecks();
    const service = new HealthService(checks);

    await expect(service.readiness()).resolves.toEqual({
      status: 'ready',
      checks: { postgres: 'ok', redis: 'ok' },
    });
    expect(checks[0]?.run).toHaveBeenCalledTimes(1);
    expect(checks[1]?.run).toHaveBeenCalledTimes(1);
  });

  it('maps a failing check to an unavailable summary without echoing error details', async () => {
    const service = new HealthService([
      {
        name: 'postgres',
        run: async () => {
          throw new Error('password=super-secret-password connection refused');
        },
      },
      { name: 'redis', run: async () => undefined },
    ]);

    const result = await service.readiness();

    expect(result).toEqual({
      status: 'unavailable',
      checks: { postgres: 'error', redis: 'ok' },
    });
    expect(JSON.stringify(result)).not.toContain('super-secret-password');
    expect(JSON.stringify(result)).not.toContain('connection refused');
  });

  it('fails closed when a required dependency check is not registered', async () => {
    const service = new HealthService([{ name: 'postgres', run: async () => undefined }]);

    await expect(service.readiness()).resolves.toEqual({
      status: 'unavailable',
      checks: { postgres: 'ok', redis: 'error' },
    });
  });

  it('bounds hung checks with its timeout', async () => {
    vi.useFakeTimers();
    const service = new HealthService(
      [
        { name: 'postgres', run: () => new Promise<void>(() => undefined) },
        { name: 'redis', run: async () => undefined },
      ],
      25,
    );

    const pending = service.readiness();
    await vi.advanceTimersByTimeAsync(25);

    await expect(pending).resolves.toEqual({
      status: 'unavailable',
      checks: { postgres: 'error', redis: 'ok' },
    });
  });
});
