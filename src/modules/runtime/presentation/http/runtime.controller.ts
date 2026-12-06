import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { RuntimeDto, RuntimeResponse } from '../../../../shared/presentation/http/dto';
import { Environments } from '../../../environments/application/use-cases/environments';
import { Projects } from '../../../projects/application/use-cases/projects';
import { Runtime } from '../../application/use-cases/runtime';

@ApiTags('Runtime')
@ApiBearerAuth()
@Controller('runtime')
export class RuntimeController {
  constructor(
    private readonly runtime: Runtime,
    private readonly projects: Projects,
    private readonly environments: Environments,
  ) {}

  @Post('secrets')
  @HttpCode(200)
  @ApiOkResponse({ type: RuntimeResponse })
  configuration(@Context() ctx: RequestContext, @Body() body: RuntimeDto) {
    return this.runtime.configuration(ctx, body);
  }

  @Get('projects')
  @ApiHeader({ name: 'X-Organization-Id', required: true })
  projectList(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.projects.list(ctx, org);
  }

  @Get('projects/:id/environments')
  @ApiHeader({ name: 'X-Organization-Id', required: true })
  environmentList(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.environments.list(ctx, org, id);
  }
}
