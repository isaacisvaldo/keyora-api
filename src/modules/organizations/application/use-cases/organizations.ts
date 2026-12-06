import { ProviderRegistry } from '../../../key-providers/application/ports/key-management-provider';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';
import { UnitOfWork } from '../../../../shared/application/ports/persistence';
import { Organization } from '../../../../shared/application/resources';
import { conflict, denied, missing, RequestContext } from '../../../../shared/domain/model';

export class Organizations {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly providers: ProviderRegistry,
    private readonly registration: boolean,
  ) {}

  list(ctx: RequestContext) {
    if (ctx.actor?.type === 'MACHINE') {
      return this.uow.global((db) =>
        db.list<Organization>('organizations', { id: ctx.actor!.organizationId, status: 'ACTIVE' }),
      );
    }
    return this.uow.global((db) =>
      db.query<Organization>(
        `
      SELECT o.* FROM organizations o JOIN organization_members m ON m.organization_id = o.id
      WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND o.status = 'ACTIVE' ORDER BY o.slug LIMIT 100`,
        [ctx.actor!.id],
      ),
    );
  }

  create(ctx: RequestContext, input: { slug: string; name: string }) {
    if (ctx.actor?.type !== 'USER' || (!ctx.actor.platformAdmin && !this.registration)) throw denied();
    const { kind, keyRef } = this.providers.defaultKey();
    return this.uow.global(async (db) => {
      const org = await db.insert<Organization>('organizations', input);
      const provider = await db.insert<{ id: string }>('key_providers', {
        organization_id: org.id,
        kind,
        key_ref: keyRef,
      });
      await db.insert('organization_settings', { organization_id: org.id, default_provider_id: provider.id });
      await db.insert('organization_members', {
        organization_id: org.id,
        user_id: ctx.actor!.id,
        role_code: 'ORGANIZATION_OWNER',
      });
      await this.audit.record(db, ctx, 'organizations.create', {
        organizationId: org.id,
        resourceId: org.id,
      });
      return org;
    });
  }

  get(ctx: RequestContext, id: string) {
    return this.auth.run(ctx, id, 'organizations.read', async (db) => {
      const [org] = await db.query<Organization>('SELECT * FROM organizations WHERE id = $1', [id]);
      if (!org) throw missing();
      return org;
    });
  }

  update(ctx: RequestContext, id: string, input: { name: string; revision?: number }) {
    return this.auth.run(ctx, id, 'organizations.update', async (db) => {
      await this.auth.require(db, ctx, id, 'organizations.manage');
      const [org] = await db.query<Organization>('SELECT * FROM organizations WHERE id = $1', [id]);
      if (input.revision !== undefined && org.revision !== input.revision) {
        throw conflict('STALE_REVISION');
      }
      const [result] = await db.query<Organization>(
        `WITH updated AS (
        UPDATE organizations SET name = $2, revision = revision + 1, updated_at = now() WHERE id = $1 RETURNING *
      ) SELECT * FROM updated`,
        [id, input.name],
      );
      await this.audit.record(db, ctx, 'organizations.update', { organizationId: id, resourceId: id });
      return result;
    });
  }
}
