import { Global, Module, type DynamicModule } from '@nestjs/common';

import type { ApiEnv } from '@widgetforge/validation';

export const API_ENV = Symbol('API_ENV');

@Global()
@Module({})
export class ApiConfigModule {
  static register(env: ApiEnv): DynamicModule {
    return {
      module: ApiConfigModule,
      global: true,
      providers: [{ provide: API_ENV, useValue: env }],
      exports: [API_ENV],
    };
  }
}
