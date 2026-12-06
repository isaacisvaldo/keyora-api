import { UnitOfWork } from '../../../../shared/application/ports/persistence';
import {
  Organization,
  requireEnvironment,
  requireProject,
  scopeOf,
  Secret,
} from '../../../../shared/application/resources';
import { denied, expired, missing, RequestContext, DomainError } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Keys } from '../../../key-management/application/use-cases/keys';
import { Authorization } from '../../../policies/application/use-cases/authorization';
import { Secrets } from '../../../secrets/application/use-cases/secrets';

export class Runtime {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly auth: Authorization,
    private readonly audit: Audit,
    private readonly secrets: Secrets,
    private readonly keys: Keys,
  ) {}

  async configuration(
    ctx: RequestContext,
    input: { organization: string; project: string; environment: string },
  ) {
    const deadline = Date.now() + 17000;
    const checkDeadline = () => {
      if (Date.now() >= deadline) throw new DomainError(504, 'RUNTIME_TIMEOUT');
    };
    const org = await this.uow.global((db) =>
      db.one<Organization>('organizations', { slug: input.organization, status: 'ACTIVE' }),
    );
    if (!org) {
      const error = missing();
      await this.audit.failure(ctx, error, 'runtime.secrets');
      throw error;
    }
    return this.auth.run(ctx, org.id, 'runtime.secrets', async (db) => {
      const project = await requireProject(db, { slug: input.project });
      const env = await requireEnvironment(db, { project_id: project.id, name: input.environment });
      const scope = scopeOf(env);
      await this.auth.require(db, ctx, org.id, 'environments.read', scope);
      let authorized = await this.auth.allowed(db, ctx, org.id, 'secrets.runtime.read', scope);
      const candidates = await db.list<Secret>(
        'secrets',
        { environment_id: env.id, deleted_at: null, disabled: false },
        { order: 'name', limit: 1001 },
      );
      if (candidates.length > 1000) throw new DomainError(413, 'RUNTIME_TOO_MANY_SECRETS');
      const values: Record<string, string> = Object.create(null);
      let size = 0;
      for (const secret of candidates) {
        checkDeadline();
        if (
          expired(secret.expires_at) ||
          !(await this.auth.allowed(db, ctx, org.id, 'secrets.runtime.read', scopeOf(env, secret.id)))
        )
          continue;
        authorized = true;
        const row = await this.secrets.current(db, secret);
        const buffer = await this.keys.decrypt(db, env, row);
        try {
          checkDeadline();
          const value = buffer.toString('utf8');
          size +=
            Buffer.byteLength(JSON.stringify(secret.name)) + Buffer.byteLength(JSON.stringify(value)) + 2;
          if (size > 1024 * 1024 - 4096) throw new DomainError(413, 'RUNTIME_RESPONSE_TOO_LARGE');
          values[secret.name] = value;
          await this.audit.record(db, ctx, 'secrets.runtime.read', {
            organizationId: org.id,
            scope,
            resourceId: secret.id,
          });
        } finally {
          buffer.fill(0);
        }
      }
      if (!authorized) throw denied();
      await this.audit.record(db, ctx, 'runtime.secrets', {
        organizationId: org.id,
        scope,
        resourceId: env.id,
      });
      return {
        requestId: ctx.requestId,
        project: project.slug,
        environment: env.name,
        configurationVersion: env.configuration_version,
        secrets: values,
      };
    });
  }
}
