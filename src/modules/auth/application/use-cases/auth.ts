import { UnitOfWork } from '../../../../shared/application/ports/persistence';
import { expired, RequestContext, unauthorized } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { hashToken, Sessions } from '../../../sessions/application/use-cases/sessions';
import { Identity, IdentityProvider } from '../ports/identity';

interface Machine {
  id: string;
  expires_at: Date;
}

export class Auth {
  constructor(
    readonly oidc: IdentityProvider,
    private readonly uow: UnitOfWork,
    private readonly sessions: Sessions,
    private readonly audit: Audit,
  ) {}

  private async login<T>(ctx: RequestContext, execute: () => Promise<T>): Promise<T> {
    try {
      return await execute();
    } catch (error) {
      await this.audit.failure(ctx, error, 'auth.login');
      throw error;
    }
  }

  private human(ctx: RequestContext, identity: Identity) {
    return this.uow.global(async (db) => {
      const external = await db.one<{ id: string; user_id: string }>('external_identities', {
        issuer: identity.issuer,
        subject: identity.subject,
        status: 'ACTIVE',
      });
      if (!external || !(await db.one('users', { id: external.user_id, status: 'ACTIVE' })))
        throw unauthorized();
      return this.sessions.issue(db, ctx, { userId: external.user_id, externalId: external.id });
    });
  }

  complete(ctx: RequestContext, input: { ticket: string; state: string; verifier: string; code: string }) {
    return this.login(ctx, async () => this.human(ctx, await this.oidc.complete(input)));
  }

  poll(ctx: RequestContext, ticket: string, deviceCode: string) {
    return this.login(ctx, async () => this.human(ctx, await this.oidc.devicePoll(ticket, deviceCode)));
  }

  workload(
    ctx: RequestContext,
    input: { organizationId: string; issuer: string; audience: string; token: string },
  ) {
    return this.login(ctx, async () => {
      const identity = await this.oidc.workload(input.issuer, input.audience, input.token);
      return this.uow.tenant(input.organizationId, async (db) => {
        const machine = await db.one<Machine>('machine_identities', {
          issuer: identity.issuer,
          subject: identity.subject,
          audience: input.audience,
          status: 'ACTIVE',
        });
        if (!machine || expired(machine.expires_at)) throw unauthorized();
        return this.sessions.issue(db, ctx, {
          machineId: machine.id,
          organizationId: input.organizationId,
          expiresAt: new Date(Math.min(machine.expires_at.getTime(), identity.expiresAt * 1000)),
        });
      });
    });
  }

  serviceAccount(ctx: RequestContext, organizationId: string, value: string) {
    return this.login(ctx, () =>
      this.uow.tenant(organizationId, async (db) => {
        const c = await db.one<{ id: string; account_id: string; expires_at: Date }>(
          'service_account_credentials',
          { verifier: hashToken(value), used_at: null },
        );
        if (!c || expired(c.expires_at)) throw unauthorized();
        const service = await db.one<{ machine_id: string }>('service_accounts', { id: c.account_id });
        const machine =
          service &&
          (await db.one<Machine>('machine_identities', { id: service.machine_id, status: 'ACTIVE' }));
        if (!machine || expired(machine.expires_at)) throw unauthorized();
        const consumed = await db.update(
          'service_account_credentials',
          { id: c.id, used_at: null },
          { used_at: new Date() },
        );
        if (!consumed) throw unauthorized();
        return this.sessions.issue(db, ctx, {
          machineId: machine.id,
          organizationId,
          expiresAt: machine.expires_at,
        });
      }),
    );
  }
}
