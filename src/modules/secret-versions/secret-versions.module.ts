import { Module } from '@nestjs/common';
import { VersionsController } from './presentation/http/versions.controller';

@Module({ controllers: [VersionsController] })
export class SecretVersionsModule {}
