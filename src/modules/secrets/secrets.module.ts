import { Module } from '@nestjs/common';
import { SecretsController } from './presentation/http/secrets.controller';

@Module({ controllers: [SecretsController] })
export class SecretsModule {}
