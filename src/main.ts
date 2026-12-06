import 'dotenv/config';
import { application } from './application';
import { settings } from './config/environment';
import { AppDataSource, options } from './database/data-source';
import { Audit } from './modules/audit/application/use-cases/audit';
import { Oidc } from './modules/auth/infrastructure/oidc';
import { JobLifecycle } from './modules/jobs/jobs.module';
import { Jobs } from './modules/jobs/infrastructure/jobs';
import { Keys } from './modules/key-management/application/use-cases/keys';
import { ConfiguredProviders } from './modules/key-providers/infrastructure/providers';
import { startTracing, Telemetry } from './shared/infrastructure/observability';
import { TypeOrmUnitOfWork } from './shared/infrastructure/persistence/typeorm-unit-of-work';
import { RedisCache } from './shared/infrastructure/redis/redis';

async function start() {
  const config = settings();
  if (!options.url) throw new Error('DATABASE_URL_FILE is required');
  const stopTracing = await startTracing();
  const telemetry = new Telemetry(config);
  const providers = new ConfiguredProviders(config.kind, config.keyRef);
  const cache = new RedisCache(config.redisUrl);
  const oidc = new Oidc(config.issuers, cache);
  await AppDataSource.initialize();
  const uow = new TypeOrmUnitOfWork(AppDataSource);
  let jobs: Jobs | undefined;
  const app = await application(config, {
    uow,
    cache,
    providers,
    oidc,
    telemetry,
    queueStatus: async () => {
      if (!jobs) throw new Error('Queues have not started');
      await jobs.ready();
    },
  });
  jobs = new Jobs(config, uow, app.get(Keys), app.get(Audit), (name) => telemetry.failure(name));
  await app.get(JobLifecycle).start(jobs);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    try {
      await app.close();
      cache.client.disconnect();
      await AppDataSource.destroy();
      await stopTracing?.();
    } catch {
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', () => void close());
  process.once('SIGINT', () => void close());
  await app.listen(config.port, process.env.HOST ?? '127.0.0.1');
  process.stdout.write(JSON.stringify({ event: 'keyora.started', port: config.port }) + '\n');
}

void start().catch(() => {
  process.stderr.write(JSON.stringify({ event: 'keyora.startup_failed' }) + '\n');
  process.exit(1);
});
