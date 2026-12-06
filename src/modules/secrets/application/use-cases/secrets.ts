import { Repository } from '../../../../shared/application/ports/persistence';
import {
  Environment,
  requireEnvironment,
  requireSecret,
  revise,
  scopeOf,
  Secret,
  secretView,
} from '../../../../shared/application/resources';
import { conflict, expired, missing, RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Keys, SecretVersion } from '../../../key-management/application/use-cases/keys';
import { Authorization } from '../../../policies/application/use-cases/authorization';
import { parseImport, validateValue } from '../../domain/import';

interface NewSecret {
  name: string;
  value: string;
  tags?: string[];
  expiresAt?: string | null;
}
interface ChangeSecret {
  revision?: number;
  value?: string;
  tags?: string[];
  expiresAt?: string | null;
  disabled?: boolean;
}
export const versionView = (row: SecretVersion) => ({
  id: row.id,
  version: row.number,
  keyVersionId: row.key_version_id,
  algorithmVersion: row.algorithm_version,
  createdAt: row.created_at,
});

export class Secrets {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly keys: Keys,
  ) {}

  async current(db: Repository, secret: Secret): Promise<SecretVersion> {
    const row = await db.one<SecretVersion>('secret_versions', {
      secret_id: secret.id,
      number: secret.current_version,
    });
    if (!row) throw missing();
    return row;
  }

  async configChanged(db: Repository, env: Environment) {
    await db.update('environments', { id: env.id }, { configuration_version: env.configuration_version + 1 });
  }

  async writeVersion(db: Repository, env: Environment, secret: Secret, number: number, value: Buffer) {
    const [capacity] = await db.query(
      `WITH incremented AS (
      UPDATE environments SET secret_version_count = secret_version_count + 1
      WHERE organization_id = $1 AND id = $2 AND secret_version_count < 100000 RETURNING id
    ) SELECT id FROM incremented`,
      [env.organization_id, env.id],
    );
    if (!capacity) throw conflict('ENVIRONMENT_VERSION_CAPACITY_REACHED');
    const encrypted = await this.keys.encrypt(db, env, secret.id, number, value);
    return db.insert<SecretVersion>('secret_versions', {
      ...encrypted,
      environment_id: env.id,
      secret_id: secret.id,
      number,
    });
  }

  async insert(db: Repository, env: Environment, input: NewSecret) {
    validateValue(input.value);
    const secret = await db.insert<Secret>('secrets', {
      environment_id: env.id,
      name: input.name,
      tags: JSON.stringify(input.tags ?? []),
      expires_at: input.expiresAt ? new Date(input.expiresAt) : null,
    });
    const value = Buffer.from(input.value);
    try {
      await this.writeVersion(db, env, secret, 1, value);
    } finally {
      value.fill(0);
    }
    return secret;
  }

  list(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'secrets.metadata.read', async (db) => {
      const env = await requireEnvironment(db, { id });
      await this.auth.require(db, ctx, org, 'secrets.metadata.read', scopeOf(env));
      const results = [];
      for (const secret of await db.list<Secret>(
        'secrets',
        { environment_id: env.id, deleted_at: null },
        { order: 'name', limit: 5000 },
      )) {
        if (await this.auth.allowed(db, ctx, org, 'secrets.metadata.read', scopeOf(env, secret.id)))
          results.push(secretView(secret));
        if (results.length === 100) break;
      }
      await this.audit.record(db, ctx, 'secrets.metadata.read', { organizationId: org, scope: scopeOf(env) });
      return results;
    });
  }

  create(ctx: RequestContext, org: string, id: string, input: NewSecret) {
    return this.auth.run(ctx, org, 'secrets.create', async (db) => {
      const env = await requireEnvironment(db, { id });
      await this.auth.require(db, ctx, org, 'secrets.create', scopeOf(env));
      const secret = await this.insert(db, env, input);
      await this.configChanged(db, env);
      await this.audit.record(db, ctx, 'secrets.create', {
        organizationId: org,
        scope: scopeOf(env, secret.id),
        resourceId: secret.id,
      });
      return secretView(secret);
    });
  }

  change(ctx: RequestContext, org: string, id: string, input: ChangeSecret, remove = false) {
    const action = remove ? 'secrets.delete' : 'secrets.update';
    return this.auth.run(ctx, org, action, async (db) => {
      const { secret, environment: env } = await requireSecret(db, id);
      const scope = scopeOf(env, id);
      await this.auth.require(db, ctx, org, action, scope);
      const fields: Record<string, unknown> = {};
      if (remove) fields.deleted_at = new Date();
      if (input.tags !== undefined) fields.tags = JSON.stringify(input.tags);
      if (input.disabled !== undefined) fields.disabled = input.disabled;
      if (input.expiresAt !== undefined)
        fields.expires_at = input.expiresAt ? new Date(input.expiresAt) : null;
      if (input.value !== undefined) {
        validateValue(input.value);
        fields.current_version = secret.current_version + 1;
        const value = Buffer.from(input.value);
        try {
          await this.writeVersion(db, env, secret, secret.current_version + 1, value);
        } finally {
          value.fill(0);
        }
      }
      const updated = await revise<Secret>(db, 'secrets', secret, input.revision, fields);
      await this.configChanged(db, env);
      await this.audit.record(db, ctx, action, { organizationId: org, scope, resourceId: id });
      return secretView(updated);
    });
  }

  import(
    ctx: RequestContext,
    org: string,
    id: string,
    input: { format: 'env' | 'json'; content: string; strategy?: 'reject' | 'skip' | 'replace' },
  ) {
    return this.auth.run(ctx, org, 'secrets.import', async (db) => {
      const env = await requireEnvironment(db, { id });
      await this.auth.require(db, ctx, org, 'secrets.import', scopeOf(env));
      await this.auth.require(db, ctx, org, 'secrets.create', scopeOf(env));
      const entries = parseImport(input.format, input.content);
      const results = [];
      for (const [name, value] of entries) {
        const existing = await db.one<Secret>('secrets', { environment_id: env.id, name, deleted_at: null });
        if (existing && input.strategy === 'skip') continue;
        let secret: Secret;
        if (existing) {
          if (input.strategy !== 'replace') throw conflict('SECRET_NAME_EXISTS');
          await this.auth.require(db, ctx, org, 'secrets.update', scopeOf(env, existing.id));
          const nextVersion = existing.current_version + 1;
          const plaintext = Buffer.from(value);
          try {
            await this.writeVersion(db, env, existing, nextVersion, plaintext);
          } finally {
            plaintext.fill(0);
          }
          secret = await revise<Secret>(db, 'secrets', existing, existing.revision, { current_version: nextVersion });
        } else {
          secret = await this.insert(db, env, { name, value });
        }
        await this.audit.record(db, ctx, existing ? 'secrets.update' : 'secrets.create', {
          organizationId: org,
          scope: scopeOf(env, secret.id),
          resourceId: secret.id,
        });
        results.push(secretView(secret));
      }
      if (results.length) await this.configChanged(db, env);
      await this.audit.record(db, ctx, 'secrets.import', { organizationId: org, scope: scopeOf(env) });
      return results;
    });
  }

  reveal(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'secrets.value.read', async (db) => {
      const { secret, environment: env } = await requireSecret(db, id);
      const scope = scopeOf(env, id);
      await this.auth.require(db, ctx, org, 'secrets.value.read', scope);
      if (secret.disabled || expired(secret.expires_at)) throw conflict('SECRET_INACTIVE');
      const row = await this.current(db, secret);
      const buffer = await this.keys.decrypt(db, env, row);
      try {
        await this.audit.record(db, ctx, 'secrets.value.read', {
          organizationId: org,
          scope,
          resourceId: id,
        });
        return { id, version: row.number, value: buffer.toString('utf8') };
      } finally {
        buffer.fill(0);
      }
    });
  }
}
