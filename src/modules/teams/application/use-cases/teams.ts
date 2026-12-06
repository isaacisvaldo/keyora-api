import { missing, RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';

export class Teams {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
  ) {}

  list(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'teams.read', async (db) => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      return db.list('teams', { deleted_at: null });
    });
  }

  create(ctx: RequestContext, org: string, input: { slug: string; name: string }) {
    return this.auth.run(ctx, org, 'teams.create', async (db) => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      const team = await db.insert<{ id: string }>('teams', input);
      await this.audit.record(db, ctx, 'teams.create', { organizationId: org, resourceId: team.id });
      return team;
    });
  }

  membership(ctx: RequestContext, org: string, teamId: string, userId: string, remove = false) {
    return this.auth.run(ctx, org, remove ? 'teams.members.remove' : 'teams.members.add', async (db) => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      if (
        !(await db.one('teams', { id: teamId, deleted_at: null })) ||
        !(await db.one('organization_members', { user_id: userId, status: 'ACTIVE' }))
      )
        throw missing();
      const filter = { team_id: teamId, user_id: userId };
      if (remove) await db.remove('team_members', filter);
      else if (!(await db.one('team_members', filter))) await db.insert('team_members', filter);
      await this.audit.record(db, ctx, remove ? 'teams.members.remove' : 'teams.members.add', {
        organizationId: org,
        resourceId: teamId,
      });
    });
  }
}
