import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { NamedSlug, ProjectMemberDto, Rename } from '../../../../shared/presentation/http/dto';
import { Members } from '../../../users/application/use-cases/members';
import { Projects } from '../../application/use-cases/projects';

@ApiTags('Projects')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: Projects,
    private readonly members: Members,
  ) {}

  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.projects.list(ctx, org);
  }

  @Post()
  create(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: NamedSlug) {
    return this.projects.create(ctx, org, body);
  }

  @Get(':id')
  get(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.projects.get(ctx, org, id);
  }

  @Patch(':id')
  update(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: Rename,
  ) {
    return this.projects.change(ctx, org, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    await this.projects.change(ctx, org, id, { remove: true });
  }

  @Post(':id/members')
  member(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: ProjectMemberDto,
  ) {
    return this.members.project(ctx, org, id, body);
  }
}
