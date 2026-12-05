import { Module } from '@nestjs/common';
import { OverviewController, RoleCatalogController } from './presentation/http/overview.controller';

@Module({ controllers: [OverviewController, RoleCatalogController] })
export class DashboardModule {}
