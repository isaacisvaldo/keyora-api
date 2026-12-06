import { Module } from '@nestjs/common';
import { EnvelopeEncryption } from './domain/envelope';

@Module({ providers: [EnvelopeEncryption], exports: [EnvelopeEncryption] })
export class EncryptionModule {}
