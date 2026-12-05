import { Module } from '@nestjs/common';
import { SessionsController } from './presentation/http/sessions.controller';

@Module({ controllers: [SessionsController] })
export class SessionsModule {}
