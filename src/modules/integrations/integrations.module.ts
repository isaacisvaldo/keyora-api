import { Module } from '@nestjs/common';
import { IntegrationsController } from './presentation/http/integrations.controller';

@Module({ controllers: [IntegrationsController] })
export class IntegrationsModule {}
