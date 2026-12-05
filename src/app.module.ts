import { DynamicModule, Global, Module, Provider } from '@nestjs/common';
import { AuthModule } from './modules/auth/auth.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { TeamsModule } from './modules/teams/teams.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { EnvironmentsModule } from './modules/environments/environments.module';
import { SecretsModule } from './modules/secrets/secrets.module';
import { SecretVersionsModule } from './modules/secret-versions/secret-versions.module';
import { KeyManagementModule } from './modules/key-management/key-management.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { MachineIdentitiesModule } from './modules/machine-identities/machine-identities.module';
import { SessionsModule } from './modules/sessions/sessions.module';
import { AccessRequestsModule } from './modules/access-requests/access-requests.module';
import { RuntimeModule } from './modules/runtime/runtime.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { HealthModule } from './modules/health/health.module';

@Global()
@Module({})
class UseCasesModule {
  static register(providers: Provider[]): DynamicModule {
    return {
      module: UseCasesModule,
      providers,
      exports: providers.map(provider => {
        if (typeof provider === 'function') return provider;
        return provider.provide;
      }),
    };
  }
}

@Module({})
export class AppModule {
  static register(providers: Provider[]): DynamicModule {
    return { module: AppModule, imports: [
      UseCasesModule.register(providers),
      AuthModule, OrganizationsModule, TeamsModule, ProjectsModule, EnvironmentsModule, SecretsModule,
      SecretVersionsModule, KeyManagementModule, PoliciesModule, MachineIdentitiesModule,
      SessionsModule, AccessRequestsModule, RuntimeModule, DashboardModule, HealthModule,
    ] };
  }
}
