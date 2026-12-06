import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { AccessRequests } from '../../../access-requests/application/use-cases/access-requests';

@ApiTags('Approvals')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('access-requests')
export class ApprovalsController {
  constructor(private readonly access: AccessRequests) {}

  @Post(':id/approve')
  @HttpCode(200)
  approve(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.access.decide(ctx, org, id, 'APPROVED');
  }
  @Post(':id/reject')
  @HttpCode(200)
  reject(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.access.decide(ctx, org, id, 'REJECTED');
  }
  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.access.decide(ctx, org, id, 'REVOKED');
  }
}
