import { Module, type DynamicModule } from '@nestjs/common';

import type { ApiEnv } from '@widgetforge/validation';

import { ApiConfigModule } from './config/config.module.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './infra/prisma/prisma.module.js';
import { RedisModule } from './infra/redis/redis.module.js';

@Module({})
export class AppModule {
  static register(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ApiConfigModule.register(env),
        PrismaModule.register(env),
        RedisModule.register(env),
        HealthModule,
      ],
    };
  }
}
