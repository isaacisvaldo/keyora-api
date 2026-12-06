import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { NamedSlug, UserIdDto } from '../../../../shared/presentation/http/dto';
import { Teams } from '../../application/use-cases/teams';

@ApiTags('Teams')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('teams')
export class TeamsController {
  constructor(private readonly teams: Teams) {}
  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.teams.list(ctx, org);
  }
  @Post()
  create(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: NamedSlug) {
    return this.teams.create(ctx, org, body);
  }
  @Post(':id/members')
  @HttpCode(204)
  add(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: UserIdDto,
  ) {
    return this.teams.membership(ctx, org, id, body.userId);
  }
  @Delete(':id/members/:userId')
  @HttpCode(204)
  remove(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
  ) {
    return this.teams.membership(ctx, org, id, userId, true);
  }
}
