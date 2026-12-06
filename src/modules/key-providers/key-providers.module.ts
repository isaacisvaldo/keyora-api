import { Module } from '@nestjs/common';
import { KeyProvidersController } from './presentation/http/providers.controller';

@Module({ controllers: [KeyProvidersController] })
export class KeyProvidersModule {}
