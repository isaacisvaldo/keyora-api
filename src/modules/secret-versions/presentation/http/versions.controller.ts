import { Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { invalid, type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { SecretVersions } from '../../application/use-cases/versions';

@ApiTags('Secret Versions')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('secrets/:id/versions')
export class VersionsController {
  constructor(private readonly versions: SecretVersions) {}

  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.versions.list(ctx, org, id);
  }

  @Post(':version/restore')
  restore(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    if (version < 1 || version > 2147483647) throw invalid('INVALID_VERSION');
    return this.versions.restore(ctx, org, id, version);
  }
}
