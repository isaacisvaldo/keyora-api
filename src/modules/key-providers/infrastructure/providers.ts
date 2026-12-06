import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { OpenBaoProvider } from './openbao';
import { unavailable } from '../../../shared/domain/model';
import { aad, open, seal } from '../../encryption/domain/envelope';
import {
  KeyContext,
  KeyManagementProvider,
  ProviderRegistry,
  WrappedKey,
} from '../application/ports/key-management-provider';

abstract class Provider implements KeyManagementProvider {
  abstract generateDataKey(keyRef: string, context: KeyContext): Promise<WrappedKey>;
  abstract decryptDataKey(key: WrappedKey, context: KeyContext): Promise<Buffer>;
  abstract reEncryptDataKey(key: WrappedKey, target: string, context: KeyContext): Promise<WrappedKey>;
  abstract getKeyMetadata(keyRef: string): Promise<{ keyRef: string; enabled: boolean }>;

  async validateProvider(keyRef: string): Promise<void> {
    if (!(await this.getKeyMetadata(keyRef)).enabled) throw unavailable('KEY_PROVIDER_UNAVAILABLE');
  }

  async healthCheck(keyRef: string): Promise<boolean> {
    try {
      await this.validateProvider(keyRef);
      return true;
    } catch {
      return false;
    }
  }
}

export class LocalDevelopmentProvider extends Provider {
  private readonly master: Buffer;

  constructor(master: Buffer) {
    super();
    if (process.env.NODE_ENV === 'production' || master.length !== 32)
      throw unavailable('LOCAL_PROVIDER_FORBIDDEN');
    this.master = Buffer.from(master);
  }

  private context(keyRef: string, ctx: KeyContext): Buffer {
    return aad([
      'keyora:wrap:v1',
      keyRef,
      ctx.organizationId,
      ctx.projectId,
      ctx.environmentId,
      ctx.keyId,
      ctx.version,
    ]);
  }

  private wrap(keyRef: string, key: Buffer, ctx: KeyContext): WrappedKey {
    const envelope = seal(this.master, randomBytes(12), key, this.context(keyRef, ctx));
    return { keyRef, ciphertext: Buffer.concat([envelope.iv, envelope.auth_tag, envelope.ciphertext]) };
  }

  async generateDataKey(keyRef: string, ctx: KeyContext): Promise<WrappedKey> {
    const key = randomBytes(32);
    try {
      return this.wrap(keyRef, key, ctx);
    } finally {
      key.fill(0);
    }
  }

  async decryptDataKey(wrapped: WrappedKey, ctx: KeyContext): Promise<Buffer> {
    const blob = wrapped.ciphertext;
    return open(
      this.master,
      {
        iv: blob.subarray(0, 12),
        auth_tag: blob.subarray(12, 28),
        ciphertext: blob.subarray(28),
        algorithm_version: 1,
      },
      this.context(wrapped.keyRef, ctx),
    );
  }

  async reEncryptDataKey(key: WrappedKey, target: string, ctx: KeyContext): Promise<WrappedKey> {
    const plaintext = await this.decryptDataKey(key, ctx);
    try {
      return this.wrap(target, plaintext, ctx);
    } finally {
      plaintext.fill(0);
    }
  }

  async getKeyMetadata(keyRef: string) {
    return { keyRef, enabled: keyRef === 'local-development-v1' };
  }
}

type KmsResult = {
  KeyId?: string;
  Plaintext?: Uint8Array;
  CiphertextBlob?: Uint8Array;
  KeyMetadata?: {
    Arn?: string;
    Enabled?: boolean;
    KeyUsage?: string;
    KeySpec?: string;
  };
};
type KmsSdk = Record<string, new (input: Record<string, unknown>) => object> & {
  KMSClient: new (input: Record<string, unknown>) => {
    send(command: object, config: { abortSignal: AbortSignal }): Promise<KmsResult>;
  };
};

export class AwsKmsProvider extends Provider {
  private readonly sdk: KmsSdk;
  private readonly client: InstanceType<KmsSdk['KMSClient']>;

  constructor(region: string) {
    super();
    this.sdk = require('@aws-sdk/client-kms') as KmsSdk;
    this.client = new this.sdk.KMSClient({ region, maxAttempts: 2 });
  }

  private async execute(name: string, input: Record<string, unknown>): Promise<KmsResult> {
    try {
      return await this.client.send(new this.sdk[name](input), { abortSignal: AbortSignal.timeout(5000) });
    } catch {
      throw unavailable('KEY_PROVIDER_UNAVAILABLE');
    }
  }

