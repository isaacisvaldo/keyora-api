import { createHash, randomBytes } from 'node:crypto';
import { Cache } from '../../../../shared/application/ports/cache';
import { Repository, UnitOfWork } from '../../../../shared/application/ports/persistence';
import { Actor, expired, missing, RequestContext, unauthorized } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
interface Session {
  id: string;
  user_id: string | null;
  machine_id: string | null;
  organization_id: string | null;
  expires_at: Date;
  access_expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
  platform_admin: boolean;
}
interface Refresh {
  id: string;
  session_id: string;
  expires_at: Date;
  used_at: Date | null;
}

export class Sessions {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly cache: Cache,
    private readonly audit: Audit,
  ) {}

  private lookup(db: Repository, where: 's.id' | 's.access_hash', value: string, lock = false) {
    return db.query<Session>(
      `SELECT s.*, COALESCE(u.platform_admin, false) AS platform_admin FROM sessions s
      LEFT JOIN users u ON u.id = s.user_id
      LEFT JOIN external_identities e ON e.id = s.external_identity_id AND e.user_id = s.user_id
      LEFT JOIN machine_identities m ON m.organization_id = s.organization_id AND m.id = s.machine_id
      WHERE ${where} = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
      AND ((u.status = 'ACTIVE' AND e.status = 'ACTIVE') OR (m.status = 'ACTIVE' AND m.expires_at > now()))
      ${lock ? 'FOR UPDATE OF s' : ''}`,
      [value],
    );
  }

  async authenticate(value: string): Promise<Actor> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw unauthorized();
    const hash = hashToken(value);
    const [session] = await this.uow.global((db) => this.lookup(db, 's.access_hash', hash));
    if (!session || expired(session.access_expires_at) || (await this.cache.get('revoked:' + session.id)))
      throw unauthorized();
    return {
      id: (session.user_id ?? session.machine_id)!,
      sessionId: session.id,
      accessHash: hash,
      type: session.user_id ? 'USER' : 'MACHINE',
      organizationId: session.organization_id ?? undefined,
      platformAdmin: session.platform_admin,
    };
  }

  private async issueRefresh(db: Repository, session: Session) {
    const value = token();
    await db.insert('refresh_tokens', {
      session_id: session.id,
      verifier: hashToken(value),
      expires_at: session.expires_at,
    });
    return value;
  }

  async issue(
    db: Repository,
    ctx: RequestContext,
    principal:
      { userId: string; externalId: string } | { machineId: string; organizationId: string; expiresAt: Date },
  ) {
    const accessToken = token();
    const machine = 'machineId' in principal;
    const bound = new Date(Date.now() + (machine ? 300 : 28800) * 1000);
    const expires = machine && principal.expiresAt < bound ? principal.expiresAt : bound;
    const access = new Date(Math.min(expires.getTime(), Date.now() + 300000));
    if (access.getTime() <= Date.now()) throw unauthorized();
    const session = await db.insert<Session>('sessions', {
      user_id: machine ? null : principal.userId,
      machine_id: machine ? principal.machineId : null,
      external_identity_id: machine ? null : principal.externalId,
      organization_id: machine ? principal.organizationId : null,
      access_hash: hashToken(accessToken),
      expires_at: expires,
      access_expires_at: access,
    });
    const refreshToken = machine ? undefined : await this.issueRefresh(db, session);
    if (machine)
      await db.update('machine_identities', { id: principal.machineId }, { last_access_at: new Date() });
    await this.audit.record(
      db,
      {
        ...ctx,
        actor: {
          id: machine ? principal.machineId : principal.userId,
          type: machine ? 'MACHINE' : 'USER',
          sessionId: session.id,
          accessHash: hashToken(accessToken),
          platformAdmin: false,
        },
      },
      'auth.login',
      { organizationId: machine ? principal.organizationId : undefined, resourceId: session.id },
    );
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer' as const,
      expiresIn: Math.floor((access.getTime() - Date.now()) / 1000),
    };
  }

  async refresh(ctx: RequestContext, value: string) {
    const result = await this.uow.global(async (db) => {
      const verifier = hashToken(value);
      const initial = await db.one<Refresh>('refresh_tokens', { verifier });
      if (!initial) throw unauthorized();
      const [session] = await this.lookup(db, 's.id', initial.session_id, true);
      if (!session || !session.user_id) throw unauthorized();
      const row = await db.one<Refresh>('refresh_tokens', { id: initial.id });
      if (!row || expired(row.expires_at)) throw unauthorized();
      const actor: Actor = {
        id: session.user_id,
        type: 'USER',
        accessHash: '',
        sessionId: session.id,
        platformAdmin: session.platform_admin,
      };
      if (row.used_at) {
        await db.update('sessions', { id: session.id }, { revoked_at: new Date() });
        await this.audit.record(db, { ...ctx, actor }, 'auth.refresh.reuse', {
          resourceId: session.id,
          result: 'DENIED',
          reason: 'REFRESH_REUSE',
        });
        return { revoked: session.id } as const;
      }
      await db.update('refresh_tokens', { id: row.id }, { used_at: new Date() });
      const accessToken = token();
      const access = new Date(Math.min(Date.now() + 300000, session.expires_at.getTime()));
      await db.update(
        'sessions',
        { id: session.id },
        { access_hash: hashToken(accessToken), access_expires_at: access },
      );
      const refreshToken = await this.issueRefresh(db, session);
      await this.audit.record(db, { ...ctx, actor }, 'auth.refresh', { resourceId: session.id });
      return {
        accessToken,
        refreshToken,
        tokenType: 'Bearer' as const,
        expiresIn: Math.floor((access.getTime() - Date.now()) / 1000),
      };
    });
    if ('revoked' in result) {
      await this.cache.set('revoked:' + result.revoked, '1', 28800);
      throw unauthorized();
    }
    return result;
  }

  list(actor: Actor) {
    return this.uow.global(async (db) =>
      (
        await db.list<Session>(
          'sessions',
          actor.type === 'USER'
            ? { user_id: actor.id }
            : { machine_id: actor.id, organization_id: actor.organizationId },
          { descending: true },
        )
      ).map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        current: row.id === actor.sessionId,
      })),
    );
  }

  async revoke(ctx: RequestContext, id: string) {
    const actor = ctx.actor!;
    await this.uow.global(async (db) => {
      const owner =
        actor.type === 'USER'
          ? { user_id: actor.id }
          : { machine_id: actor.id, organization_id: actor.organizationId };
      const [match] = await db.query(
        `SELECT id FROM sessions WHERE id = $1 AND ($2::text = 'USER' AND user_id = $3 OR
          $2::text = 'MACHINE' AND machine_id = $3 AND organization_id = $4) FOR UPDATE`,
        [id, actor.type, actor.id, actor.organizationId ?? null],
      );
      if (!match) throw missing();
      await db.update('sessions', { id, ...owner, revoked_at: null }, { revoked_at: new Date() });
      await this.audit.record(db, ctx, 'sessions.revoke', {
        organizationId: actor.organizationId,
        resourceId: id,
      });
    });
    await this.cache.set('revoked:' + id, '1', 28800);
  }
}
