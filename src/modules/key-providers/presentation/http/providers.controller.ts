import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant } from '../../../../shared/presentation/http/decorators';
import { ConfigureProviderDto } from '../../../../shared/presentation/http/dto';
import { KeyProviderAdmin } from '../../application/administration';

@ApiTags('Key Providers')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('key-providers')
export class KeyProvidersController {
  constructor(private readonly providers: KeyProviderAdmin) {}

  @Get()
  list(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.providers.list(ctx, org);
  }

  @Post()
  select(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: ConfigureProviderDto) {
    return this.providers.select(ctx, org, body);
  }
}
