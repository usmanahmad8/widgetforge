export type HealthCheckName = 'postgres' | 'redis';

export interface HealthCheck {
  readonly name: HealthCheckName;
  readonly run: () => Promise<void>;
}

export type DependencyStatus = 'ok' | 'error';

export interface ReadinessChecks {
  readonly postgres: DependencyStatus;
  readonly redis: DependencyStatus;
}

export interface LivenessResponse {
  readonly status: 'ok';
  readonly service: 'widgetforge-api';
}

export interface ReadinessResponse {
  readonly status: 'ready' | 'unavailable';
  readonly checks: ReadinessChecks;
}

export const HEALTH_CHECKS = Symbol('HEALTH_CHECKS');
