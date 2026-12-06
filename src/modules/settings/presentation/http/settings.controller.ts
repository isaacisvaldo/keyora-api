import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant } from '../../../../shared/presentation/http/decorators';
import { SettingsDto } from '../../../../shared/presentation/http/dto';
import { Overview } from '../../../dashboard/application/use-cases/overview';

@ApiTags('Settings')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class SettingsController {
  constructor(private readonly overview: Overview) {}

  @Get('settings')
  settings(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.overview.settings(ctx, org);
  }

  @Patch('settings')
  updateSettings(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: SettingsDto) {
    return this.overview.settings(ctx, org, body.rotationDays);
  }
}
