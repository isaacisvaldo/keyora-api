import { Module } from '@nestjs/common';
import { ProjectsController } from './presentation/http/projects.controller';

@Module({ controllers: [ProjectsController] })
export class ProjectsModule {}
