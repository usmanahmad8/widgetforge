import type {
  HealthCheck,
  LivenessResponse,
  ReadinessChecks,
  ReadinessResponse,
} from './health.types.js';

const DEFAULT_CHECK_TIMEOUT_MS = 1_500;

/**
 * Liveness does not touch dependencies. Readiness runs the configured dependency
 * checks in parallel, bounded by a timeout, and reports only safe status values.
 */
export class HealthService {
  private readonly checks: readonly HealthCheck[];
  private readonly timeoutMs: number;

  constructor(checks: readonly HealthCheck[], timeoutMs: number = DEFAULT_CHECK_TIMEOUT_MS) {
    this.checks = checks;
    this.timeoutMs = timeoutMs;
  }

  liveness(): LivenessResponse {
    return { status: 'ok', service: 'widgetforge-api' };
  }

  async readiness(): Promise<ReadinessResponse> {
    const results = await Promise.all(
      this.checks.map(async (check) => [check.name, await this.runCheck(check)] as const),
    );

    const statusByName = new Map(results);
    const checks: ReadinessChecks = {
      postgres: statusByName.get('postgres') === true ? 'ok' : 'error',
      redis: statusByName.get('redis') === true ? 'ok' : 'error',
    };

    const allOk = checks.postgres === 'ok' && checks.redis === 'ok';
    return { status: allOk ? 'ready' : 'unavailable', checks };
  }

  private async runCheck(check: HealthCheck): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;

    try {
      await Promise.race([
        check.run(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('Health check timed out'));
          }, this.timeoutMs);
          timer.unref();
        }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
