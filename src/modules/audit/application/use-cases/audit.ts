import { isIP } from 'node:net';
import { Repository, UnitOfWork } from '../../../../shared/application/ports/persistence';
import { DomainError, RequestContext, Scope } from '../../../../shared/domain/model';

export class Audit {
  constructor(private readonly uow: UnitOfWork) {}

  async record(
    db: Repository,
    ctx: RequestContext,
    action: string,
    input: {
      organizationId?: string;
      scope?: Scope;
      resourceId?: string;
      result?: 'SUCCESS' | 'DENIED' | 'FAILED';
      reason?: string;
    } = {},
  ): Promise<void> {
    const event = await db.insert<{ id: string }>('audit_logs', {
      organization_id: input.organizationId ?? null,
      request_id: ctx.requestId,
      actor_id: ctx.actor?.id ?? null,
      actor_type: ctx.actor?.type ?? (ctx.system ? 'SYSTEM' : 'ANONYMOUS'),
      project_id: input.scope?.projectId ?? null,
      environment_id: input.scope?.environmentId ?? null,
      resource_id: input.resourceId ?? null,
      action,
      ip: ctx.ip && isIP(ctx.ip) ? ctx.ip : null,
      user_agent: ctx.userAgent?.slice(0, 256).replace(/[\x00-\x1f\x7f]/g, '') ?? null,
      result: input.result ?? 'SUCCESS',
      reason_code: input.reason ?? null,
    });
    await db.query('INSERT INTO audit_exports (audit_id) VALUES ($1)', [event.id]);
    if (input.result === 'DENIED' || input.result === 'FAILED') {
      await db.insert('security_events', {
        organization_id: input.organizationId ?? null,
        audit_id: event.id,
        code: input.reason ?? 'REQUEST_FAILED',
      });
    }
  }

  async failure(
    ctx: RequestContext,
    error: unknown,
    action?: string,
    organizationId?: string,
  ): Promise<void> {
    const status = error instanceof DomainError ? error.status : 500;
    if (ctx.failureAudited) return;
    if (status !== 401 && status !== 403 && status !== 404 && status < 500) return;
    ctx.failureAudited = true;
    await this.uow.global((db) =>
      this.record(db, ctx, action ?? 'http.request', {
        organizationId,
        result: status >= 500 ? 'FAILED' : 'DENIED',
        reason: error instanceof DomainError ? error.code : 'INTERNAL_ERROR',
      }),
    );
  }
}
