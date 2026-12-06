import { Controller, Get, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Telemetry } from '../../../../shared/infrastructure/observability';
import { Public } from '../../../../shared/presentation/http/decorators';
import { Health } from '../../application/use-cases/health';

@ApiTags('Health')
@Controller()
export class HealthController {
  constructor(
    private readonly health: Health,
    private readonly telemetry: Telemetry,
  ) {}

  @Public()
  @Get('health/live')
  live() {
    return { status: 'live' };
  }

  @Public()
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const result = await this.health.ready();
    this.telemetry.dependencyStatus(result.checks);
    if (result.status !== 'ready') res.status(503);
    return result;
  }

  @Public()
  @Get('metrics')
  async metrics(@Res({ passthrough: true }) res: Response) {
    const metric = await this.telemetry.metrics();
    res.setHeader('Content-Type', metric.type);
    return metric.data;
  }
}
