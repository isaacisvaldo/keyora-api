import { Repository } from '../../../../shared/application/ports/persistence';
import {
  requireEnvironment,
  requireSecret,
  revise,
  scopeOf,
  Secret,
  secretView,
} from '../../../../shared/application/resources';
import { conflict, expired, invalid, missing, RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Keys } from '../../../key-management/application/use-cases/keys';
import { Authorization } from '../../../policies/application/use-cases/authorization';
import { Secrets } from './secrets';

export class EnvironmentSecrets {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly keys: Keys,
    private readonly secrets: Secrets,
  ) {}

  compare(ctx: RequestContext, org: string, sourceId: string, targetId: string) {
    if (sourceId === targetId) throw invalid('DIFFERENT_TARGET_REQUIRED');
    return this.auth.run(ctx, org, 'secrets.compare', async (db) => {
      const source = await requireEnvironment(db, { id: sourceId });
      const target = await requireEnvironment(db, { id: targetId, project_id: source.project_id });
      const visible = async (env: typeof source) => {
        await this.auth.require(db, ctx, org, 'secrets.metadata.read', scopeOf(env));
        const rows = await db.list<Secret>(
          'secrets',
          { environment_id: env.id, deleted_at: null },
          { order: 'name', limit: 1001 },
        );
        if (rows.length > 1000) throw conflict('COMPARISON_LIMIT_EXCEEDED');
        const names = new Set<string>();
        for (const row of rows) {
          if (await this.auth.allowed(db, ctx, org, 'secrets.metadata.read', scopeOf(env, row.id)))
            names.add(row.name);
        }
        return names;
      };
      const first = await visible(source);
      const second = await visible(target);
      for (const env of [source, target]) {
        await this.audit.record(db, ctx, 'secrets.compare', {
          organizationId: org,
          scope: scopeOf(env),
          resourceId: env.id,
        });
      }
      return {
        onlyInSource: [...first].filter((name) => !second.has(name)),
        onlyInTarget: [...second].filter((name) => !first.has(name)),
        inBoth: [...first].filter((name) => second.has(name)),
      };
    });
  }

  remove(ctx: RequestContext, org: string, environmentId: string, ids: string[]) {
    return this.auth.run(ctx, org, 'secrets.bulk.delete', async (db) => {
      const env = await requireEnvironment(db, { id: environmentId });
      await this.auth.require(db, ctx, org, 'secrets.delete', scopeOf(env));
      for (const id of ids) {
        const row = await db.one<Secret>('secrets', { id, environment_id: env.id, deleted_at: null });
        if (!row) throw missing();
        const scope = scopeOf(env, id);
        await this.auth.require(db, ctx, org, 'secrets.delete', scope);
        await revise(db, 'secrets', row, undefined, { deleted_at: new Date() });
        await this.audit.record(db, ctx, 'secrets.delete', { organizationId: org, scope, resourceId: id });
      }
      await this.secrets.configChanged(db, env);
      return { deleted: ids.length };
    });
  }

  promote(
    ctx: RequestContext,
    org: string,
    id: string,
    input: { targetEnvironmentId: string; sourceVersion: number; targetRevision?: number },
  ) {
    return this.auth.run(ctx, org, 'secrets.promote', async (db) => {
      const { environment: source, secret } = await requireSecret(db, id);
      const target = await requireEnvironment(db, {
        id: input.targetEnvironmentId,
        project_id: source.project_id,
      });
      if (source.id === target.id) throw invalid('DIFFERENT_TARGET_REQUIRED');
      if (secret.disabled || expired(secret.expires_at)) throw conflict('SECRET_INACTIVE');
      if (secret.current_version !== input.sourceVersion) throw conflict('STALE_SOURCE_VERSION');
      const existing = await db.one<Secret>('secrets', {
        environment_id: target.id,
        name: secret.name,
        deleted_at: null,
      });
      await this.auth.require(db, ctx, org, 'secrets.value.read', scopeOf(source, id));
      await this.auth.require(db, ctx, org, 'secrets.promote', scopeOf(target, existing?.id));
      await this.auth.require(
        db,
        ctx,
        org,
        existing ? 'secrets.update' : 'secrets.create',
        scopeOf(target, existing?.id),
      );
      if (
        (existing && existing.revision !== input.targetRevision) ||
        (!existing && input.targetRevision !== undefined)
      )
        throw conflict('STALE_TARGET_REVISION');
      const ciphertext = await this.secrets.current(db, secret);
      const plaintext = await this.keys.decrypt(db, source, ciphertext);
      try {
        const row = await this.writePromoted(db, target, existing, secret, plaintext);
        await this.secrets.configChanged(db, target);
        await this.audit.record(db, ctx, 'secrets.promote.source', {
          organizationId: org,
          scope: scopeOf(source, id),
          resourceId: id,
        });
        await this.audit.record(db, ctx, 'secrets.promote.target', {
          organizationId: org,
          scope: scopeOf(target, row.id),
          resourceId: row.id,
        });
        return secretView(row);
      } finally {
        plaintext.fill(0);
      }
    });
  }

  private async writePromoted(
    db: Repository,
    target: Awaited<ReturnType<typeof requireEnvironment>>,
    existing: Secret | undefined,
    source: Secret,
    value: Buffer,
  ) {
    const row =
      existing ??
      (await db.insert<Secret>('secrets', {
        name: source.name,
        environment_id: target.id,
        tags: JSON.stringify(source.tags),
        expires_at: source.expires_at,
      }));
    const next = existing ? existing.current_version + 1 : 1;
    await this.secrets.writeVersion(db, target, row, next, value);
    if (!existing) return row;
    return revise<Secret>(db, 'secrets', row, undefined, { current_version: next });
  }
}
