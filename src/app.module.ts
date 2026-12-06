import { DynamicModule, Global, Module, Provider } from '@nestjs/common';
import { UsersModule } from './modules/users/users.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { ServiceAccountsModule } from './modules/service-accounts/service-accounts.module';
import { EncryptionModule } from './modules/encryption/encryption.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { AuthModule } from './modules/auth/auth.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { TeamsModule } from './modules/teams/teams.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { EnvironmentsModule } from './modules/environments/environments.module';
import { SecretsModule } from './modules/secrets/secrets.module';
import { SecretVersionsModule } from './modules/secret-versions/secret-versions.module';
import { KeyProvidersModule } from './modules/key-providers/key-providers.module';
import { KeyManagementModule } from './modules/key-management/key-management.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { MachineIdentitiesModule } from './modules/machine-identities/machine-identities.module';
import { SessionsModule } from './modules/sessions/sessions.module';
import { AccessRequestsModule } from './modules/access-requests/access-requests.module';
import { RuntimeModule } from './modules/runtime/runtime.module';
import { AuditModule } from './modules/audit/audit.module';
import { SecurityModule } from './modules/security/security.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { SettingsModule } from './modules/settings/settings.module';
import { RolesModule } from './modules/roles/roles.module';
import { PermissionsModule } from './modules/permissions/permissions.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { HealthModule } from './modules/health/health.module';

@Global()
@Module({})
class UseCasesModule {
  static register(providers: Provider[]): DynamicModule {
    return {
      module: UseCasesModule,
      providers,
      exports: providers.map((provider) => {
        if (typeof provider === 'function') return provider;
        return provider.provide;
      }),
    };
  }
}

@Module({})
export class AppModule {
  static register(providers: Provider[]): DynamicModule {
    return {
      module: AppModule,
      imports: [
        UseCasesModule.register(providers),
        AuthModule,
        OrganizationsModule,
        UsersModule,
        TeamsModule,
        ProjectsModule,
        EnvironmentsModule,
        SecretsModule,
        SecretVersionsModule,
        EncryptionModule,
        KeyManagementModule,
        KeyProvidersModule,
        PoliciesModule,
        MachineIdentitiesModule,
        SessionsModule,
        ServiceAccountsModule,
        AccessRequestsModule,
        ApprovalsModule,
        RuntimeModule,
        JobsModule,
        AuditModule,
        SecurityModule,
        NotificationsModule,
        IntegrationsModule,
        SettingsModule,
        RolesModule,
        PermissionsModule,
        DashboardModule,
        HealthModule,
      ],
    };
  }
}
