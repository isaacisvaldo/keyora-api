import { Module } from '@nestjs/common';
import { RolesController } from './presentation/http/roles.controller';

@Module({ controllers: [RolesController] })
export class RolesModule {}
