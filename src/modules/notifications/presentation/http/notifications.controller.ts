import { Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { type RequestContext } from '../../../../shared/domain/model';
import { Context, Tenant, uuid } from '../../../../shared/presentation/http/decorators';
import { Overview } from '../../../dashboard/application/use-cases/overview';

@ApiTags('Notifications')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller()
export class NotificationsController {
  constructor(private readonly overview: Overview) {}

  @Get('notifications')
  notifications(@Context() ctx: RequestContext, @Tenant() org: string) {
    return this.overview.notifications(ctx, org);
  }

  @Patch('notifications/:id/read')
  markRead(@Context() ctx: RequestContext, @Tenant() org: string, @Param('id', uuid) id: string) {
    return this.overview.notifications(ctx, org, id);
  }
}
