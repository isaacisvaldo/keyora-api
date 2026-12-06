import { Module } from '@nestjs/common';
import { UsersController } from './presentation/http/users.controller';

@Module({ controllers: [UsersController] })
export class UsersModule {}
