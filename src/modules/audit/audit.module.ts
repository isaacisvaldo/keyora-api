import { Module } from '@nestjs/common';
import { AuditController } from './presentation/http/audit.controller';

@Module({ controllers: [AuditController] })
export class AuditModule {}
