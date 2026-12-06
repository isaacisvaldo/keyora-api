import { randomUUID } from 'node:crypto';
import { Repository, UnitOfWork } from '../../../../shared/application/ports/persistence';
import {
  Environment,
  RecordBase,
  requireEnvironment,
  scopeOf,
} from '../../../../shared/application/resources';
import { conflict, missing, RequestContext, unavailable } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Encrypted, EnvelopeEncryption, aad } from '../../../encryption/domain/envelope';
import {
  KeyContext,
  ProviderRegistry,
} from '../../../key-providers/application/ports/key-management-provider';
import { Authorization } from '../../../policies/application/use-cases/authorization';

interface EncryptionKey extends RecordBase {
  environment_id: string;
}
interface Provider {
  id: string;
  kind: string;
  key_ref: string;
}
export interface KeyVersion extends RecordBase {
  key_id: string;
  environment_id: string;
  provider_id: string;
  number: number;
  key_ref: string;
  wrapped_dek: Buffer;
  status: string;
  write_count: number;
}
export interface SecretVersion extends RecordBase, Encrypted {
  environment_id: string;
  secret_id: string;
  number: number;
  key_version_id: string;
}
interface RotationJob extends RecordBase {
  key_id: string;
  target_version: number;
  status: string;
  processed: number;
  reason_code: string | null;
}

const MAX_WRITES = 1048576;
const publicVersion = (row: KeyVersion) => ({
  id: row.id,
  version: row.number,
  status: row.status,
  createdAt: row.created_at,
  usage: row.write_count,
});

export class Keys {
  constructor(
    private readonly providers: ProviderRegistry,
    private readonly uow: UnitOfWork,
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly cipher = new EnvelopeEncryption(),
  ) {}

  private keyContext(env: Environment, keyId: string, number: number): KeyContext {
    return {
      organizationId: env.organization_id,
      projectId: env.project_id,
      environmentId: env.id,
      keyId,
      version: String(number),
    };
  }

  private context(env: Environment, secretId: string, version: number, dek: KeyVersion) {
    return aad([
      'keyora:secret:v1',
      env.organization_id,
      env.project_id,
      env.id,
      secretId,
      version,
      dek.key_id,
      dek.number,
    ]);
  }

  private async config(db: Repository): Promise<Provider> {
    const settings = await db.one<{ default_provider_id: string }>('organization_settings', {});
    const config =
      settings &&
      (await db.one<Provider>('key_providers', { id: settings.default_provider_id, status: 'ACTIVE' }));
    if (!config) throw unavailable('KEY_PROVIDER_NOT_CONFIGURED');
    return config;
  }

  private async createVersion(db: Repository, env: Environment, keyId: string, number: number) {
    const config = await this.config(db);
    await this.providers.get(config.kind).validateProvider(config.key_ref);
    const provider = this.providers.get(config.kind);
    const wrapped = await provider.generateDataKey(config.key_ref, this.keyContext(env, keyId, number));
    return db.insert<KeyVersion>('encryption_key_versions', {
      key_id: keyId,
      environment_id: env.id,
      number,
      provider_id: config.id,
      key_ref: wrapped.keyRef,
      wrapped_dek: wrapped.ciphertext,
      status: 'ACTIVE',
    });
  }

  async initialize(db: Repository, ctx: RequestContext, env: Environment) {
    const key = await db.insert<EncryptionKey>('encryption_keys', { environment_id: env.id });
    const version = await this.createVersion(db, env, key.id, 1);
    await this.audit.record(db, ctx, 'keys.generate', {
      organizationId: env.organization_id,
      scope: scopeOf(env),
      resourceId: key.id,
    });
    return { id: key.id, environmentId: env.id, activeVersion: publicVersion(version) };
  }

  private async active(db: Repository, env: Environment): Promise<KeyVersion> {
    const version = await db.one<KeyVersion>('encryption_key_versions', {
      environment_id: env.id,
      status: 'ACTIVE',
    });
    if (!version) throw unavailable('ACTIVE_KEY_NOT_FOUND');
    return version;
  }

  private async unwrap(db: Repository, env: Environment, key: KeyVersion): Promise<Buffer> {
    const config = await db.one<Provider>('key_providers', { id: key.provider_id });
    if (!config) throw unavailable('KEY_PROVIDER_NOT_CONFIGURED');
    return this.providers
      .get(config.kind)
      .decryptDataKey(
        { ciphertext: key.wrapped_dek, keyRef: key.key_ref },
        this.keyContext(env, key.key_id, key.number),
      );
  }

