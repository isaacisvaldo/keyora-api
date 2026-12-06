import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { roles } from '../../../../shared/domain/model';

@ApiTags('Roles')
@ApiBearerAuth()
@Controller()
export class RolesController {
  @Get('roles')
  roles() {
    return Object.entries(roles).map(([code, grants]) => ({ code, permissions: grants }));
  }
}
