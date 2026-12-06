import { Module } from '@nestjs/common';
import { ServiceAccountsController } from './presentation/http/service-accounts.controller';

@Module({ controllers: [ServiceAccountsController] })
export class ServiceAccountsModule {}
