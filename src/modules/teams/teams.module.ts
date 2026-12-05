import { Module } from '@nestjs/common';
import { TeamsController } from './presentation/http/teams.controller';

@Module({ controllers: [TeamsController] })
export class TeamsModule {}
