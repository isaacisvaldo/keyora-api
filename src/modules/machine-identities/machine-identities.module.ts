import { Module } from '@nestjs/common';
import { MachinesController } from './presentation/http/machines.controller';

@Module({ controllers: [MachinesController] })
export class MachineIdentitiesModule {}
