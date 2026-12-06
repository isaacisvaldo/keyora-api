import { Module } from '@nestjs/common';
import { SecurityController } from './presentation/http/security.controller';

@Module({ controllers: [SecurityController] })
export class SecurityModule {}
