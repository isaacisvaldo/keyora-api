import { Module } from '@nestjs/common';
import { NotificationsController } from './presentation/http/notifications.controller';

@Module({ controllers: [NotificationsController] })
export class NotificationsModule {}
