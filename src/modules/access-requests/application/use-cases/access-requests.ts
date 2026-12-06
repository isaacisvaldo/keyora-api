import { Repository } from '../../../../shared/application/ports/persistence';
import { requireEnvironment, requireProject, requireSecret } from '../../../../shared/application/resources';
import {
  conflict,
  denied,
  expired,
  invalid,
  missing,
  Permission,
  RequestContext,
  Scope,
} from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';

export const jitPermissions = [
  'secrets.value.read',
  'secrets.runtime.read',
  'secrets.versions.restore',
  'keys.rotate',
] as const;
interface AccessRequest {
  id: string;
  user_id: string;
  status: string;
  project_id: string | null;
  environment_id: string | null;
  secret_id: string | null;
  permission: Permission;
  duration_minutes: number;
  expires_at: Date;
}

export async function validateScope(db: Repository, scope: Scope) {
  if (scope.projectId) await requireProject(db, { id: scope.projectId });
  if (scope.environmentId) {
    if (!scope.projectId) throw invalid('PROJECT_SCOPE_REQUIRED');
    await requireEnvironment(db, { id: scope.environmentId, project_id: scope.projectId });
  }
  if (scope.secretId) {
    if (!scope.environmentId) throw invalid('ENVIRONMENT_SCOPE_REQUIRED');
    const { secret } = await requireSecret(db, scope.secretId);
    if (secret.environment_id !== scope.environmentId) throw missing();
  }
}

export class AccessRequests {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
  ) {}

  list(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'access.requests.read', async (db) => {
      if (ctx.actor?.type !== 'USER') throw denied();
      const rows = await db.list<AccessRequest>('access_requests', {}, { descending: true, limit: 5000 });
      const visible = [];
      for (const row of rows) {
        const scope = {
          projectId: row.project_id ?? undefined,
          environmentId: row.environment_id ?? undefined,
          secretId: row.secret_id ?? undefined,
        };
        if (
          row.user_id === ctx.actor.id ||
          (await this.auth.allowed(db, ctx, org, 'access.approve', scope))
        ) {
          visible.push({
            ...row,
            status:
              ['PENDING', 'APPROVED'].includes(row.status) && expired(row.expires_at)
                ? 'EXPIRED'
                : row.status,
          });
        }
        if (visible.length === 100) break;
      }
      return visible;
    });
  }

  create(
    ctx: RequestContext,
    org: string,
    input: Scope & { permission: Permission; reason: string; durationMinutes: number },
  ) {
    const scope: Scope = {
      projectId: input.projectId,
      environmentId: input.environmentId,
      secretId: input.secretId,
    };
    return this.auth.run(ctx, org, 'access.request', async (db) => {
      if (ctx.actor?.type !== 'USER') throw denied();
      await validateScope(db, scope);
      await this.auth.require(db, ctx, org, 'access.request', scope);
      if (!jitPermissions.some((value) => value === input.permission))
        throw invalid('INVALID_JIT_PERMISSION');
      if (
        !scope.environmentId ||
        (['secrets.value.read', 'secrets.versions.restore'].includes(input.permission) && !scope.secretId) ||
        (input.permission === 'keys.rotate' && scope.secretId)
      )
        throw invalid('INVALID_JIT_SCOPE');
      const row = await db.insert<AccessRequest>('access_requests', {
        user_id: ctx.actor.id,
        project_id: scope.projectId ?? null,
        environment_id: scope.environmentId ?? null,
        secret_id: scope.secretId ?? null,
        permission: input.permission,
        reason: input.reason,
        duration_minutes: input.durationMinutes,
        expires_at: new Date(Date.now() + 86400000),
      });
      await db.query(
        `INSERT INTO notifications (organization_id,user_id,kind,resource_id)
        SELECT DISTINCT m.organization_id,m.user_id,'ACCESS_REQUESTED',$2::uuid
        FROM organization_members m JOIN role_permissions rp ON rp.role_code = m.role_code
        WHERE m.organization_id = $1 AND m.status = 'ACTIVE' AND rp.permission_code = 'access.approve' AND m.user_id <> $3`,
        [org, row.id, ctx.actor.id],
      );
      await this.audit.record(db, ctx, 'access.request', { organizationId: org, scope, resourceId: row.id });
      return row;
    });
  }

  decide(ctx: RequestContext, org: string, id: string, decision: 'APPROVED' | 'REJECTED' | 'REVOKED') {
    return this.auth.run(ctx, org, 'access.decide', async (db) => {
      if (ctx.actor?.type !== 'USER') throw denied();
      const row = await db.one<AccessRequest>('access_requests', { id });
      if (!row) throw missing();
      const scope: Scope = {
        projectId: row.project_id ?? undefined,
        environmentId: row.environment_id ?? undefined,
        secretId: row.secret_id ?? undefined,
      };
      if (decision !== 'REVOKED' || row.user_id !== ctx.actor.id)
        await this.auth.require(db, ctx, org, 'access.approve', scope);
      if (decision === 'APPROVED' && row.user_id === ctx.actor.id) throw denied();
      if (
        expired(row.expires_at) ||
        (decision === 'REVOKED' ? !['PENDING', 'APPROVED'].includes(row.status) : row.status !== 'PENDING')
      ) {
        throw conflict('ACCESS_REQUEST_FINALIZED');
      }
      if (decision !== 'REVOKED')
        await db.insert('approvals', { request_id: id, user_id: ctx.actor.id, decision });
      const expiresAt =
        decision === 'APPROVED' ? new Date(Date.now() + row.duration_minutes * 60000) : new Date();
      const updated = await db.update<AccessRequest>(
        'access_requests',
        { id },
        { status: decision, expires_at: expiresAt },
      );
      await db.insert('notifications', { user_id: row.user_id, kind: 'ACCESS_' + decision, resource_id: id });
      await this.audit.record(db, ctx, `access.${decision.toLowerCase()}`, {
        organizationId: org,
        scope,
        resourceId: id,
      });
      return updated;
    });
  }
}
