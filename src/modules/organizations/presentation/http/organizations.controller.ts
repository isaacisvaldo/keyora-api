import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, uuid } from '../../../../shared/presentation/http/decorators';
import { NamedSlug, Rename } from '../../../../shared/presentation/http/dto';
import { Organizations } from '../../application/use-cases/organizations';

@ApiTags('Organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: Organizations) {}

  @Get()
  list(@Context() ctx: RequestContext) {
    return this.orgs.list(ctx);
  }

  @Post()
  create(@Context() ctx: RequestContext, @Body() body: NamedSlug) {
    return this.orgs.create(ctx, body);
  }

  @Get(':id')
  get(@Context() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.orgs.get(ctx, id);
  }

  @Patch(':id')
  update(@Context() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: Rename) {
    return this.orgs.update(ctx, id, body);
  }
}
