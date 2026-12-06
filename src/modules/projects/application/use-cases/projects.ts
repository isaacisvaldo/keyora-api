import { Project, requireProject, revise } from '../../../../shared/application/resources';
import { RequestContext } from '../../../../shared/domain/model';
import { Audit } from '../../../audit/application/use-cases/audit';
import { Authorization } from '../../../policies/application/use-cases/authorization';

export class Projects {
  constructor(
    private readonly auth: Authorization,
    private readonly audit: Audit,
  ) {}

  list(ctx: RequestContext, org: string) {
    return this.auth.run(ctx, org, 'projects.list', async (db) => {
      const projects = await db.list<Project>(
        'projects',
        { deleted_at: null },
        { order: 'slug', limit: 5000 },
      );
      const visible: Project[] = [];
      for (const project of projects) {
        if (await this.auth.allowed(db, ctx, org, 'projects.read', { projectId: project.id }))
          visible.push(project);
        if (visible.length === 100) break;
      }
      return visible;
    });
  }

  get(ctx: RequestContext, org: string, id: string) {
    return this.auth.run(ctx, org, 'projects.read', async (db) => {
      const project = await requireProject(db, { id });
      await this.auth.require(db, ctx, org, 'projects.read', { projectId: id });
      return project;
    });
  }

  create(ctx: RequestContext, org: string, input: { name: string; slug: string }) {
    return this.auth.run(ctx, org, 'projects.create', async (db) => {
      await this.auth.require(db, ctx, org, 'projects.manage');
      const project = await db.insert<Project>('projects', input);
      await this.audit.record(db, ctx, 'projects.create', {
        organizationId: org,
        scope: { projectId: project.id },
        resourceId: project.id,
      });
      return project;
    });
  }

  change(
    ctx: RequestContext,
    org: string,
    id: string,
    input: { name?: string; revision?: number; remove?: boolean },
  ) {
    return this.auth.run(ctx, org, input.remove ? 'projects.delete' : 'projects.update', async (db) => {
      const row = await requireProject(db, { id });
      const scope = { projectId: id };
      await this.auth.require(db, ctx, org, 'projects.manage', scope);
      const fields = input.remove ? { deleted_at: new Date() } : { name: input.name };
      const result = await revise<Project>(db, 'projects', row, input.revision, fields);
      await this.audit.record(db, ctx, input.remove ? 'projects.delete' : 'projects.update', {
        organizationId: org,
        scope,
        resourceId: id,
      });
      return result;
    });
  }
}
