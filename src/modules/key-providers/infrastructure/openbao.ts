import { unavailable } from '../../../shared/domain/model';
import { aad } from '../../encryption/domain/envelope';
import { KeyContext, KeyManagementProvider, WrappedKey } from '../application/ports/key-management-provider';

export class OpenBaoProvider implements KeyManagementProvider {
  private readonly origin: string;
  constructor(
    endpoint: string,
    private readonly token: () => string,
    private readonly mount = 'transit',
  ) {
    if (process.env.NODE_ENV === 'production') throw unavailable('OPENBAO_PRODUCTION_DISABLED');
    const url = new URL(endpoint);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      !/^[a-zA-Z0-9_-]+$/.test(mount)
    )
      throw unavailable('OPENBAO_CONFIGURATION_INVALID');
    this.origin = url.origin;
  }

  private context(ctx: KeyContext) {
    return aad([
      'keyora:bao:v1',
      ctx.organizationId,
      ctx.projectId,
      ctx.environmentId,
      ctx.keyId,
      ctx.version,
    ]).toString('base64');
  }

  private async call<T>(operation: string, ref: string, body?: Record<string, unknown>): Promise<T> {
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(ref)) throw unavailable('OPENBAO_INVALID_KEY_REF');
    try {
      const response = await fetch(`${this.origin}/v1/${this.mount}/${operation}/${ref}`, {
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        headers: { 'x-vault-token': this.token(), 'content-type': 'application/json' },
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw unavailable('KEY_PROVIDER_UNAVAILABLE');
      }
      return ((await response.json()) as { data: T }).data;
    } catch {
      throw unavailable('KEY_PROVIDER_UNAVAILABLE');
    }
  }

  private wrap(ref: string, ciphertext?: string): WrappedKey {
    if (!ciphertext || !/^vault:v\d+:[a-zA-Z0-9+/=]+$/.test(ciphertext))
      throw unavailable('INVALID_KEY_RESPONSE');
    return { keyRef: ref, ciphertext: Buffer.from(ciphertext, 'utf8') };
  }

  async generateDataKey(ref: string, ctx: KeyContext) {
    const data = await this.call<{ ciphertext?: string }>('datakey/wrapped', ref, {
      bits: 256,
      context: this.context(ctx),
    });
    return this.wrap(ref, data.ciphertext);
  }

  async decryptDataKey(key: WrappedKey, ctx: KeyContext) {
    const data = await this.call<{ plaintext?: string }>('decrypt', key.keyRef, {
      ciphertext: key.ciphertext.toString('utf8'),
      context: this.context(ctx),
    });
    if (!data.plaintext || !/^[A-Za-z0-9+/]{43}=$/.test(data.plaintext))
      throw unavailable('INVALID_KEY_RESPONSE');
    const plaintext = Buffer.from(data.plaintext, 'base64');
    if (plaintext.length === 32) return plaintext;
    plaintext.fill(0);
    throw unavailable('INVALID_KEY_RESPONSE');
  }

  async reEncryptDataKey(key: WrappedKey, target: string, ctx: KeyContext) {
    const context = this.context(ctx);
    if (key.keyRef === target) {
      const data = await this.call<{ ciphertext?: string }>('rewrap', target, {
        ciphertext: key.ciphertext.toString('utf8'),
        context,
      });
      return this.wrap(target, data.ciphertext);
    }
    const dek = await this.decryptDataKey(key, ctx);
    try {
      const data = await this.call<{ ciphertext?: string }>('encrypt', target, {
        plaintext: dek.toString('base64'),
        context,
      });
      return this.wrap(target, data.ciphertext);
    } finally {
      dek.fill(0);
    }
  }

  async getKeyMetadata(keyRef: string) {
    const meta = await this.call<{
      derived?: boolean;
      type?: string;
      convergent_encryption?: boolean;
      supports_encryption?: boolean;
      supports_decryption?: boolean;
    }>('keys', keyRef);
    return {
      keyRef,
      enabled:
        meta.derived === true &&
        meta.convergent_encryption === false &&
        meta.type === 'aes256-gcm96' &&
        meta.supports_encryption === true &&
        meta.supports_decryption === true,
    };
  }

  async validateProvider(keyRef: string) {
    if (!(await this.getKeyMetadata(keyRef)).enabled) throw unavailable('KEY_PROVIDER_UNAVAILABLE');
  }

  async healthCheck(keyRef: string) {
    try {
      await this.validateProvider(keyRef);
      return true;
    } catch {
      return false;
    }
  }
}
