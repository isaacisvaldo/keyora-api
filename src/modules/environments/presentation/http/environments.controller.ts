import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { EnvName, RenameEnvironment } from '../../../../shared/presentation/http/dto';
import { Environments } from '../../application/use-cases/environments';

@ApiTags('Environments')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class EnvironmentsController {
  constructor(private readonly environments: Environments) {}

  @Get('projects/:id/environments')
  list(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.environments.list(ctx, org, id);
  }

  @Post('projects/:id/environments')
  create(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: EnvName,
  ) {
    return this.environments.create(ctx, org, id, body.name);
  }

  @Patch('environments/:id')
  update(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: RenameEnvironment,
  ) {
    return this.environments.change(ctx, org, id, body);
  }

  @Delete('environments/:id')
  @HttpCode(204)
  async remove(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    await this.environments.change(ctx, org, id, { remove: true });
  }
}
