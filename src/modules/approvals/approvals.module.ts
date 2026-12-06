import { Module } from '@nestjs/common';
import { ApprovalsController } from './presentation/http/approvals.controller';

@Module({ controllers: [ApprovalsController] })
export class ApprovalsModule {}
