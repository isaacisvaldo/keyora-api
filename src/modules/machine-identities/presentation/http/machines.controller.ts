import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { ChangeMachineDto, NewMachineDto } from '../../../../shared/presentation/http/dto';
import { Machines } from '../../application/use-cases/machines';

@ApiTags('Machine Identities')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('machine-identities')
export class MachinesController {
  constructor(private readonly machines: Machines) {}
  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.machines.list(ctx, org);
  }
  @Post()
  create(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: NewMachineDto) {
    return this.machines.create(ctx, org, body);
  }
  @Patch(':id')
  update(
    @Context() ctx: RequestContext,
    @Tenant() org: string,
    @Param('id', uuid) id: string,
    @Body() body: ChangeMachineDto,
  ) {
    return this.machines.update(ctx, org, id, body);
  }
  @Post(':id/credentials')
  credential(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.machines.credential(ctx, org, id);
  }
  @Post(':id/revoke')
  @HttpCode(204)
  revoke(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.machines.revoke(ctx, org, id);
  }
}
