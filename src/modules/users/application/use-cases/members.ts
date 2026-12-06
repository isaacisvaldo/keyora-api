import {
  conflict,
  denied,
  invalid,
  missing,
  projectRoles,
  RequestContext,
  Role,
} from '../../../../shared/domain/model';
import { requireProject } from '../../../../shared/application/resources';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';

interface Member {
  id: string;
  user_id: string;
  role_code: Role;
  status: string;
}

export class Members {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly issuers: ReadonlySet<string>,
  ) {}

  list(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'organization.members.read', async (db) => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      return db.query(
        `SELECT m.id, m.user_id, m.role_code, m.status, m.revision, u.display_name
        FROM organization_members m JOIN users u ON u.id = m.user_id WHERE m.organization_id = $1
        ORDER BY u.display_name, m.id LIMIT 100`,
        [org],
      );
    });
  }

  add(
    ctx: RequestContext,
    org: string,
    input: { issuer: string; subject: string; displayName: string; role: Role },
  ) {
    if (!this.issuers.has(input.issuer) || input.role === 'PLATFORM_ADMIN')
      throw invalid('INVALID_MEMBERSHIP_IDENTITY');
    return this.auth.run(ctx, org, 'organization.members.create', async (db) => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      const actor = await db.one<Member>('organization_members', { user_id: ctx.actor!.id });
      if (input.role === 'ORGANIZATION_OWNER' && actor?.role_code !== 'ORGANIZATION_OWNER') throw denied();
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 8713))', [
        JSON.stringify([input.issuer, input.subject]),
      ]);
      const [identity] = await db.query<{ user_id: string }>(
        'SELECT user_id FROM external_identities WHERE issuer = $1 AND subject = $2',
        [input.issuer, input.subject],
      );
      let userId = identity?.user_id;
      if (!userId) {
        const [user] = await db.query<{ id: string }>(
          'INSERT INTO users (display_name) VALUES ($1) RETURNING id',
          [input.displayName],
        );
        userId = user.id;
        await db.query('INSERT INTO external_identities (issuer, subject, user_id) VALUES ($1,$2,$3)', [
          input.issuer,
          input.subject,
          userId,
        ]);
      }
      const result = await db.insert<Member>('organization_members', {
        user_id: userId,
        role_code: input.role,
      });
      await this.audit.record(db, ctx, 'organization.members.create', {
        organizationId: org,
        resourceId: result.id,
      });
      return result;
    });
  }

  change(
    ctx: RequestContext,
    org: string,
    id: string,
    input: { role?: Role; status?: 'ACTIVE' | 'DISABLED' },
  ) {
    return this.auth.run(ctx, org, 'organization.members.update', async (db) => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      const row = await db.one<Member>('organization_members', { id });
      const actor = await db.one<Member>('organization_members', { user_id: ctx.actor!.id });
      if (!row) throw missing();
      if (input.role === 'PLATFORM_ADMIN') throw invalid('INVALID_ROLE');
      if (
        (row.role_code === 'ORGANIZATION_OWNER' || input.role === 'ORGANIZATION_OWNER') &&
        actor?.role_code !== 'ORGANIZATION_OWNER'
      )
        throw denied();
      const role = input.role ?? row.role_code;
      const status = input.status ?? row.status;
      if (
        row.role_code === 'ORGANIZATION_OWNER' &&
        row.status === 'ACTIVE' &&
        (role !== row.role_code || status !== row.status)
      ) {
        const [other] = await db.query(
          `SELECT id FROM organization_members WHERE organization_id = $1 AND id <> $2
          AND role_code = 'ORGANIZATION_OWNER' AND status = 'ACTIVE' LIMIT 1`,
          [org, id],
        );
        if (!other) throw conflict('LAST_ORGANIZATION_OWNER');
      }
      const result = await db.update('organization_members', { id }, { role_code: role, status });
      if (status === 'DISABLED') {
        await db.query(
          `UPDATE access_requests SET status = 'REVOKED', updated_at = now(), revision = revision + 1
          WHERE organization_id = $1 AND user_id = $2 AND status IN ('APPROVED','PENDING')`,
          [org, row.user_id],
        );
      }
      await this.audit.record(db, ctx, 'organization.members.update', {
        organizationId: org,
        resourceId: id,
      });
      return result;
    });
  }

  project(ctx: RequestContext, org: string, projectId: string, input: { userId: string; role: Role }) {
    return this.auth.run(ctx, org, 'project.members.assign', async (db) => {
      await requireProject(db, { id: projectId });
      await this.auth.require(db, ctx, org, 'projects.manage', { projectId });
      await this.auth.require(db, ctx, org, 'organizations.manage');
      if (!projectRoles.includes(input.role)) throw invalid('INVALID_PROJECT_ROLE');
      if (!(await db.one('organization_members', { user_id: input.userId, status: 'ACTIVE' })))
        throw missing();
      const lookup = { project_id: projectId, user_id: input.userId };
      const exists = await db.one('project_members', lookup);
      const result = exists
        ? await db.update('project_members', lookup, { role_code: input.role })
        : await db.insert('project_members', { ...lookup, role_code: input.role });
      await this.audit.record(db, ctx, 'project.members.assign', {
        organizationId: org,
        scope: { projectId },
        resourceId: input.userId,
      });
      return result;
    });
  }
}
