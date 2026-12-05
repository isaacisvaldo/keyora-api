import { Module } from '@nestjs/common';
import { PoliciesController } from './presentation/http/policies.controller';

@Module({ controllers: [PoliciesController] })
export class PoliciesModule {}
