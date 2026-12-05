import { Module } from '@nestjs/common';
import { RuntimeController } from './presentation/http/runtime.controller';

@Module({ controllers: [RuntimeController] })
export class RuntimeModule {}
