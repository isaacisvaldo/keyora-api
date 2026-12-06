import { Repository, UnitOfWork } from '../../../../shared/application/ports/persistence';
import {
  Actor,
  denied,
  expired,
  missing,
  Permission,
  RequestContext,
  Scope,
  unauthorized,
} from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';

interface Membership {
  role_code: string;
}
interface Machine {
  expires_at: Date;
  project_id: string | null;
  environment_id: string | null;
  permissions: string[];
}

export class Authorization {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly audit: Audit,
  ) {}

  private async membership(db: Repository, actor: Actor, org: string): Promise<Membership | Machine> {
    if (actor.type === 'MACHINE') {
      if (actor.organizationId !== org.toLowerCase()) throw missing();
      const row = await db.one<Machine>('machine_identities', { id: actor.id, status: 'ACTIVE' });
      if (!row || expired(row.expires_at)) throw denied();
      return row;
    }
    const row = await db.one<Membership>('organization_members', { user_id: actor.id, status: 'ACTIVE' });
    if (!row) throw missing();
    return row;
  }

  async allowed(
    db: Repository,
    ctx: RequestContext,
    org: string,
    permission: Permission,
    scope: Scope,
    permanentOnly = false,
  ): Promise<boolean> {
    const actor = ctx.actor;
    if (!actor) throw unauthorized();
    const principal = await this.membership(db, actor, org);
    let grant: boolean;
    if ('permissions' in principal) {
      if (
        (principal.project_id && principal.project_id !== scope.projectId) ||
        (principal.environment_id &&
          principal.environment_id !== scope.environmentId &&
          permission !== 'projects.read')
      )
        return false;
      grant = principal.permissions.includes(permission);
      if (!grant) return false;
    } else {
      const [match] = await db.query<{ present: boolean }>(
        `
        SELECT EXISTS (SELECT 1 FROM role_permissions WHERE permission_code = $1 AND
          (role_code = $2 OR role_code IN (
            SELECT role_code FROM project_members WHERE organization_id = $3 AND user_id = $4 AND project_id = $5
          ))) AS present`,
        [permission, principal.role_code, org, actor.id, scope.projectId ?? null],
      );
      grant = match.present;
    }
    const policies = await db.query<{ effect: string }>(
      `
      SELECT DISTINCT p.effect FROM access_policies p JOIN policy_bindings b
        ON b.organization_id = p.organization_id AND b.policy_id = p.id
      WHERE p.organization_id = $1 AND p.permission = $2
        AND (p.project_id IS NULL OR p.project_id = $3)
        AND (p.environment_id IS NULL OR p.environment_id = $4)
        AND (p.secret_id IS NULL OR p.secret_id = $5)
        AND (p.source_ip IS NULL OR $6::inet <<= p.source_ip)
        AND (p.starts_at IS NULL OR p.starts_at <= now())
        AND (p.expires_at IS NULL OR p.expires_at > now())
        AND (
          num_nonnulls(b.user_id, b.team_id, b.machine_id) = 0
          OR ($7 = 'USER' AND (b.user_id = $8 OR b.team_id IN (
            SELECT tm.team_id FROM team_members tm JOIN teams t
              ON t.organization_id = tm.organization_id AND t.id = tm.team_id
            WHERE tm.organization_id = $1 AND tm.user_id = $8 AND t.deleted_at IS NULL
          ))) OR ($7 = 'MACHINE' AND b.machine_id = $8)
        )`,
      [
        org,
        permission,
        scope.projectId ?? null,
        scope.environmentId ?? null,
        scope.secretId ?? null,
        ctx.ip ?? null,
        actor.type,
        actor.id,
      ],
    );
    if (policies.some((row) => row.effect === 'DENY')) return false;
    if (policies.some((row) => row.effect === 'ALLOW')) grant = true;
    const requiresApproval = policies.some((row) => row.effect === 'REQUIRE_APPROVAL');
    if (grant && !requiresApproval) return true;
    if (actor.type !== 'USER' || permanentOnly) return false;
    const [approval] = await db.query(
      `SELECT id FROM access_requests
      WHERE organization_id = $1 AND user_id = $2 AND permission = $3 AND status = 'APPROVED' AND expires_at > now()
        AND (project_id IS NULL OR project_id = $4::uuid) AND (environment_id IS NULL OR environment_id = $5::uuid)
        AND (secret_id IS NULL OR secret_id = $6::uuid) LIMIT 1`,
      [
        org,
        actor.id,
        permission,
        scope.projectId ?? null,
        scope.environmentId ?? null,
        scope.secretId ?? null,
      ],
    );
    return Boolean(approval);
  }

  async require(
    db: Repository,
    ctx: RequestContext,
    org: string,
    permission: Permission,
    scope: Scope = {},
    permanentOnly = false,
  ): Promise<void> {
    if (!(await this.allowed(db, ctx, org, permission, scope, permanentOnly))) throw denied();
  }

  async run<T>(
    ctx: RequestContext,
    org: string,
    action: string,
    execute: (db: Repository) => Promise<T>,
  ): Promise<T> {
    let member = false;
    try {
      return await this.uow.tenant(org, async (db) => {
        if (!ctx.actor) throw unauthorized();
        const [session] = await db.query(
          `SELECT s.id FROM sessions s
          LEFT JOIN users u ON u.id = s.user_id
          LEFT JOIN external_identities e ON e.id = s.external_identity_id AND e.user_id = u.id
          WHERE s.id = $1 AND s.access_hash = $2 AND s.revoked_at IS NULL AND s.expires_at > now() AND s.access_expires_at > now()
            AND (s.machine_id IS NOT NULL OR (u.status = 'ACTIVE' AND e.status = 'ACTIVE')) FOR SHARE OF s`,
          [ctx.actor.sessionId, ctx.actor.accessHash],
        );
        if (!session) throw unauthorized();
        await this.membership(db, ctx.actor, org);
        member = true;
        return execute(db);
      });
    } catch (error) {
      await this.audit.failure(ctx, error, action, member ? org : undefined);
      throw error;
    }
  }
}
