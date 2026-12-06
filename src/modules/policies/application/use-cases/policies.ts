import { isIP } from 'node:net';
import { denied, invalid, missing, Permission, RequestContext, Scope } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { validateScope } from '../../../access-requests/application/use-cases/access-requests';
import { Authorization } from './authorization';

interface Policy extends Scope {
  name: string;
  permission: Permission;
  effect: 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL';
  sourceNetwork?: string;
  startsAt?: string;
  expiresAt?: string;
  userId?: string;
  teamId?: string;
  machineId?: string;
}

function validateNetwork(input: string): void {
  const [address, prefix, extra] = input.split('/');
  const family = isIP(address);
  if (
    extra ||
    !family ||
    (prefix !== undefined && (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (family === 4 ? 32 : 128)))
  ) {
    throw invalid('INVALID_POLICY_NETWORK');
  }
}

export class Policies {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
  ) {}

  list(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'policies.read', async (db) => {
      await this.auth.require(db, ctx, org, 'policies.manage');
      return db.list('access_policies');
    });
  }

  create(ctx: RequestContext, org: string, input: Policy) {
    const scope: Scope = {
      projectId: input.projectId,
      environmentId: input.environmentId,
      secretId: input.secretId,
    };
    return this.auth.run(ctx, org, 'policies.create', async (db) => {
      await this.auth.require(db, ctx, org, 'policies.manage', scope);
      await validateScope(db, scope);
      if ([input.userId, input.teamId, input.machineId].filter(Boolean).length > 1)
        throw invalid('INVALID_POLICY_BINDING');
      if (input.sourceNetwork) validateNetwork(input.sourceNetwork);
      if (input.startsAt && input.expiresAt && new Date(input.startsAt) >= new Date(input.expiresAt))
        throw invalid('INVALID_POLICY_WINDOW');
      if (input.effect === 'ALLOW') {
        if (
          ['policies.manage', 'identities.manage', 'organizations.manage', 'access.approve'].includes(
            input.permission,
          )
        )
          throw denied();
        await this.auth.require(db, ctx, org, input.permission, scope, true);
      }
      const row = await db.insert<{ id: string }>('access_policies', {
        name: input.name,
        permission: input.permission,
        effect: input.effect,
        project_id: scope.projectId ?? null,
        environment_id: scope.environmentId ?? null,
        secret_id: scope.secretId ?? null,
        source_ip: input.sourceNetwork ?? null,
        starts_at: input.startsAt ? new Date(input.startsAt) : null,
        expires_at: input.expiresAt ? new Date(input.expiresAt) : null,
      });
      await db.insert('policy_bindings', {
        policy_id: row.id,
        user_id: input.userId ?? null,
        team_id: input.teamId ?? null,
        machine_id: input.machineId ?? null,
      });
      await this.audit.record(db, ctx, 'policies.create', { organizationId: org, scope, resourceId: row.id });
      return row;
    });
  }

  remove(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'policies.delete', async (db) => {
      const row = await db.one<{
        project_id: string | null;
        environment_id: string | null;
        secret_id: string | null;
      }>('access_policies', { id });
      if (!row) throw missing();
      const scope = {
        projectId: row.project_id ?? undefined,
        environmentId: row.environment_id ?? undefined,
        secretId: row.secret_id ?? undefined,
      };
      await this.auth.require(db, ctx, org, 'policies.manage', scope);
      await db.remove('policy_bindings', { policy_id: id });
      await db.remove('access_policies', { id });
      await this.audit.record(db, ctx, 'policies.delete', { organizationId: org, scope, resourceId: id });
    });
  }
}
