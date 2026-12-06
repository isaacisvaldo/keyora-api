import { randomUUID } from 'node:crypto';
import { AppDataSource } from '../database/data-source';
import { Audit } from '../modules/audit/application/use-cases/audit';
import { Keys } from '../modules/key-management/application/use-cases/keys';
import { ConfiguredProviders } from '../modules/key-providers/infrastructure/providers';
import { Authorization } from '../modules/policies/application/use-cases/authorization';
import { Environment } from '../shared/application/resources';
import { TypeOrmUnitOfWork } from '../shared/infrastructure/persistence/typeorm-unit-of-work';

async function recover() {
  if (process.argv[2] !== '--isolated-restore') throw new Error('Confirm isolated restore');
  const kind =
    process.env.KEYORA_KEY_PROVIDER ?? (process.env.NODE_ENV === 'production' ? 'aws-kms' : 'local');
  const keyRef =
    kind === 'local'
      ? 'local-development-v1'
      : ((kind === 'openbao' ? process.env.KEYORA_OPENBAO_KEY : process.env.KEYORA_KMS_KEY_ARN) ?? '');
  const providers = new ConfiguredProviders(kind, keyRef);
  await AppDataSource.initialize();
  const uow = new TypeOrmUnitOfWork(AppDataSource);
  const audit = new Audit(uow);
  const keys = new Keys(providers, uow, new Authorization(uow, audit), audit);
  try {
    const rows = await uow.global(async (db) => {
      await db.query('UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL');
      await db.query('UPDATE service_account_credentials SET used_at = now() WHERE used_at IS NULL');
      await db.query("UPDATE access_requests SET status = 'REVOKED' WHERE status IN ('APPROVED','PENDING')");
      await audit.record(db, { requestId: randomUUID(), system: true }, 'recovery.sessions.revoked');
      return db.query<{ id: string; organization_id: string; environment_id: string }>(
        'SELECT id,organization_id,environment_id FROM encryption_keys ORDER BY organization_id,id',
      );
    });
    for (const row of rows) {
      await uow.recoverTenant(row.organization_id, async (db) => {
        const env = await db.one<Environment>('environments', { id: row.environment_id });
        if (!env) throw new Error('Inconsistent recovery state');
        await keys.recover(db, env, row.id);
      });
    }
    process.stdout.write(JSON.stringify({ event: 'recovery.rekeyed', environments: rows.length }) + '\n');
  } finally {
    await AppDataSource.destroy();
  }
}

void recover().catch(() => {
  process.stderr.write(
    'Recuperação incompleta. Mantenha os escritores desligados e verifique a configuração e o acesso ao provider.\n',
  );
  process.exitCode = 1;
});