  async encrypt(db: Repository, env: Environment, secretId: string, number: number, value: Buffer) {
    const dek = await this.active(db, env);
    if (dek.write_count >= MAX_WRITES) throw conflict('DEK_ROTATION_REQUIRED');
    const nonce = await db.nonce();
    const material = await this.unwrap(db, env, dek);
    try {
      const encrypted = this.cipher.seal(material, nonce, value, this.context(env, secretId, number, dek));
      await db.update('encryption_key_versions', { id: dek.id }, { write_count: dek.write_count + 1 });
      return { ...encrypted, key_version_id: dek.id };
    } finally {
      material.fill(0);
    }
  }

  async decrypt(db: Repository, env: Environment, row: SecretVersion): Promise<Buffer> {
    const dek = await db.one<KeyVersion>('encryption_key_versions', {
      id: row.key_version_id,
      environment_id: env.id,
    });
    if (!dek) throw unavailable('KEY_VERSION_NOT_FOUND');
    const material = await this.unwrap(db, env, dek);
    try {
      return this.cipher.open(material, row, this.context(env, row.secret_id, row.number, dek));
    } finally {
      material.fill(0);
    }
  }

  list(ctx: RequestContext, org: string, environmentId: string, create = false) {
    return this.auth.run(ctx, org, 'keys.list', async (db) => {
      const env = await requireEnvironment(db, { id: environmentId });
      await this.auth.require(db, ctx, org, 'keys.manage', scopeOf(env));
      const key = await db.one<EncryptionKey>('encryption_keys', { environment_id: env.id });
      if (key)
        return [{ id: key.id, environmentId, activeVersion: publicVersion(await this.active(db, env)) }];
      if (create) return [await this.initialize(db, ctx, env)];
      return [];
    });
  }

