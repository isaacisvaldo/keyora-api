import { createCipheriv, createDecipheriv } from 'node:crypto';
import { unavailable } from '../../../shared/domain/model';

export interface Encrypted {
  ciphertext: Buffer;
  iv: Buffer;
  auth_tag: Buffer;
  algorithm_version: number;
}

export function aad(parts: readonly (string | number)[]): Buffer {
  return Buffer.from(JSON.stringify(parts), 'utf8');
}

export function seal(key: Buffer, iv: Buffer, value: Buffer, context: Buffer): Encrypted {
  if (key.length !== 32 || iv.length !== 12) throw unavailable('INVALID_CRYPTO_PARAMETERS');
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(context);
  return {
    ciphertext: Buffer.concat([cipher.update(value), cipher.final()]),
    iv,
    auth_tag: cipher.getAuthTag(),
    algorithm_version: 1,
  };
}

export function open(key: Buffer, envelope: Encrypted, context: Buffer): Buffer {
  if (
    key.length !== 32 ||
    envelope.algorithm_version !== 1 ||
    envelope.iv.length !== 12 ||
    envelope.auth_tag.length !== 16
  ) {
    throw unavailable('INVALID_CRYPTO_PARAMETERS');
  }
  let partial: Buffer | undefined;
  let last: Buffer | undefined;
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, envelope.iv, { authTagLength: 16 });
    cipher.setAAD(context);
    cipher.setAuthTag(envelope.auth_tag);
    partial = cipher.update(envelope.ciphertext);
    last = cipher.final();
    return Buffer.concat([partial, last]);
  } catch {
    throw unavailable('CIPHERTEXT_INTEGRITY_FAILURE');
  } finally {
    partial?.fill(0);
    last?.fill(0);
  }
}

export class EnvelopeEncryption {
  seal = seal;
  open = open;
}
