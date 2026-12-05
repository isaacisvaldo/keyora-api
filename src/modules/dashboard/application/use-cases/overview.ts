import { missing, RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';

const integrationKinds = ['ELASTICSEARCH', 'OIDC', 'CI_CD'] as const;
export class Overview {
  constructor(private readonly auth: Authorization, private readonly audit: Audit) {}

  summary(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'dashboard.summary', async db => {
      await this.auth.require(db, ctx, org, 'audit.read');
      const [counts] = await db.query(`SELECT
        (SELECT count(*)::int FROM projects WHERE organization_id = $1 AND deleted_at IS NULL) AS projects,
        (SELECT count(*)::int FROM environments e JOIN projects p ON p.organization_id = e.organization_id AND p.id = e.project_id
          WHERE e.organization_id = $1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL) AS environments,
        (SELECT count(*)::int FROM access_requests WHERE organization_id = $1 AND status = 'PENDING' AND expires_at > now()) AS "pendingRequests",
        (SELECT count(*)::int FROM security_events WHERE organization_id = $1) AS "securityEvents"`, [org]);
      return counts;
    });
  }

  logs(ctx: RequestContext, org: string, security = false) {
    return this.auth.run(ctx, org, 'audit.read', async db => {
      await this.auth.require(db, ctx, org, 'audit.read');
      if (security) return db.query(`SELECT a.* FROM security_events s JOIN audit_logs a ON a.id = s.audit_id
        WHERE s.organization_id = $1 AND a.organization_id = $1 ORDER BY a.created_at DESC,a.id LIMIT 100`, [org]);
      return db.list('audit_logs', {}, { descending: true });
    });
  }

  notifications(ctx: RequestContext, org: string, id?: string) {
    return this.auth.run(ctx, org, 'notifications.read', async db => {
      const user = ctx.actor!.id;
      if (id) {
        const notification = await db.update('notifications', { id, user_id: user }, { read_at: new Date() });
        if (!notification) throw missing();
        return notification;
      }
      return db.list('notifications', { user_id: user }, { descending: true });
    });
  }

  integrations(ctx: RequestContext, org: string, input?: { kind: typeof integrationKinds[number]; name: string }) {
    return this.auth.run(ctx, org, 'integrations.manage', async db => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      if (!input) return db.list('integrations');
      const row = await db.insert<{ id: string }>('integrations', input);
      await this.audit.record(db, ctx, 'integrations.create', { organizationId: org, resourceId: row.id });
      return row;
    });
  }

  settings(ctx: RequestContext, org: string, rotationDays?: number) {
    return this.auth.run(ctx, org, 'settings.manage', async db => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      const row = await db.one<{ id: string; rotation_days: number }>('organization_settings', {});
      if (!row) throw missing();
      if (rotationDays === undefined) return { rotationDays: row.rotation_days };
      await this.auth.require(db, ctx, org, 'keys.manage');
      await db.update('organization_settings', { id: row.id }, { rotation_days: rotationDays });
      await this.audit.record(db, ctx, 'settings.update', { organizationId: org, resourceId: row.id });
      return { rotationDays };
    });
  }

  providers(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'providers.read', async db => {
      await this.auth.require(db, ctx, org, 'keys.manage');
      return db.query('SELECT id, kind, status, created_at FROM key_providers WHERE organization_id = $1 ORDER BY created_at LIMIT 100', [org]);
    });
  }
}
