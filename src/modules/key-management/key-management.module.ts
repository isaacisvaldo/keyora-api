import { Module } from '@nestjs/common';
import { KeysController } from './presentation/http/keys.controller';

@Module({ controllers: [KeysController] })
export class KeyManagementModule {}
