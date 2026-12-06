import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant } from '../../../../shared/presentation/http/decorators';
import { Overview } from '../../../dashboard/application/use-cases/overview';

@ApiTags('Audit')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class AuditController {
  constructor(private readonly overview: Overview) {}

  @Get('audit-logs')
  audit(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.overview.logs(ctx, org);
  }
}
