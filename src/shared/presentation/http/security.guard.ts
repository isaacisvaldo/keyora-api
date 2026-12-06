import { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import passport, { Strategy } from 'passport';
import type { Response } from 'express';
import { Audit } from '../../../modules/audit/application/use-cases/audit';
import { Sessions } from '../../../modules/sessions/application/use-cases/sessions';
import { Cache } from '../../application/ports/cache';
import { Actor, DomainError, unauthorized } from '../../domain/model';
import { HttpRequest } from './decorators';

class BearerStrategy extends Strategy {
  name = 'keyora-bearer';
  constructor(private readonly sessions: Sessions) {
    super();
  }

  authenticate(req: HttpRequest) {
    const header = req.headers.authorization;
    const result = typeof header === 'string' && /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header);
    if (!result) return this.fail(401);
    this.sessions.authenticate(result[1]).then(
      (actor) => this.success(actor),
      (error) => {
        if (error instanceof DomainError && error.status === 401) this.fail(401);
        else this.error(error);
      },
    );
  }
}

export class SecurityGuard implements CanActivate {
  private readonly passport = new passport.Passport();
  private readonly reflector = new Reflector();
  readonly initialize = this.passport.initialize();

  constructor(
    private readonly cache: Cache,
    sessions: Sessions,
    private readonly audit: Audit,
  ) {
    this.passport.use(new BearerStrategy(sessions));
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<HttpRequest>();
    const res = http.getResponse<Response>();
    const publicRoute = this.reflector.getAllAndOverride<boolean>('keyora:public', [
      context.getHandler(),
      context.getClass(),
    ]);
    if (publicRoute && ['/api/v1/health/live', '/api/v1/health/ready', '/api/v1/metrics'].includes(req.path))
      return true;
    try {
      const action = req.path.startsWith('/api/v1/auth/')
        ? 'auth'
        : req.path.startsWith('/api/v1/runtime/')
          ? 'runtime'
          : 'api';
      const ip = req.keyora.ip ?? 'unknown';
      if (!(await this.cache.rate(action + ':' + ip, action === 'auth' ? 30 : 120, 60)))
        throw new DomainError(429, 'RATE_LIMITED');
      if (publicRoute) return true;
      req.keyora.actor = await new Promise<Actor>((resolve, reject) => {
        const authenticate = this.passport.authenticate(
          'keyora-bearer',
          { session: false },
          (error: unknown, user: Actor | false) => {
            if (error) reject(error);
            else if (!user) reject(unauthorized());
            else resolve(user);
          },
        );
        authenticate(req, res, reject);
      });
      if (action === 'runtime' && !(await this.cache.rate('runtime:actor:' + req.keyora.actor.id, 60, 60))) {
        throw new DomainError(429, 'RATE_LIMITED');
      }
      return true;
    } catch (error) {
      await this.audit.failure(req.keyora, error, 'http.authentication');
      throw error;
    }
  }
}
