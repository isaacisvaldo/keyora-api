import { Module } from '@nestjs/common';
import { AccessController } from './presentation/http/access.controller';

@Module({ controllers: [AccessController] })
export class AccessRequestsModule {}
