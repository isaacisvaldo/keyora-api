import { Module } from '@nestjs/common';
import { EnvironmentsController } from './presentation/http/environments.controller';

@Module({ controllers: [EnvironmentsController] })
export class EnvironmentsModule {}