  async generateDataKey(keyRef: string, ctx: KeyContext): Promise<WrappedKey> {
    const result = await this.execute('GenerateDataKeyCommand', {
      KeyId: keyRef,
      KeySpec: 'AES_256',
      EncryptionContext: { ...ctx },
    });
    try {
      if (result.KeyId !== keyRef || result.Plaintext?.length !== 32 || !result.CiphertextBlob?.length)
        throw unavailable('INVALID_KEY_RESPONSE');
      return { keyRef, ciphertext: Buffer.from(result.CiphertextBlob) };
    } finally {
      result.Plaintext?.fill(0);
    }
  }

  async decryptDataKey(key: WrappedKey, ctx: KeyContext): Promise<Buffer> {
    const result = await this.execute('DecryptCommand', {
      KeyId: key.keyRef,
      CiphertextBlob: key.ciphertext,
      EncryptionContext: { ...ctx },
    });
    try {
      if (result.KeyId !== key.keyRef || result.Plaintext?.length !== 32)
        throw unavailable('INVALID_KEY_RESPONSE');
      return Buffer.from(result.Plaintext);
    } finally {
      result.Plaintext?.fill(0);
    }
  }

  async reEncryptDataKey(key: WrappedKey, target: string, ctx: KeyContext): Promise<WrappedKey> {
    const result = await this.execute('ReEncryptCommand', {
      SourceKeyId: key.keyRef,
      DestinationKeyId: target,
      CiphertextBlob: key.ciphertext,
      SourceEncryptionContext: { ...ctx },
      DestinationEncryptionContext: { ...ctx },
    });
    if (result.KeyId !== target || !result.CiphertextBlob?.length) throw unavailable('INVALID_KEY_RESPONSE');
    return { keyRef: target, ciphertext: Buffer.from(result.CiphertextBlob) };
  }

  async getKeyMetadata(keyRef: string) {
    const { KeyMetadata: metadata } = await this.execute('DescribeKeyCommand', { KeyId: keyRef });
    return {
      keyRef,
      enabled:
        metadata?.Arn === keyRef &&
        metadata.Enabled === true &&
        metadata.KeyUsage === 'ENCRYPT_DECRYPT' &&
        metadata.KeySpec === 'SYMMETRIC_DEFAULT',
    };
  }
}

export class ConfiguredProviders implements ProviderRegistry {
  private readonly providers = new Map<string, KeyManagementProvider>();
  private readonly allowedKeks = new Set<string>();

  constructor(
    private readonly kind: string,
    private readonly keyRef: string,
  ) {
    if (kind === 'aws-kms') {
      const region = process.env.AWS_REGION;
      if (!region || !/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(region))
        throw new Error('Valid AWS_REGION required');
      const allowed = [
        keyRef,
        ...(process.env.KEYORA_KMS_ALLOWED_ARNS ?? '')
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      ];
      if (
        allowed.some(
          (arn) => !new RegExp(`^arn:aws(?:-[a-z]+)*:kms:${region}:[0-9]{12}:key/[a-zA-Z0-9-]+$`).test(arn),
        )
      ) {
        throw new Error('AWS_REGION and a full KEYORA_KMS_KEY_ARN are required');
      }
      this.providers.set(kind, new AwsKmsProvider(region));
      for (const arn of allowed) this.allowedKeks.add(arn);
    } else if (kind === 'local' && process.env.NODE_ENV !== 'production') {
      if (!process.env.KEYORA_LOCAL_MASTER_KEY_FILE)
        throw new Error('KEYORA_LOCAL_MASTER_KEY_FILE is required');
      const master = readFileSync(process.env.KEYORA_LOCAL_MASTER_KEY_FILE);
      try {
        this.providers.set(kind, new LocalDevelopmentProvider(master));
      } finally {
        master.fill(0);
      }
    } else if (kind === 'openbao' && process.env.NODE_ENV !== 'production') {
      const address = process.env.KEYORA_OPENBAO_ADDR;
      const tokenPath = process.env.KEYORA_OPENBAO_TOKEN_FILE;
      if (!address || !tokenPath || !keyRef)
        throw new Error('OpenBao endpoint, key and token mount are required');
      this.providers.set(
        kind,
        new OpenBaoProvider(
          address,
          () => readFileSync(tokenPath, 'utf8').trim(),
          process.env.KEYORA_OPENBAO_MOUNT,
        ),
      );
    } else {
      throw new Error('Selected key provider is unavailable in this deployment');
    }
  }

  defaultKey() {
    return { kind: this.kind, keyRef: this.keyRef };
  }
  canConfigure(kind: string, keyRef: string) {
    return kind === this.kind && (keyRef === this.keyRef || this.allowedKeks.has(keyRef));
  }
  get(kind: string): KeyManagementProvider {
    const provider = this.providers.get(kind);
    if (!provider) throw unavailable('KEY_PROVIDER_UNAVAILABLE');
    return provider;
  }
}
