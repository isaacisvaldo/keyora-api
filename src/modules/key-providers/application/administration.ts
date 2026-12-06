import { missing, invalid, RequestContext } from '../../../shared/domain/model';
import { Audit } from '../../audit/application/use-cases/audit';
import { Authorization } from '../../policies/application/use-cases/authorization';
import { ProviderRegistry } from './ports/key-management-provider';

interface ProviderConfig {
  id: string;
  kind: string;
  key_ref: string;
  status: string;
  created_at: Date;
}

export class KeyProviderAdmin {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly registry: ProviderRegistry,
  ) {}

  list(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'providers.read', async (db) => {
      await this.auth.require(db, ctx, org, 'keys.manage');
      return db.list<ProviderConfig>('key_providers', {});
    });
  }

  select(
    ctx: RequestContext,
    org: string,
    input: { kind: 'aws-kms' | 'local' | 'openbao'; keyRef: string; makeDefault?: boolean },
  ) {
    return this.auth.run(ctx, org, 'providers.configure', async (db) => {
      await this.auth.require(db, ctx, org, 'keys.manage');
      if (!this.registry.canConfigure(input.kind, input.keyRef)) throw invalid('KEY_PROVIDER_NOT_ALLOWED');
      await this.registry.get(input.kind).validateProvider(input.keyRef);
      const filter = { kind: input.kind, key_ref: input.keyRef };
      const row =
        (await db.one<ProviderConfig>('key_providers', filter)) ??
        (await db.insert<ProviderConfig>('key_providers', filter));
      if (input.makeDefault) {
        const settings = await db.one<{ id: string }>('organization_settings', {});
        if (!settings) throw missing();
        await db.update('organization_settings', { id: settings.id }, { default_provider_id: row.id });
      }
      await this.audit.record(db, ctx, 'providers.configure', { organizationId: org, resourceId: row.id });
      return row;
    });
  }
}
