import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, uuid } from '../../../../shared/presentation/http/decorators';
import { NewMemberDto, UpdateMemberDto } from '../../../../shared/presentation/http/dto';
import { Members } from '../../application/use-cases/members';

@ApiTags('Organization Members')
@ApiBearerAuth()
@Controller('organizations')
export class UsersController {
  constructor(private readonly members: Members) {}

  @Get(':id/members')
  memberList(@Context() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.members.list(ctx, id);
  }

  @Post(':id/members')
  memberAdd(@Context() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: NewMemberDto) {
    return this.members.add(ctx, id, body);
  }

  @Patch(':id/members/:memberId')
  memberChange(
    @Context() ctx: RequestContext,
    @Param('id', uuid) id: string,
    @Param('memberId', uuid) memberId: string,
    @Body() body: UpdateMemberDto,
  ) {
    return this.members.change(ctx, id, memberId, body);
  }
}
