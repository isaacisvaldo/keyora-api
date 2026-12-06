import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { NewPolicyDto } from '../../../../shared/presentation/http/dto';
import { Policies } from '../../application/use-cases/policies';

@ApiTags('Policies')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: Policies) {}
  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.policies.list(ctx, org);
  }
  @Post()
  create(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: NewPolicyDto) {
    return this.policies.create(ctx, org, body);
  }
  @Delete(':id')
  @HttpCode(204)
  remove(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.policies.remove(ctx, org, id);
  }
}
