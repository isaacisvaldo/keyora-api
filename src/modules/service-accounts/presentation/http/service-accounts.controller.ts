import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { RequestContext } from '../../../../shared/domain/model';
import { Context, Public } from '../../../../shared/presentation/http/decorators';
import { ServiceAccountDto } from '../../../../shared/presentation/http/dto';
import { Auth } from '../../../auth/application/use-cases/auth';

@ApiTags('Service Accounts')
@Controller('auth')
export class ServiceAccountsController {
  constructor(private readonly auth: Auth) {}

  @Public()
  @Post('service-account')
  @HttpCode(200)
  service(@Context() ctx: RequestContext, @Body() body: ServiceAccountDto) {
    return this.auth.serviceAccount(ctx, body.organizationId, body.credential);
  }
}
