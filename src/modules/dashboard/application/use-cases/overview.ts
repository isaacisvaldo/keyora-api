import { missing, RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';

const integrationKinds = ['ELASTICSEARCH', 'OIDC', 'CI_CD'] as const;
export class Overview {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
  ) {}

  summary(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'dashboard.summary', async (db) => {
      await this.auth.require(db, ctx, org, 'audit.read');
      const [counts] = await db.query(
        `WITH active_environments AS (
          SELECT e.id,e.name,e.project_id FROM environments e JOIN projects p
            ON p.id = e.project_id AND p.organization_id = e.organization_id
          WHERE e.organization_id = $1 AND e.deleted_at IS NULL AND p.deleted_at IS NULL
        ) SELECT
        (SELECT count(*)::int FROM projects WHERE organization_id = $1 AND deleted_at IS NULL) AS projects,
        (SELECT count(*)::int FROM active_environments) AS environments,
        (SELECT count(*)::int FROM access_requests WHERE organization_id = $1 AND status = 'PENDING' AND expires_at > now()) AS "pendingRequests",
        (SELECT count(*)::int FROM security_events WHERE organization_id = $1) AS "securityEvents",
        (SELECT count(*)::int FROM secrets WHERE organization_id = $1 AND deleted_at IS NULL
          AND environment_id IN (SELECT id FROM active_environments)) AS "protectedSecrets",
        (SELECT count(*)::int FROM encryption_key_versions WHERE organization_id = $1 AND status = 'ACTIVE'
          AND environment_id IN (SELECT id FROM active_environments)) AS "activeKeys",
        (SELECT count(*)::int FROM organization_members WHERE organization_id = $1 AND status = 'ACTIVE') AS "activeMembers",
        (SELECT count(*)::int FROM machine_identities WHERE organization_id = $1) AS "machineIdentities",
        (SELECT count(*)::int FROM service_accounts WHERE organization_id = $1) AS "serviceAccounts",
        (SELECT count(*)::int FROM sessions s WHERE s.revoked_at IS NULL AND s.expires_at > now()
          AND (s.organization_id = $1 OR EXISTS (SELECT 1 FROM organization_members m
            WHERE m.organization_id = $1 AND m.user_id = s.user_id AND m.status = 'ACTIVE'))) AS "activeSessions",
        (SELECT count(*)::int FROM secrets WHERE organization_id = $1 AND deleted_at IS NULL AND disabled = false
          AND environment_id IN (SELECT id FROM active_environments)
          AND expires_at BETWEEN now() AND now() + interval '7 days') AS "expiringSecrets",
        (SELECT count(*)::int FROM encryption_key_versions k JOIN organization_settings o ON o.organization_id = k.organization_id
          WHERE k.organization_id = $1 AND k.status = 'ACTIVE' AND k.environment_id IN (SELECT id FROM active_environments)
            AND (k.created_at <= now() - make_interval(days => o.rotation_days) OR k.write_count >= 1000000)) AS "keysDue",
        (SELECT count(*)::int FROM audit_logs WHERE organization_id = $1 AND result = 'DENIED') AS "deniedAttempts",
        (SELECT count(*)::int FROM audit_logs WHERE organization_id = $1 AND created_at >= now() - interval '24 hours'
          AND action IN ('secrets.metadata.read','secrets.value.read','secrets.runtime.read')) AS "queriesLast24h",
        (SELECT COALESCE(json_agg(summary ORDER BY summary.name, summary.id), '[]'::json) FROM (
          SELECT e.id,e.name,e.project_id AS "projectId",count(s.id)::int AS count FROM active_environments e
          LEFT JOIN secrets s ON s.organization_id = $1 AND s.environment_id = e.id AND s.deleted_at IS NULL
          GROUP BY e.id,e.name,e.project_id LIMIT 500
        ) summary) AS distribution`,
        [org],
      );
      return counts;
    });
  }

  logs(ctx: RequestContext, org: string, security = false) {
    return this.auth.run(ctx, org, 'audit.read', async (db) => {
      await this.auth.require(db, ctx, org, 'audit.read');
      if (security)
        return db.query(
          `SELECT a.* FROM security_events s JOIN audit_logs a ON a.id = s.audit_id
        WHERE s.organization_id = $1 AND a.organization_id = $1 ORDER BY a.created_at DESC,a.id LIMIT 100`,
          [org],
        );
      return db.list('audit_logs', {}, { descending: true });
    });
  }

  notifications(ctx: RequestContext, org: string, id?: string) {
    return this.auth.run(ctx, org, 'notifications.read', async (db) => {
      const user = ctx.actor!.id;
      if (id) {
        const notification = await db.update('notifications', { id, user_id: user }, { read_at: new Date() });
        if (!notification) throw missing();
        return notification;
      }
      return db.list('notifications', { user_id: user }, { descending: true });
    });
  }

  integrations(
    ctx: RequestContext,
    org: string,
    input?: { kind: (typeof integrationKinds)[number]; name: string },
  ) {
    return this.auth.run(ctx, org, 'integrations.manage', async (db) => {
      await this.auth.require(db, ctx, org, 'organizations.manage');
      if (!input) return db.list('integrations');
      const row = await db.insert<{ id: string }>('integrations', input);
      await this.audit.record(db, ctx, 'integrations.create', { organizationId: org, resourceId: row.id });
      return row;
    });
  }

  settings(ctx: RequestContext, org: string, rotationDays?: number) {
    return this.auth.run(ctx, org, 'settings.manage', async (db) => {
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
}
