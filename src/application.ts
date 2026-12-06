import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import type { Provider } from '@nestjs/common';
import { Config } from './config/environment';
import { AppModule } from './app.module';
import { Cache } from './shared/application/ports/cache';
import { UnitOfWork } from './shared/application/ports/persistence';
import { Telemetry } from './shared/infrastructure/observability';
import { configureHttp, apiDocument } from './shared/presentation/http/configure-http';
import { SecurityGuard } from './shared/presentation/http/security.guard';
import { AccessRequests } from './modules/access-requests/application/use-cases/access-requests';
import { Audit } from './modules/audit/application/use-cases/audit';
import { Auth } from './modules/auth/application/use-cases/auth';
import type { IdentityProvider } from './modules/auth/application/ports/identity';
import { Overview } from './modules/dashboard/application/use-cases/overview';
import { Environments } from './modules/environments/application/use-cases/environments';
import { Health } from './modules/health/application/use-cases/health';
import { Keys } from './modules/key-management/application/use-cases/keys';
import { KeyProviderAdmin } from './modules/key-providers/application/administration';
import type { ProviderRegistry } from './modules/key-providers/application/ports/key-management-provider';
import { Machines } from './modules/machine-identities/application/use-cases/machines';
import { Organizations } from './modules/organizations/application/use-cases/organizations';
import { Authorization } from './modules/policies/application/use-cases/authorization';
import { Policies } from './modules/policies/application/use-cases/policies';
import { Projects } from './modules/projects/application/use-cases/projects';
import { Runtime } from './modules/runtime/application/use-cases/runtime';
import { EnvironmentSecrets } from './modules/secrets/application/use-cases/environment-secrets';
import { Secrets } from './modules/secrets/application/use-cases/secrets';
import { SecretVersions } from './modules/secret-versions/application/use-cases/versions';
import { Sessions } from './modules/sessions/application/use-cases/sessions';
import { Teams } from './modules/teams/application/use-cases/teams';
import { Members } from './modules/users/application/use-cases/members';

const TOKENS = [
  AccessRequests,
  Audit,
  Auth,
  Overview,
  Environments,
  Health,
  Keys,
  KeyProviderAdmin,
  Machines,
  Organizations,
  Authorization,
  Policies,
  Projects,
  Runtime,
  Secrets,
  EnvironmentSecrets,
  SecretVersions,
  Sessions,
  Teams,
  Members,
  Telemetry,
];

export interface Dependencies {
  uow: UnitOfWork;
  cache: Cache;
  providers: ProviderRegistry;
  oidc: IdentityProvider;
  queueStatus(): Promise<void>;
  telemetry: Telemetry;
}

export function applicationProviders(config: Config, deps: Dependencies): Provider[] {
  const { uow, cache, providers, telemetry, oidc, queueStatus } = deps;
  const audit = new Audit(uow);
  const auth = new Authorization(uow, audit);
  const sessions = new Sessions(uow, cache, audit);
  const keys = new Keys(providers, uow, auth, audit);
  const secrets = new Secrets(auth, audit, keys);
  return [
    [Audit, audit],
    [Authorization, auth],
    [Sessions, sessions],
    [Keys, keys],
    [KeyProviderAdmin, new KeyProviderAdmin(auth, audit, providers)],
    [Secrets, secrets],
    [EnvironmentSecrets, new EnvironmentSecrets(auth, audit, keys, secrets)],
    [Auth, new Auth(oidc, uow, sessions, audit)],
    [Projects, new Projects(auth, audit)],
    [Organizations, new Organizations(uow, auth, audit, providers, config.registration)],
    [
      Members,
      new Members(
        auth,
        audit,
        new Set(config.issuers.filter((item) => item.clientId).map((item) => item.issuer)),
      ),
    ],
    [Teams, new Teams(auth, audit)],
    [Environments, new Environments(auth, keys, audit)],
    [SecretVersions, new SecretVersions(auth, audit, secrets, keys)],
    [Runtime, new Runtime(uow, auth, audit, secrets, keys)],
    [Machines, new Machines(auth, audit)],
    [AccessRequests, new AccessRequests(auth, audit)],
    [Policies, new Policies(auth, audit)],
    [Overview, new Overview(auth, audit)],
    [Health, new Health(uow, cache, providers, queueStatus)],
    [Telemetry, telemetry],
  ].map(([provide, useValue]) => ({ provide, useValue }) as Provider);
}

export async function describeApi() {
  const app = await NestFactory.create(
    AppModule.register(TOKENS.map((provide) => ({ provide, useValue: {} }))),
    {
      logger: false,
      bodyParser: false,
      abortOnError: false,
    },
  );
  try {
    app.setGlobalPrefix('api/v1');
    return apiDocument(app);
  } finally {
    await app.close();
  }
}

export async function application(config: Config, deps: Dependencies) {
  const app = await NestFactory.create(AppModule.register(applicationProviders(config, deps)), {
    logger: false,
    bodyParser: false,
    abortOnError: false,
  });
  configureHttp(
    app,
    config,
    deps.telemetry,
    new SecurityGuard(deps.cache, app.get(Sessions), app.get(Audit)),
  );
  if (config.swagger) SwaggerModule.setup('api/v1/docs', app, apiDocument(app));
  await app.init();
  return app;
}
