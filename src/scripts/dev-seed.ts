import { randomUUID } from 'node:crypto';
import { AppDataSource } from '../database/data-source';
import { Audit } from '../modules/audit/application/use-cases/audit';
import { Keys } from '../modules/key-management/application/use-cases/keys';
import { ConfiguredProviders } from '../modules/key-providers/infrastructure/providers';
import { Authorization } from '../modules/policies/application/use-cases/authorization';
import { Secrets } from '../modules/secrets/application/use-cases/secrets';
import { TypeOrmUnitOfWork } from '../shared/infrastructure/persistence/typeorm-unit-of-work';
import type { Environment } from '../shared/application/resources';

async function seed() {
  if (process.env.NODE_ENV === 'production' || process.env.KEYORA_KEY_PROVIDER !== 'local')
    throw new Error('Development only');
  const providers = new ConfiguredProviders('local', 'local-development-v1');
  await AppDataSource.initialize();
  const uow = new TypeOrmUnitOfWork(AppDataSource);
  const audit = new Audit(uow);
  const auth = new Authorization(uow, audit);
  const keys = new Keys(providers, uow, auth, audit);
  const secrets = new Secrets(auth, audit, keys);
  const ctx = { requestId: randomUUID(), system: true };
  try {
    await uow.global(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(87121002)');
      const existing = await db.one<{ id: string }>('organizations', { slug: 'demo-org' });
      const admin = await db.one<{ id: string }>('users', { platform_admin: true, status: 'ACTIVE' });
      if (existing) {
        if (
          admin &&
          !(await db.one('organization_members', { organization_id: existing.id, user_id: admin.id }))
        ) {
          await db.insert('organization_members', {
            organization_id: existing.id,
            user_id: admin.id,
            role_code: 'ORGANIZATION_OWNER',
          });
          await audit.record(db, ctx, 'development.seed.owner', {
            organizationId: existing.id,
            resourceId: admin.id,
          });
        }
        return;
      }
      const user = await db.insert<{ id: string }>('users', { display_name: 'Conta de demonstração' });
      await db.insert('external_identities', {
        user_id: user.id,
        issuer: 'https://identity.example.invalid',
        subject: 'keyora-demo',
      });
      const org = await db.insert<{ id: string }>('organizations', {
        slug: 'demo-org',
        name: 'Demonstração Keyora',
      });
      const organization_id = org.id;
      const provider = await db.insert<{ id: string }>('key_providers', {
        organization_id,
        kind: 'local',
        key_ref: 'local-development-v1',
      });
      await db.insert('organization_settings', { organization_id, default_provider_id: provider.id });
      await db.insert('organization_members', {
        organization_id,
        user_id: user.id,
        role_code: 'ORGANIZATION_OWNER',
      });
      if (admin)
        await db.insert('organization_members', {
          organization_id,
          user_id: admin.id,
          role_code: 'ORGANIZATION_OWNER',
        });
      const project = await db.insert<{ id: string }>('projects', {
        organization_id,
        slug: 'auth-service',
        name: 'Serviço de autenticação',
      });
      const env = await db.insert<Environment>('environments', {
        organization_id,
        project_id: project.id,
        name: 'DEV',
      });
      // Scoped write operations may also participate in this single bootstrap transaction.
      const scoped = {
        ...db,
        one: <T>(table: string, where: Record<string, unknown>) =>
          db.one<T>(table, { ...where, organization_id }),
        insert: <T>(table: string, fields: Record<string, unknown>) =>
          db.insert<T>(table, { ...fields, organization_id }),
        update: db.update.bind(db),
        list: db.list.bind(db),
        remove: db.remove.bind(db),
        query: db.query.bind(db),
        nonce: db.nonce.bind(db),
      };
      await keys.initialize(scoped, ctx, env);
      for (const [name, value] of [
        ['DB_USERNAME', 'example'],
        ['DB_PASSWORD', 'example'],
        ['PORT', '3000'],
      ]) {
        await secrets.insert(scoped, env, { name, value });
      }
      await audit.record(db, ctx, 'development.seed', { organizationId: org.id, resourceId: env.id });
    });
  } finally {
    await AppDataSource.destroy();
  }
}

void seed().catch(() => {
  process.stderr.write('Falha ao criar os dados fictícios.\n');
  process.exitCode = 1;
});
