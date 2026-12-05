import { Module } from '@nestjs/common';
import { OrganizationsController } from './presentation/http/organizations.controller';

@Module({ controllers: [OrganizationsController] })
export class OrganizationsModule {}
