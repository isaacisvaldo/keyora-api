import type { OpenAPIObject } from '@nestjs/swagger';

type Schema = NonNullable<NonNullable<OpenAPIObject['components']>['schemas']>[string];
const uuid = { type: 'string', format: 'uuid' };
const integer = { type: 'integer' };
const text = { type: 'string' };
const boolean = { type: 'boolean' };
const time = { type: 'string', format: 'date-time' };
const nullUuid = { ...uuid, nullable: true };
const nullTime = { ...time, nullable: true };
const ref = (name: string): Schema => ({ $ref: '#/components/schemas/' + name });
const array = (items: Schema): Schema => ({ type: 'array', items });
const shape = (properties: Record<string, Schema>, optional: string[] = []): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
});
const base = { id: uuid, created_at: time, updated_at: time, revision: integer };
const tenant = { ...base, organization_id: uuid };
const scope = { project_id: nullUuid, environment_id: nullUuid };
const resource = { ...tenant, ...scope };
const named = { slug: text, name: text };

const schemas = {
  KeyoraError: shape({ statusCode: integer, code: text, requestId: uuid }),
  AuthTokens: shape(
    {
      accessToken: text,
      refreshToken: text,
      tokenType: { type: 'string', enum: ['Bearer'] },
      expiresIn: integer,
    },
    ['refreshToken'],
  ),
  OidcCodeFlow: shape({ authorizationUrl: { type: 'string', format: 'uri' }, ticket: text, state: text }),
  OidcDeviceFlow: shape(
    {
      ticket: text,
      deviceCode: text,
      userCode: text,
      verificationUri: { type: 'string', format: 'uri' },
      verificationUriComplete: { type: 'string', format: 'uri' },
      expiresIn: integer,
      interval: integer,
    },
    ['verificationUriComplete'],
  ),
  IdentityView: shape(
    {
      id: uuid,
      type: { type: 'string', enum: ['USER', 'MACHINE'] },
      organizationId: uuid,
      sessionId: uuid,
      platformAdmin: boolean,
    },
    ['organizationId'],
  ),
  SessionView: shape({ id: uuid, createdAt: time, expiresAt: time, revokedAt: nullTime, current: boolean }),
  OrganizationView: shape({ ...base, ...named, status: text }),
  MemberView: shape({ ...tenant, user_id: uuid, role_code: text, status: text }),
  MemberSummary: shape({
    id: uuid,
    user_id: uuid,
    role_code: text,
    status: text,
    revision: integer,
    display_name: text,
  }),
  TeamView: shape({ ...tenant, ...named, deleted_at: nullTime }),
  ProjectView: shape({ ...tenant, ...named, deleted_at: nullTime }),
  ProjectMemberView: shape({ ...tenant, project_id: uuid, user_id: uuid, role_code: text }),
  EnvironmentView: shape({
    ...tenant,
    project_id: uuid,
    name: text,
    configuration_version: integer,
    secret_version_count: integer,
    deleted_at: nullTime,
  }),
  EnvironmentWithKey: { allOf: [ref('EnvironmentView'), shape({ key: ref('KeyView') })] },
  SecretMetadataView: shape({
    id: uuid,
    environmentId: uuid,
    name: text,
    version: integer,
    tags: array(text),
    expiresAt: nullTime,
    disabled: boolean,
    revision: integer,
    createdAt: time,
    updatedAt: time,
  }),
  SecretVersionView: shape({
    id: uuid,
    version: integer,
    keyVersionId: uuid,
    algorithmVersion: integer,
    createdAt: time,
  }),
  EnvironmentComparison: shape({ onlyInSource: array(text), onlyInTarget: array(text), inBoth: array(text) }),
  BulkDeleteResult: shape({ deleted: integer }),
  KeyView: shape({ id: uuid, environmentId: uuid, activeVersion: ref('KeyVersionView') }),
  KeyVersionView: shape({ id: uuid, version: integer, status: text, createdAt: time, usage: integer }),
  RotationJobView: shape({
    ...tenant,
    key_id: uuid,
    target_version: integer,
    status: text,
    processed: integer,
    reason_code: { ...text, nullable: true },
  }),
  RewrapResult: shape({ processed: integer, nextAfterVersion: { ...integer, nullable: true } }),
  KeyProviderView: shape({ ...tenant, kind: text, key_ref: text, status: text }),
  PolicyView: shape({
    ...resource,
    secret_id: nullUuid,
    name: text,
    permission: text,
    effect: text,
    source_ip: { ...text, nullable: true },
    starts_at: nullTime,
    expires_at: nullTime,
  }),
  MachineView: shape({
    ...resource,
    name: text,
    expires_at: time,
    status: text,
    permissions: array(text),
    last_access_at: nullTime,
    issuer: { ...text, nullable: true },
    subject: { ...text, nullable: true },
    audience: { ...text, nullable: true },
  }),
  MachineCredential: shape({ credential: text, expiresAt: time }),
  AccessRequestView: shape({
    ...resource,
    user_id: uuid,
    secret_id: nullUuid,
    status: text,
    permission: text,
    reason: text,
    expires_at: time,
    duration_minutes: integer,
  }),
  AuditEventView: shape({
    ...base,
    organization_id: nullUuid,
    ...scope,
    request_id: uuid,
    actor_id: nullUuid,
    actor_type: text,
    action: text,
    resource_id: nullUuid,
    ip: { ...text, nullable: true },
    user_agent: { ...text, nullable: true },
    result: text,
    reason_code: { ...text, nullable: true },
  }),
  NotificationView: shape({ ...tenant, kind: text, user_id: uuid, resource_id: uuid, read_at: nullTime }),
  IntegrationView: shape({ ...tenant, name: text, kind: text, status: text }),
  SettingsView: shape({ rotationDays: integer }),
  DashboardView: shape({
    projects: integer,
    environments: integer,
    pendingRequests: integer,
    securityEvents: integer,
    protectedSecrets: integer,
    activeKeys: integer,
    activeMembers: integer,
    machineIdentities: integer,
    serviceAccounts: integer,
    activeSessions: integer,
    expiringSecrets: integer,
    keysDue: integer,
    deniedAttempts: integer,
    queriesLast24h: integer,
    distribution: array(shape({ id: uuid, name: text, projectId: uuid, count: integer })),
  }),
  RoleView: shape({ code: text, permissions: array(text) }),
  Liveness: shape({ status: { type: 'string', enum: ['live'] } }),
  Readiness: shape({
    status: { type: 'string', enum: ['ready', 'unavailable'] },
    checks: shape({ database: boolean, redis: boolean, queue: boolean, provider: boolean }),
  }),
} satisfies Record<string, Schema>;

