import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { permissions, roles, type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { IntegrationDto, SettingsDto } from '../../../../shared/presentation/http/dto';
import { Overview } from '../../application/use-cases/overview';

@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class OverviewController {
  constructor(private readonly overview: Overview) {}
  @ApiTags('Audit') @Get('audit-logs')
  audit(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.logs(ctx, org); }
  @ApiTags('Security') @Get('security/events')
  security(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.logs(ctx, org, true); }
  @ApiTags('Dashboard') @Get('dashboard/activity')
  activity(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.logs(ctx, org); }
  @ApiTags('Dashboard') @Get('dashboard/summary')
  summary(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.summary(ctx, org); }
  @ApiTags('Notifications') @Get('notifications')
  notifications(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.notifications(ctx, org); }
  @ApiTags('Notifications') @Patch('notifications/:id/read')
  markRead(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.overview.notifications(ctx, org, id);
  }
  @ApiTags('Integrations') @Get('integrations')
  integrations(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.integrations(ctx, org); }
  @ApiTags('Integrations') @Post('integrations')
  addIntegration(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: IntegrationDto) {
    return this.overview.integrations(ctx, org, body);
  }
  @ApiTags('Settings') @Get('settings')
  settings(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.settings(ctx, org); }
  @ApiTags('Settings') @Patch('settings')
  updateSettings(@Context() ctx: RequestContext, @Tenant() org: string, @Body() body: SettingsDto) {
    return this.overview.settings(ctx, org, body.rotationDays);
  }
  @ApiTags('Key Providers') @Get('key-providers')
  providers(@Context() ctx: RequestContext, @Tenant() org: string) { return this.overview.providers(ctx, org); }
}

@ApiBearerAuth()
@Controller()
export class RoleCatalogController {
  @ApiTags('Roles') @Get('roles')
  roles() { return Object.entries(roles).map(([code, grants]) => ({ code, permissions: grants })); }
  @ApiTags('Permissions') @Get('permissions')
  permissions() { return permissions; }
}
