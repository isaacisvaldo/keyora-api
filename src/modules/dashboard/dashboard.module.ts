import { Module } from '@nestjs/common';
import { DashboardController } from './presentation/http/dashboard.controller';

@Module({ controllers: [DashboardController] })
export class DashboardModule {}
