import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant } from '../../../../shared/presentation/http/decorators';
import { NewAccessDto } from '../../../../shared/presentation/http/dto';
import { AccessRequests } from '../../application/use-cases/access-requests';

@ApiTags('Access Requests')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('access-requests')
export class AccessController {
  constructor(private readonly access: AccessRequests) {}
  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.access.list(ctx, org);
  }
  @Post()
  create(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: NewAccessDto) {
    return this.access.create(ctx, org, body);
  }
}
