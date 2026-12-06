import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant } from '../../../../shared/presentation/http/decorators';
import { IntegrationDto } from '../../../../shared/presentation/http/dto';
import { Overview } from '../../../dashboard/application/use-cases/overview';

@ApiTags('Integrations')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class IntegrationsController {
  constructor(private readonly overview: Overview) {}

  @Get('integrations')
  integrations(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.overview.integrations(ctx, org);
  }

  @Post('integrations')
  addIntegration(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: IntegrationDto) {
    return this.overview.integrations(ctx, org, body);
  }
}
