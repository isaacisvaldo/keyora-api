import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant } from '../../../../shared/presentation/http/decorators';
import { Overview } from '../../../dashboard/application/use-cases/overview';

@ApiTags('Security')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class SecurityController {
  constructor(private readonly overview: Overview) {}

  @Get('security/events')
  security(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.overview.logs(ctx, org, true);
  }
}
