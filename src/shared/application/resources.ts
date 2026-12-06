import { Fields, Repository } from './ports/persistence';
import { conflict, missing, Scope } from '../domain/model';

export interface RecordBase {
  id: string;
  revision: number;
  created_at: Date;
  updated_at: Date;
}
export interface Organization extends RecordBase {
  slug: string;
  name: string;
  status: string;
}
export interface Project extends RecordBase {
  slug: string;
  name: string;
  organization_id: string;
}
export interface Environment extends RecordBase {
  name: string;
  project_id: string;
  organization_id: string;
  configuration_version: number;
}
export interface Secret extends RecordBase {
  environment_id: string;
  organization_id: string;
  name: string;
  current_version: number;
  tags: string[];
  expires_at: Date | null;
  disabled: boolean;
  deleted_at: Date | null;
}

export async function requireProject(db: Repository, lookup: Fields): Promise<Project> {
  const row = await db.one<Project>('projects', { ...lookup, deleted_at: null });
  if (!row) throw missing();
  return row;
}

export async function requireEnvironment(db: Repository, lookup: Fields): Promise<Environment> {
  const row = await db.one<Environment>('environments', { ...lookup, deleted_at: null });
  if (!row) throw missing();
  await requireProject(db, { id: row.project_id });
  return row;
}

export async function requireSecret(
  db: Repository,
  id: string,
): Promise<{ secret: Secret; environment: Environment }> {
  const secret = await db.one<Secret>('secrets', { id, deleted_at: null });
  if (!secret) throw missing();
  return { secret, environment: await requireEnvironment(db, { id: secret.environment_id }) };
}

export function scopeOf(environment: Environment, secretId?: string): Scope {
  return { projectId: environment.project_id, environmentId: environment.id, secretId };
}

export async function revise<T>(
  db: Repository,
  table: string,
  row: RecordBase,
  revision: number | undefined,
  fields: Fields,
): Promise<T> {
  const updated = await db.update<T>(table, { id: row.id, revision: revision ?? row.revision }, fields);
  if (!updated) throw conflict('STALE_REVISION');
  return updated;
}

export function secretView(secret: Secret) {
  return {
    id: secret.id,
    environmentId: secret.environment_id,
    name: secret.name,
    version: secret.current_version,
    tags: secret.tags,
    expiresAt: secret.expires_at,
    disabled: secret.disabled,
    revision: secret.revision,
    createdAt: secret.created_at,
    updatedAt: secret.updated_at,
  };
}
