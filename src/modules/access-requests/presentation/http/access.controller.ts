import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { NewAccessDto } from '../../../../shared/presentation/http/dto';
import { AccessRequests } from '../../application/use-cases/access-requests';

@ApiTags('Access Requests')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('access-requests')
export class AccessController {
  constructor(private readonly access: AccessRequests) {}
  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string) { return this.access.list(ctx, org); }
  @Post()
  create(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: NewAccessDto) { return this.access.create(ctx, org, body); }
  @Post(':id/approve') @HttpCode(200)
  approve(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) { return this.access.decide(ctx, org, id, 'APPROVED'); }
  @Post(':id/reject') @HttpCode(200)
  reject(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) { return this.access.decide(ctx, org, id, 'REJECTED'); }
  @Post(':id/revoke') @HttpCode(200)
  revoke(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) { return this.access.decide(ctx, org, id, 'REVOKED'); }
}
