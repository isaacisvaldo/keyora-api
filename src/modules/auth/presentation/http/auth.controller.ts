import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Public } from '../../../../shared/presentation/http/decorators';
import { DevicePollDto, OidcCompleteDto, OidcStartDto, ProviderDto, RefreshDto, ServiceAccountDto, WorkloadDto } from '../../../../shared/presentation/http/dto';
import { Sessions } from '../../../sessions/application/use-cases/sessions';
import { Auth } from '../../application/use-cases/auth';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: Auth, private readonly sessions: Sessions) {}

  @Public() @Post('oidc/start') @HttpCode(200)
  start(@Body() body: OidcStartDto) { return this.auth.oidc.start(body.providerId, body.codeChallenge); }

  @Public() @Post('oidc/complete') @HttpCode(200)
  complete(@Context() ctx: RequestContext, @Body() body: OidcCompleteDto) { return this.auth.complete(ctx, body); }

  @Public() @Post('device/start') @HttpCode(200)
  device(@Body() body: ProviderDto) { return this.auth.oidc.deviceStart(body.providerId); }

  @Public() @Post('device/poll') @HttpCode(200)
  poll(@Context() ctx: RequestContext, @Body() body: DevicePollDto) { return this.auth.poll(ctx, body.ticket, body.deviceCode); }

  @Public() @Post('workload') @HttpCode(200)
  workload(@Context() ctx: RequestContext, @Body() body: WorkloadDto) { return this.auth.workload(ctx, body); }

  @Public() @Post('service-account') @HttpCode(200)
  service(@Context() ctx: RequestContext, @Body() body: ServiceAccountDto) {
    return this.auth.serviceAccount(ctx, body.organizationId, body.credential);
  }

  @Public() @Post('refresh') @HttpCode(200)
  refresh(@Context() ctx: RequestContext, @Body() body: RefreshDto) { return this.sessions.refresh(ctx, body.refreshToken); }

  @ApiBearerAuth() @Get('me')
  me(@Context() ctx: RequestContext) {
    const actor = ctx.actor!;
    return { id: actor.id, type: actor.type, organizationId: actor.organizationId, sessionId: actor.sessionId, platformAdmin: actor.platformAdmin };
  }

  @ApiBearerAuth() @Post('logout') @HttpCode(204)
  logout(@Context() ctx: RequestContext) { return this.sessions.revoke(ctx, ctx.actor!.sessionId); }
}
