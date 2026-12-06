import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { RewrapDto } from '../../../../shared/presentation/http/dto';
import { Keys } from '../../application/use-cases/keys';

@ApiTags('Keys')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class KeysController {
  constructor(private readonly keys: Keys) {}

  @Get('environments/:id/keys')
  list(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.keys.list(ctx, org, id);
  }

  @Post('environments/:id/keys')
  initialize(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.keys.list(ctx, org, id, true);
  }

  @Post('keys/:id/rotate')
  @HttpCode(202)
  rotate(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.keys.rotate(ctx, org, id);
  }

  @Post('keys/:id/rewrap')
  @HttpCode(200)
  rewrap(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: RewrapDto,
  ) {
    return this.keys.rewrap(ctx, org, id, body.afterVersion ?? 0);
  }

  @Get('keys/:id/versions')
  versions(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.keys.versions(ctx, org, id);
  }

  @Get('rotation-jobs/:id')
  job(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.keys.job(ctx, org, id);
  }
}