  versions(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'keys.versions.read', async (db) => {
      const key = await db.one<EncryptionKey>('encryption_keys', { id });
      if (!key) throw missing();
      const env = await requireEnvironment(db, { id: key.environment_id });
      await this.auth.require(db, ctx, org, 'keys.manage', scopeOf(env));
      return (
        await db.list<KeyVersion>(
          'encryption_key_versions',
          { key_id: key.id },
          { order: 'number', descending: true },
        )
      ).map(publicVersion);
    });
  }

  async start(db: Repository, ctx: RequestContext, env: Environment, id: string): Promise<RotationJob> {
    const [existing] = await db.query<RotationJob>(
      `SELECT * FROM rotation_jobs WHERE organization_id = $1 AND key_id = $2
      AND status IN ('PENDING','RUNNING','FAILED')`,
      [env.organization_id, id],
    );
    if (existing) {
      if (existing.status === 'FAILED') {
        return (await db.update<RotationJob>(
          'rotation_jobs',
          { id: existing.id },
          { status: 'PENDING', reason_code: null },
        ))!;
      }
      return existing;
    }
    const previous = await this.active(db, env);
    await db.update('encryption_key_versions', { id: previous.id }, { status: 'MIGRATING' });
    const version = await this.createVersion(db, env, id, previous.number + 1);
    const job = await db.insert<RotationJob>('rotation_jobs', { key_id: id, target_version: version.number });
    await this.audit.record(db, ctx, 'keys.rotate', {
      organizationId: env.organization_id,
      scope: scopeOf(env),
      resourceId: id,
    });
    return job;
  }

  async recover(db: Repository, environment: Environment, id: string): Promise<void> {
    await db.query(
      `UPDATE rotation_jobs SET status = 'SUPERSEDED', reason_code = 'RECOVERY_REKEY',
      updated_at = now(), revision = revision + 1 WHERE organization_id = $1 AND key_id = $2
      AND status IN ('PENDING','RUNNING','FAILED')`,
      [environment.organization_id, id],
    );
    await this.start(db, { requestId: randomUUID(), system: true }, environment, id);
  }

  rotate(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'keys.rotate', async (db) => {
      const key = await db.one<EncryptionKey>('encryption_keys', { id });
      if (!key) throw missing();
      const env = await requireEnvironment(db, { id: key.environment_id });
      await this.auth.require(db, ctx, org, 'keys.rotate', scopeOf(env));
      return this.start(db, ctx, env, id);
    });
  }

  rewrap(ctx: RequestContext, org: string, id: string, afterVersion: number) {
    return this.auth.run(ctx, org, 'keys.kek.rewrap', async (db) => {
      const key = await db.one<EncryptionKey>('encryption_keys', { id });
      if (!key) throw missing();
      const env = await requireEnvironment(db, { id: key.environment_id });
      await this.auth.require(db, ctx, org, 'keys.manage', scopeOf(env));
      const target = await this.config(db);
      const provider = this.providers.get(target.kind);
      await provider.validateProvider(target.key_ref);
      const rows = await db.query<KeyVersion & { kind: string }>(
        `
        SELECT v.*, p.kind FROM encryption_key_versions v JOIN key_providers p
        ON p.organization_id = v.organization_id AND p.id = v.provider_id
        WHERE v.organization_id = $1 AND v.key_id = $2 AND v.number > $3 ORDER BY v.number LIMIT 6`,
        [org, id, afterVersion],
      );
      for (const version of rows.slice(0, 5)) {
        if (version.kind !== target.kind) throw conflict('CROSS_PROVIDER_REWRAP_UNAVAILABLE');
        const context = this.keyContext(env, id, version.number);
        const wrapped = await provider.reEncryptDataKey(
          { keyRef: version.key_ref, ciphertext: version.wrapped_dek },
          target.key_ref,
          context,
        );
        await db.update(
          'encryption_key_versions',
          { id: version.id },
          {
            provider_id: target.id,
            key_ref: wrapped.keyRef,
            wrapped_dek: wrapped.ciphertext,
          },
        );
      }
      await this.audit.record(db, ctx, 'keys.kek.rewrap', {
        organizationId: org,
        scope: scopeOf(env),
        resourceId: id,
      });
      return {
        processed: Math.min(rows.length, 5),
        nextAfterVersion: rows.length > 5 ? rows[4].number : null,
      };
    });
  }

  job(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'keys.rotation.read', async (db) => {
      const job = await db.one<RotationJob>('rotation_jobs', { id });
      const key = job && (await db.one<EncryptionKey>('encryption_keys', { id: job.key_id }));
      if (!job || !key) throw missing();
      const env = await requireEnvironment(db, { id: key.environment_id });
      await this.auth.require(db, ctx, org, 'keys.manage', scopeOf(env));
      return job;
    });
  }

  async migrateBatch(org: string, jobId: string): Promise<boolean> {
    return this.uow.tenant(org, async (db) => {
      const job = await db.one<RotationJob>('rotation_jobs', { id: jobId });
      if (!job || !['PENDING', 'RUNNING'].includes(job.status)) return true;
      const key = await db.one<EncryptionKey>('encryption_keys', { id: job.key_id });
      if (!key) throw missing();
      // Soft-deleted environments still have historical ciphertexts to preserve.
      const env = await db.one<Environment>('environments', { id: key.environment_id });
      if (!env) throw missing();
      const target = await this.active(db, env);
      if (target.number !== job.target_version) throw conflict('ROTATION_TARGET_CHANGED');
      const rows = await db.query<SecretVersion>(
        `SELECT v.* FROM secret_versions v
        JOIN encryption_key_versions k ON k.organization_id = v.organization_id AND k.id = v.key_version_id
        WHERE v.organization_id = $1 AND k.key_id = $2 AND v.key_version_id <> $3 ORDER BY v.id LIMIT 10`,
        [org, key.id, target.id],
      );
      if (!rows.length) {
        for (const old of await db.list<KeyVersion>(
          'encryption_key_versions',
          { key_id: key.id, status: 'MIGRATING' },
          { limit: 5000 },
        )) {
          await db.update('encryption_key_versions', { id: old.id }, { status: 'RETIRED' });
        }
        await db.update('rotation_jobs', { id: job.id }, { status: 'COMPLETED', reason_code: null });
        await this.audit.record(db, { requestId: randomUUID(), system: true }, 'keys.rotation.completed', {
          organizationId: org,
          scope: scopeOf(env),
          resourceId: key.id,
        });
        return true;
      }
      for (const row of rows) {
        const value = await this.decrypt(db, env, row);
        try {
          const encrypted = await this.encrypt(db, env, row.secret_id, row.number, value);
          const verified = await this.decrypt(db, env, { ...row, ...encrypted });
          try {
            if (!verified.equals(value)) throw unavailable('REENCRYPTION_INTEGRITY_FAILURE');
          } finally {
            verified.fill(0);
          }
          await db.update('secret_versions', { id: row.id, key_version_id: row.key_version_id }, encrypted);
        } finally {
          value.fill(0);
        }
      }
      await db.update(
        'rotation_jobs',
        { id: job.id },
        { status: 'RUNNING', processed: job.processed + rows.length },
      );
      return false;
    });
  }
}
