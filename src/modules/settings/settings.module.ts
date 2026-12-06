import { Module } from '@nestjs/common';
import { SettingsController } from './presentation/http/settings.controller';

@Module({ controllers: [SettingsController] })
export class SettingsModule {}
