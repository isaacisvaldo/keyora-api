export const permissions = [
  'organizations.manage',
  'projects.manage',
  'environments.manage',
  'secrets.metadata.read',
  'secrets.value.read',
  'secrets.runtime.read',
  'secrets.create',
  'secrets.update',
  'secrets.delete',
  'secrets.import',
  'secrets.versions.restore',
  'secrets.promote',
  'keys.manage',
  'keys.rotate',
  'policies.manage',
  'identities.manage',
  'audit.read',
  'access.request',
  'access.approve',
  'projects.read',
  'environments.read',
] as const;
export type Permission = (typeof permissions)[number];
const read: Permission[] = ['projects.read', 'environments.read', 'secrets.metadata.read'];
const develop: Permission[] = [...read, 'secrets.runtime.read', 'access.request'];
const operate: Permission[] = [
  ...develop,
  'projects.manage',
  'environments.manage',
  'secrets.create',
  'secrets.update',
  'secrets.delete',
  'secrets.import',
  'secrets.versions.restore',
  'secrets.promote',
];
export const roles = {
  PLATFORM_ADMIN: [],
  ORGANIZATION_OWNER: permissions,
  ORGANIZATION_ADMIN: permissions.filter((permission) => permission !== 'secrets.value.read'),
  SECURITY_ADMIN: [
    ...read,
    'keys.manage',
    'keys.rotate',
    'policies.manage',
    'identities.manage',
    'audit.read',
    'access.approve',
  ],
  PROJECT_ADMIN: [...operate, 'access.approve'],
  DEVOPS: [...operate],
  DEVELOPER: develop,
  AUDITOR: [...read, 'audit.read'],
  READ_ONLY: read,
  MEMBER: [],
} satisfies Record<string, readonly Permission[]>;
export type Role = keyof typeof roles;
export const projectRoles: readonly Role[] = ['PROJECT_ADMIN', 'DEVOPS', 'DEVELOPER', 'AUDITOR', 'READ_ONLY'];

export interface Actor {
  id: string;
  type: 'USER' | 'MACHINE';
  sessionId: string;
  accessHash: string;
  organizationId?: string;
  platformAdmin: boolean;
}

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
  actor?: Actor;
  system?: boolean;
  failureAudited?: boolean;
}

export interface Scope {
  projectId?: string;
  environmentId?: string;
  secretId?: string;
}

export class DomainError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
export const missing = () => new DomainError(404, 'RESOURCE_NOT_FOUND');
export const denied = () => new DomainError(403, 'ACCESS_DENIED');
export const conflict = (code: string) => new DomainError(409, code);
export const invalid = (code: string) => new DomainError(400, code);
export const unavailable = (code: string) => new DomainError(503, code);
export const unauthorized = () => new DomainError(401, 'UNAUTHENTICATED');
export const expired = (value: Date | null | undefined, now = new Date()) => value != null && value <= now;
