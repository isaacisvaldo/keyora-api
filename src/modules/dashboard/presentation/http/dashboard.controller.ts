import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant } from '../../../../shared/presentation/http/decorators';
import { Overview } from '../../application/use-cases/overview';

@ApiTags('Dashboard')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class DashboardController {
  constructor(private readonly overview: Overview) {}

  @Get('dashboard/activity')
  activity(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.overview.logs(ctx, org);
  }

  @Get('dashboard/summary')
  summary(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.overview.summary(ctx, org);
  }
}