const groups: Record<keyof typeof schemas, readonly string[]> = {
  KeyoraError: [],
  AuthTokens: ['Auth_complete', 'Auth_poll', 'Auth_workload', 'Auth_refresh', 'ServiceAccounts_service'],
  OidcCodeFlow: ['Auth_start'],
  OidcDeviceFlow: ['Auth_device'],
  IdentityView: ['Auth_me'],
  SessionView: ['Sessions_list[]'],
  OrganizationView: [
    'Organizations_list[]',
    'Organizations_create',
    'Organizations_get',
    'Organizations_update',
  ],
  MemberSummary: ['Users_memberList[]'],
  MemberView: ['Users_memberAdd', 'Users_memberChange'],
  TeamView: ['Teams_list[]', 'Teams_create'],
  ProjectView: [
    'Projects_list[]',
    'Runtime_projectList[]',
    'Projects_create',
    'Projects_get',
    'Projects_update',
  ],
  ProjectMemberView: ['Projects_member'],
  EnvironmentView: ['Environments_list[]', 'Environments_update', 'Runtime_environmentList[]'],
  EnvironmentWithKey: ['Environments_create'],
  SecretMetadataView: [
    'Secrets_list[]',
    'Secrets_create',
    'Secrets_import[]',
    'Secrets_promote',
    'Secrets_update',
    'Versions_restore',
  ],
  SecretVersionView: ['Versions_list[]'],
  EnvironmentComparison: ['Secrets_compare'],
  BulkDeleteResult: ['Secrets_bulkDelete'],
  KeyView: ['Keys_list[]', 'Keys_initialize[]'],
  KeyVersionView: ['Keys_versions[]'],
  RotationJobView: ['Keys_rotate', 'Keys_job'],
  RewrapResult: ['Keys_rewrap'],
  KeyProviderView: ['KeyProviders_list[]', 'KeyProviders_select'],
  PolicyView: ['Policies_list[]', 'Policies_create'],
  MachineView: ['Machines_list[]', 'Machines_create', 'Machines_update'],
  MachineCredential: ['Machines_credential'],
  AccessRequestView: [
    'Access_list[]',
    'Access_create',
    'Approvals_approve',
    'Approvals_reject',
    'Approvals_revoke',
  ],
  AuditEventView: ['Audit_audit[]', 'Security_security[]', 'Dashboard_activity[]'],
  NotificationView: ['Notifications_notifications[]', 'Notifications_markRead'],
  IntegrationView: ['Integrations_integrations[]', 'Integrations_addIntegration'],
  SettingsView: ['Settings_settings', 'Settings_updateSettings'],
  DashboardView: ['Dashboard_summary'],
  RoleView: ['Roles_roles[]'],
  Liveness: ['Health_live'],
  Readiness: ['Health_ready'],
};

