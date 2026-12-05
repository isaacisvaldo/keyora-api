import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, uuid } from '../../../../shared/presentation/http/decorators';
import { NamedSlug, NewMemberDto, Rename, UpdateMemberDto } from '../../../../shared/presentation/http/dto';
import { Members } from '../../../users/application/use-cases/members';
import { Organizations } from '../../application/use-cases/organizations';

@ApiTags('Organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: Organizations, private readonly members: Members) {}

  @Get()
  list(@Context() ctx: RequestContext) { return this.orgs.list(ctx); }

  @Post()
  create(@Context() ctx: RequestContext, @Body() body: NamedSlug) { return this.orgs.create(ctx, body); }

  @Get(':id')
  get(@Context() ctx: RequestContext, @Param('id', uuid) id: string) { return this.orgs.get(ctx, id); }

  @Patch(':id')
  update(@Context() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: Rename) { return this.orgs.update(ctx, id, body); }

  @Get(':id/members')
  memberList(@Context() ctx: RequestContext, @Param('id', uuid) id: string) { return this.members.list(ctx, id); }

  @Post(':id/members')
  memberAdd(@Context() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: NewMemberDto) {
    return this.members.add(ctx, id, body);
  }

  @Patch(':id/members/:memberId')
  memberChange(@Context() ctx: RequestContext, @Param('id', uuid) id: string, @Param('memberId', uuid) memberId: string, @Body() body: UpdateMemberDto) {
    return this.members.change(ctx, id, memberId, body);
  }
}
