import { requireSecret, revise, scopeOf, Secret, secretView } from '../../../../shared/application/resources';
import { missing, RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Keys, SecretVersion } from '../../../key-management/application/use-cases/keys';
import { Authorization } from '../../../policies/application/use-cases/authorization';
import { Secrets, versionView } from '../../../secrets/application/use-cases/secrets';

export class SecretVersions {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly secrets: Secrets,
    private readonly keys: Keys,
  ) {}

  list(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'secrets.versions.read', async (db) => {
      const { environment } = await requireSecret(db, id);
      const scope = scopeOf(environment, id);
      await this.auth.require(db, ctx, org, 'secrets.metadata.read', scope);
      await this.audit.record(db, ctx, 'secrets.versions.read', {
        organizationId: org,
        scope,
        resourceId: id,
      });
      return (
        await db.list<SecretVersion>(
          'secret_versions',
          { secret_id: id },
          { order: 'number', descending: true },
        )
      ).map(versionView);
    });
  }

  restore(ctx: RequestContext, org: string, id: string, number: number) {
    return this.auth.run(ctx, org, 'secrets.versions.restore', async (db) => {
      const { environment: env, secret } = await requireSecret(db, id);
      const scope = scopeOf(env, id);
      await this.auth.require(db, ctx, org, 'secrets.versions.restore', scope);
      const version = await db.one<SecretVersion>('secret_versions', { secret_id: id, number });
      if (!version) throw missing();
      const value = await this.keys.decrypt(db, env, version);
      const next = secret.current_version + 1;
      try {
        await this.secrets.writeVersion(db, env, secret, next, value);
      } finally {
        value.fill(0);
      }
      const updated = await revise<Secret>(db, 'secrets', secret, undefined, { current_version: next });
      await this.secrets.configChanged(db, env);
      await this.audit.record(db, ctx, 'secrets.versions.restore', {
        organizationId: org,
        scope,
        resourceId: id,
      });
      return secretView(updated);
    });
  }
}
