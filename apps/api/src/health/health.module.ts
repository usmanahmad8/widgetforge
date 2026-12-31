import { Module } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { checkDatabaseConnection, type PrismaClient } from '@widgetforge/database';

import { DATABASE_CLIENT } from '../infra/prisma/prisma.module.js';
import { REDIS_CLIENT, checkRedisConnection } from '../infra/redis/redis.module.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';
import { HEALTH_CHECKS, type HealthCheck } from './health.types.js';

@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: HEALTH_CHECKS,
      useFactory: (database: PrismaClient, redis: Redis): HealthCheck[] => [
        {
          name: 'postgres',
          run: () => checkDatabaseConnection(database),
        },
        {
          name: 'redis',
          run: () => checkRedisConnection(redis),
        },
      ],
      inject: [DATABASE_CLIENT, REDIS_CLIENT],
    },
    {
      provide: HealthService,
      useFactory: (checks: HealthCheck[]) => new HealthService(checks),
      inject: [HEALTH_CHECKS],
    },
  ],
})
export class HealthModule {}
