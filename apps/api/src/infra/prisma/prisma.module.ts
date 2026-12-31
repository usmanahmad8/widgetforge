import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';

import {
  closeDatabaseClient,
  createDatabaseClient,
  type PrismaClient,
} from '@widgetforge/database';
import type { ApiEnv } from '@widgetforge/validation';

export const DATABASE_CLIENT = Symbol('DATABASE_CLIENT');

@Global()
@Module({})
export class PrismaModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_CLIENT) private readonly client: PrismaClient) {}

  static register(env: ApiEnv): DynamicModule {
    return {
      module: PrismaModule,
      global: true,
      providers: [
        {
          provide: DATABASE_CLIENT,
          useFactory: () => createDatabaseClient({ connectionString: env.DATABASE_URL }),
        },
      ],
      exports: [DATABASE_CLIENT],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await closeDatabaseClient(this.client);
  }
}
