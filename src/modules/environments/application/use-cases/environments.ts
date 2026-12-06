import {
  Environment,
  requireEnvironment,
  requireProject,
  revise,
  scopeOf,
} from '../../../../shared/application/resources';
import { RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Keys } from '../../../key-management/application/use-cases/keys';
import { Authorization } from '../../../policies/application/use-cases/authorization';

export class Environments {
  constructor(
    private readonly auth: Authorization,
    private readonly keys: Keys,
    private readonly audit: Audit,
  ) {}

  list(ctx: RequestContext, org: string, projectId: string) {
    return this.auth.run(ctx, org, 'environments.list', async (db) => {
      await requireProject(db, { id: projectId });
      const candidates = await db.list<Environment>(
        'environments',
        { project_id: projectId, deleted_at: null },
        { limit: 5000, order: 'name' },
      );
      const results: Environment[] = [];
      for (const env of candidates) {
        if (await this.auth.allowed(db, ctx, org, 'environments.read', scopeOf(env))) results.push(env);
        if (results.length === 100) break;
      }
      return results;
    });
  }

  create(ctx: RequestContext, org: string, projectId: string, name: string) {
    return this.auth.run(ctx, org, 'environments.create', async (db) => {
      await requireProject(db, { id: projectId });
      await this.auth.require(db, ctx, org, 'environments.manage', { projectId });
      const env = await db.insert<Environment>('environments', { project_id: projectId, name });
      const key = await this.keys.initialize(db, ctx, env);
      await this.audit.record(db, ctx, 'environments.create', {
        organizationId: org,
        scope: scopeOf(env),
        resourceId: env.id,
      });
      return { ...env, key };
    });
  }

  change(
    ctx: RequestContext,
    org: string,
    id: string,
    input: { name?: string; revision?: number; remove?: boolean },
  ) {
    return this.auth.run(
      ctx,
      org,
      input.remove ? 'environments.delete' : 'environments.update',
      async (db) => {
        const env = await requireEnvironment(db, { id });
        await this.auth.require(db, ctx, org, 'environments.manage', scopeOf(env));
        const result = await revise<Environment>(
          db,
          'environments',
          env,
          input.revision,
          input.remove
            ? { deleted_at: new Date() }
            : { name: input.name, configuration_version: env.configuration_version + 1 },
        );
        await this.audit.record(db, ctx, input.remove ? 'environments.delete' : 'environments.update', {
          organizationId: org,
          scope: scopeOf(env),
          resourceId: id,
        });
        return result;
      },
    );
  }
}
