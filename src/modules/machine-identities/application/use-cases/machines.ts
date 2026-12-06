import { Repository } from '../../../../shared/application/ports/persistence';
import {
  RecordBase,
  requireEnvironment,
  requireProject,
  revise,
} from '../../../../shared/application/resources';
import {
  expired,
  invalid,
  missing,
  Permission,
  RequestContext,
  Scope,
} from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';
import { hashToken, token } from '../../../sessions/application/use-cases/sessions';

export const machinePermissions = [
  'projects.read',
  'environments.read',
  'secrets.metadata.read',
  'secrets.runtime.read',
] as const satisfies readonly Permission[];

interface Machine extends RecordBase {
  name: string;
  expires_at: Date;
  issuer: string | null;
  subject: string | null;
  audience: string | null;
  project_id: string | null;
  environment_id: string | null;
  status: string;
  permissions: Permission[];
}
interface NewMachine extends Scope {
  name: string;
  expiresAt: string;
  issuer?: string;
  subject?: string;
  audience?: string;
  permissions: Permission[];
}

export class Machines {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
  ) {}

  private scope(row: Machine): Scope {
    return { projectId: row.project_id ?? undefined, environmentId: row.environment_id ?? undefined };
  }

  private async get(db: Repository, id: string): Promise<Machine> {
    const row = await db.one<Machine>('machine_identities', { id });
    if (!row) throw missing();
    return row;
  }

  private expiry(value: string) {
    const expires = new Date(value);
    if (
      !Number.isFinite(expires.getTime()) ||
      expired(expires) ||
      expires.getTime() > Date.now() + 365 * 86400000
    ) {
      throw invalid('INVALID_MACHINE_EXPIRATION');
    }
    return expires;
  }

  async list(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'identities.read', async (db) => {
      await this.auth.require(db, ctx, org, 'identities.manage');
      return db.list<Machine>('machine_identities');
    });
  }

  create(ctx: RequestContext, org: string, input: NewMachine) {
    return this.auth.run(ctx, org, 'identities.create', async (db) => {
      const scope = { projectId: input.projectId, environmentId: input.environmentId };
      await this.auth.require(db, ctx, org, 'identities.manage', scope);
      const count = [input.issuer, input.subject, input.audience].filter(Boolean).length;
      if (count !== 0 && count !== 3) throw invalid('INCOMPLETE_WORKLOAD_IDENTITY');
      if (scope.projectId) await requireProject(db, { id: scope.projectId });
      if (scope.environmentId)
        await requireEnvironment(db, { id: scope.environmentId, project_id: scope.projectId ?? null });
      for (const permission of input.permissions) {
        if (!machinePermissions.some((value) => value === permission)) throw invalid('INVALID_MACHINE_SCOPE');
        await this.auth.require(db, ctx, org, permission, scope, true);
      }
      const row = await db.insert<Machine>('machine_identities', {
        name: input.name,
        expires_at: this.expiry(input.expiresAt),
        project_id: scope.projectId ?? null,
        environment_id: scope.environmentId ?? null,
        issuer: input.issuer ?? null,
        subject: input.subject ?? null,
        audience: input.audience ?? null,
        permissions: JSON.stringify(input.permissions),
      });
      await db.insert('service_accounts', { machine_id: row.id });
      await this.audit.record(db, ctx, 'identities.create', {
        organizationId: org,
        scope,
        resourceId: row.id,
      });
      return row;
    });
  }

  update(
    ctx: RequestContext,
    org: string,
    id: string,
    input: { name?: string; expiresAt?: string; revision?: number },
  ) {
    return this.auth.run(ctx, org, 'identities.update', async (db) => {
      const row = await this.get(db, id);
      const scope = this.scope(row);
      await this.auth.require(db, ctx, org, 'identities.manage', scope);
      const fields: Record<string, unknown> = {};
      if (input.name !== undefined) fields.name = input.name;
      if (input.expiresAt !== undefined) {
        for (const permission of row.permissions)
          await this.auth.require(db, ctx, org, permission, scope, true);
        fields.expires_at = this.expiry(input.expiresAt);
      }
      const updated = await revise<Machine>(db, 'machine_identities', row, input.revision, fields);
      await this.audit.record(db, ctx, 'identities.update', { organizationId: org, scope, resourceId: id });
      return updated;
    });
  }

  credential(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'identities.credentials.create', async (db) => {
      const row = await this.get(db, id);
      const scope = this.scope(row);
      await this.auth.require(db, ctx, org, 'identities.manage', scope);
      for (const permission of row.permissions)
        await this.auth.require(db, ctx, org, permission, scope, true);
      if (row.status !== 'ACTIVE' || expired(row.expires_at)) throw missing();
      const account = await db.one<{ id: string }>('service_accounts', { machine_id: id });
      if (!account) throw missing();
      const credential = token();
      const expiresAt = new Date(Math.min(row.expires_at.getTime(), Date.now() + 300000));
      await db.insert('service_account_credentials', {
        account_id: account.id,
        verifier: hashToken(credential),
        expires_at: expiresAt,
      });
      await this.audit.record(db, ctx, 'identities.credentials.create', {
        organizationId: org,
        scope,
        resourceId: id,
      });
      return { credential, expiresAt };
    });
  }

  revoke(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'identities.revoke', async (db) => {
      const row = await this.get(db, id);
      const scope = this.scope(row);
      await this.auth.require(db, ctx, org, 'identities.manage', scope);
      await db.update('machine_identities', { id }, { status: 'DISABLED' });
      await db.query(
        'UPDATE sessions SET revoked_at = now() WHERE organization_id = $1 AND machine_id = $2 AND revoked_at IS NULL',
        [org, id],
      );
      await this.audit.record(db, ctx, 'identities.revoke', { organizationId: org, scope, resourceId: id });
    });
  }
}
