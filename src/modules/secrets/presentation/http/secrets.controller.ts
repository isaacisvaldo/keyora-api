import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import {
  BulkDeleteDto,
  CompareEnvironmentsDto,
  ImportDto,
  NewSecretDto,
  PromoteSecretDto,
  SecretValueResponse,
  UpdateSecretDto,
} from '../../../../shared/presentation/http/dto';
import { EnvironmentSecrets } from '../../application/use-cases/environment-secrets';
import { Secrets } from '../../application/use-cases/secrets';

@ApiTags('Secrets')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class SecretsController {
  constructor(
    private readonly secrets: Secrets,
    private readonly environments: EnvironmentSecrets,
  ) {}

  @Get('environments/:id/secrets')
  list(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.secrets.list(ctx, org, id);
  }

  @Post('environments/:id/secrets')
  create(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: NewSecretDto,
  ) {
    return this.secrets.create(ctx, org, id, body);
  }

  @Post('environments/:id/secrets/import')
  import(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: ImportDto,
  ) {
    return this.secrets.import(ctx, org, id, body);
  }

  @Post('environments/:id/secrets/compare')
  @HttpCode(200)
  compare(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: CompareEnvironmentsDto,
  ) {
    return this.environments.compare(ctx, org, id, body.targetEnvironmentId);
  }

  @Post('environments/:id/secrets/bulk-delete')
  @HttpCode(200)
  bulkDelete(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: BulkDeleteDto,
  ) {
    return this.environments.remove(ctx, org, id, body.ids);
  }

  @Post('secrets/:id/promote')
  @HttpCode(200)
  promote(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: PromoteSecretDto,
  ) {
    return this.environments.promote(ctx, org, id, body);
  }

  @Patch('secrets/:id')
  update(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: UpdateSecretDto,
  ) {
    return this.secrets.change(ctx, org, id, body);
  }

  @Delete('secrets/:id')
  @HttpCode(204)
  async remove(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    await this.secrets.change(ctx, org, id, {}, true);
  }

  @Post('secrets/:id/reveal')
  @HttpCode(200)
  @ApiOkResponse({ type: SecretValueResponse })
  reveal(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.secrets.reveal(ctx, org, id);
  }
}
