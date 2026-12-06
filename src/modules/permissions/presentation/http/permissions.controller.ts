import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { permissions } from '../../../../shared/domain/model';

@ApiTags('Permissions')
@ApiBearerAuth()
@Controller()
export class PermissionsController {
  @Get('permissions')
  permissions() {
    return permissions;
  }
}
