import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';

import { HealthService } from './health.service.js';
import type { LivenessResponse, ReadinessResponse } from './health.types.js';

@Controller()
export class HealthController {
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get('healthz')
  @Header('Cache-Control', 'no-store')
  liveness(): LivenessResponse {
    return this.healthService.liveness();
  }

  @Get('readyz')
  @Header('Cache-Control', 'no-store')
  async readiness(@Res({ passthrough: true }) response: Response): Promise<ReadinessResponse> {
    const result = await this.healthService.readiness();
    response.status(result.status === 'ready' ? 200 : 503);
    return result;
  }
}
