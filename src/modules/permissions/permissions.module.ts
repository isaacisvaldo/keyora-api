import { Module } from '@nestjs/common';
import { PermissionsController } from './presentation/http/permissions.controller';

@Module({ controllers: [PermissionsController] })
export class PermissionsModule {}