export function documentResponses(document: OpenAPIObject) {
  document.components ??= {};
  document.components.schemas = { ...document.components.schemas, ...schemas };
  const responseSchemas = new Map<string, Schema>();
  for (const [name, ops] of Object.entries(groups)) {
    for (const op of ops) {
      const multiple = op.endsWith('[]');
      responseSchemas.set(multiple ? op.slice(0, -2) : op, multiple ? array(ref(name)) : ref(name));
    }
  }
  responseSchemas.set('Permissions_permissions', array(text));
  for (const path of Object.values(document.paths)) {
    for (const method of ['get', 'post', 'patch', 'delete'] as const) {
      const operation = path[method];
      if (!operation) continue;
      const id = operation.operationId ?? '';
      for (const [status, response] of Object.entries(operation.responses)) {
        if (
          !response ||
          !status.startsWith('2') ||
          status === '204' ||
          '$ref' in response ||
          response.content
        )
          continue;
        if (id === 'Health_metrics') {
          response.content = { 'text/plain': { schema: text } };
        } else {
          const schema = responseSchemas.get(id);
          if (!schema) throw new Error('OpenAPI response schema required for ' + id);
          response.content = { 'application/json': { schema } };
        }
      }
      if (id === 'Auth_device')
        operation.responses['501'] = {
          description: 'O fornecedor de identidade não suporta Device Authorization',
          content: { 'application/json': { schema: ref('KeyoraError') } },
        };
      for (const [code, description] of Object.entries({
        '400': 'Pedido inválido',
        '401': 'Autenticação requerida',
        '403': 'Acesso recusado',
        '404': 'Recurso indisponível',
        '409': 'Conflito de estado',
        '413': 'Limite de tamanho excedido',
        '429': 'Limite de pedidos excedido',
        '503': 'Dependência indisponível',
        '504': 'Prazo excedido',
      })) {
        operation.responses[code] ??= {
          description,
          content: {
            'application/json': {
              schema: ref(id === 'Health_ready' && code === '503' ? 'Readiness' : 'KeyoraError'),
            },
          },
        };
      }
    }
  }
}
