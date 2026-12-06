import { Controller, Delete, Get, HttpCode, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, uuid } from '../../../../shared/presentation/http/decorators';
import { Sessions } from '../../application/use-cases/sessions';

@ApiTags('Sessions')
@ApiBearerAuth()
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: Sessions) {}

  @Get()
  list(@Context() ctx: RequestContext) {
    return this.sessions.list(ctx.actor!);
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@Context() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.sessions.revoke(ctx, id);
  }
}
