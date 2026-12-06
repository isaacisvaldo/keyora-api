import { MigrationInterface, QueryRunner } from 'typeorm';

const stamp =
  'created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)';
const id = 'id uuid PRIMARY KEY DEFAULT gen_random_uuid()';
const human = 'user_id uuid NOT NULL REFERENCES users(id)';
const tenant = 'organization_id uuid NOT NULL REFERENCES organizations(id), UNIQUE (organization_id, id)';
const fk = (columns: string, target: string, refs = columns) =>
  `FOREIGN KEY (organization_id, ${columns}) REFERENCES ${target}(organization_id, ${refs})`;
const scope = `project_id uuid, environment_id uuid, ${fk('project_id', 'projects', 'id')},
  ${fk('project_id, environment_id', 'environments', 'project_id, id')},
  CHECK (environment_id IS NULL OR project_id IS NOT NULL)`;
const active = "status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED'))";
const slug = "slug text NOT NULL CHECK (slug ~ '^[a-z][a-z0-9-]{1,62}$')";
const dbRole = "role_code text NOT NULL REFERENCES roles(code) CHECK (role_code <> 'PLATFORM_ADMIN')";

export const tables = {
  organizations: `${slug} UNIQUE, name text NOT NULL, ${active}`,
  users: `display_name text NOT NULL, ${active}, platform_admin boolean NOT NULL DEFAULT false`,
  external_identities: `${human}, issuer text NOT NULL, subject text NOT NULL, ${active}, UNIQUE (issuer, subject)`,
  roles: 'code text NOT NULL UNIQUE, description text NOT NULL',
  permissions: 'code text NOT NULL UNIQUE',
  role_permissions:
    'role_code text NOT NULL REFERENCES roles(code), permission_code text NOT NULL REFERENCES permissions(code), UNIQUE (role_code, permission_code)',
  organization_members: `${tenant}, ${human}, ${dbRole}, ${active}, UNIQUE (organization_id, user_id)`,
  teams: `${tenant}, ${slug}, name text NOT NULL, deleted_at timestamptz, UNIQUE (organization_id, slug)`,
  team_members: `${tenant}, team_id uuid NOT NULL, user_id uuid NOT NULL, ${fk('team_id', 'teams', 'id')},
    ${fk('user_id', 'organization_members')}, UNIQUE (organization_id, team_id, user_id)`,
  projects: `${tenant}, ${slug}, name text NOT NULL, deleted_at timestamptz, UNIQUE (organization_id, slug)`,
  project_members: `${tenant}, project_id uuid NOT NULL, user_id uuid NOT NULL, ${dbRole}, ${fk('project_id', 'projects', 'id')},
    ${fk('user_id', 'organization_members')}, UNIQUE (organization_id, project_id, user_id)`,
  environments: `${tenant}, project_id uuid NOT NULL, name text NOT NULL CHECK (name ~ '^[A-Z][A-Z0-9_-]{0,62}$'),
    ${fk('project_id', 'projects', 'id')}, UNIQUE (organization_id, project_id, name), UNIQUE (organization_id, project_id, id),
    configuration_version integer NOT NULL DEFAULT 1, secret_version_count integer NOT NULL DEFAULT 0
      CHECK (secret_version_count BETWEEN 0 AND 100000), deleted_at timestamptz`,
  key_providers: `${tenant}, kind text NOT NULL CHECK (kind IN ('aws-kms','local','openbao')), key_ref text NOT NULL,
    ${active}, UNIQUE (organization_id, kind, key_ref)`,
  encryption_keys: `${tenant}, environment_id uuid NOT NULL, ${fk('environment_id', 'environments', 'id')},
    UNIQUE (organization_id, environment_id), UNIQUE (organization_id, environment_id, id)`,
  encryption_key_versions: `${tenant}, key_id uuid NOT NULL, environment_id uuid NOT NULL, provider_id uuid NOT NULL,
    ${fk('environment_id, key_id', 'encryption_keys', 'environment_id, id')}, ${fk('provider_id', 'key_providers', 'id')},
    UNIQUE (organization_id, environment_id, id), UNIQUE (organization_id, key_id, number),
    number integer NOT NULL CHECK (number > 0), wrapped_dek bytea NOT NULL, key_ref text NOT NULL,
    status text NOT NULL CHECK (status IN ('ACTIVE','MIGRATING','RETIRED')),
    write_count integer NOT NULL DEFAULT 0 CHECK (write_count BETWEEN 0 AND 1048576)`,
  secrets: `${tenant}, environment_id uuid NOT NULL, ${fk('environment_id', 'environments', 'id')},
    UNIQUE (organization_id, environment_id, id),
    name text NOT NULL CHECK (name ~ '^[A-Za-z_][A-Za-z0-9_]{0,127}$'),
    current_version integer NOT NULL DEFAULT 1, tags jsonb NOT NULL DEFAULT '[]', expires_at timestamptz,
    disabled boolean NOT NULL DEFAULT false, deleted_at timestamptz`,
  secret_versions: `${tenant}, environment_id uuid NOT NULL, secret_id uuid NOT NULL, key_version_id uuid NOT NULL,
    ${fk('environment_id, secret_id', 'secrets', 'environment_id, id')},
    ${fk('environment_id, key_version_id', 'encryption_key_versions', 'environment_id, id')},
    UNIQUE (organization_id, secret_id, number), number integer NOT NULL CHECK (number > 0),
    ciphertext bytea NOT NULL, iv bytea NOT NULL CHECK (octet_length(iv) = 12),
    auth_tag bytea NOT NULL CHECK (octet_length(auth_tag) = 16),
    algorithm_version integer NOT NULL CHECK (algorithm_version = 1)`,
  access_policies: `${tenant}, ${scope}, name text NOT NULL, permission text NOT NULL REFERENCES permissions(code),
    effect text NOT NULL CHECK (effect IN ('ALLOW','DENY','REQUIRE_APPROVAL')), secret_id uuid,
    ${fk('environment_id, secret_id', 'secrets', 'environment_id, id')},
    CHECK (secret_id IS NULL OR environment_id IS NOT NULL), source_ip inet, starts_at timestamptz, expires_at timestamptz,
    CHECK (starts_at IS NULL OR expires_at IS NULL OR starts_at < expires_at)`,
  machine_identities: `${tenant}, ${scope}, name text NOT NULL, issuer text, subject text, audience text,
    CHECK ((issuer IS NULL AND subject IS NULL AND audience IS NULL) OR
      (issuer IS NOT NULL AND subject IS NOT NULL AND audience IS NOT NULL)),
    UNIQUE (organization_id, issuer, subject, audience), permissions jsonb NOT NULL,
    ${active}, expires_at timestamptz NOT NULL, last_access_at timestamptz`,
  policy_bindings: `${tenant}, policy_id uuid NOT NULL, user_id uuid, team_id uuid, machine_id uuid,
    ${fk('policy_id', 'access_policies', 'id')}, ${fk('user_id', 'organization_members')},
    ${fk('team_id', 'teams', 'id')}, ${fk('machine_id', 'machine_identities', 'id')},
    CHECK (num_nonnulls(user_id, team_id, machine_id) <= 1),
    UNIQUE NULLS NOT DISTINCT (organization_id, policy_id, user_id, team_id, machine_id)`,
  service_accounts: `${tenant}, machine_id uuid NOT NULL, ${fk('machine_id', 'machine_identities', 'id')},
    UNIQUE (organization_id, machine_id), UNIQUE (organization_id, machine_id, id)`,
  service_account_credentials: `${tenant}, account_id uuid NOT NULL, ${fk('account_id', 'service_accounts', 'id')},
    verifier text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, used_at timestamptz`,
  sessions: `organization_id uuid REFERENCES organizations(id), user_id uuid REFERENCES users(id),
    machine_id uuid, external_identity_id uuid REFERENCES external_identities(id), ${fk('machine_id', 'machine_identities', 'id')}, CHECK (num_nonnulls(user_id, machine_id) = 1),
    CHECK ((user_id IS NULL) = (external_identity_id IS NULL)),
    CHECK ((machine_id IS NULL) = (organization_id IS NULL)),
    access_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, access_expires_at timestamptz NOT NULL,
    revoked_at timestamptz`,
  refresh_tokens:
    'session_id uuid NOT NULL REFERENCES sessions(id), verifier text NOT NULL UNIQUE, used_at timestamptz, expires_at timestamptz NOT NULL',
  access_requests: `${tenant}, ${scope}, user_id uuid NOT NULL, ${fk('user_id', 'organization_members')}, secret_id uuid,
    ${fk('environment_id, secret_id', 'secrets', 'environment_id, id')}, CHECK (secret_id IS NULL OR environment_id IS NOT NULL),
    permission text NOT NULL REFERENCES permissions(code), reason text NOT NULL,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED','REVOKED')),
    duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 480), expires_at timestamptz NOT NULL`,
  approvals: `${tenant}, request_id uuid NOT NULL, user_id uuid NOT NULL, ${fk('request_id', 'access_requests', 'id')},
    ${fk('user_id', 'organization_members')}, decision text NOT NULL CHECK (decision IN ('APPROVED','REJECTED')), UNIQUE (organization_id, request_id)`,
  audit_logs: `organization_id uuid REFERENCES organizations(id), request_id uuid NOT NULL, actor_id uuid, actor_type text NOT NULL,
    project_id uuid, environment_id uuid, action text NOT NULL, resource_id uuid, ip inet, user_agent text,
    result text NOT NULL CHECK (result IN ('SUCCESS','DENIED','FAILED')), reason_code text`,
  security_events: `organization_id uuid REFERENCES organizations(id), audit_id uuid NOT NULL UNIQUE REFERENCES audit_logs(id), code text NOT NULL`,
  rotation_jobs: `${tenant}, key_id uuid NOT NULL, ${fk('key_id', 'encryption_keys', 'id')},
    target_version integer NOT NULL, FOREIGN KEY (organization_id, key_id, target_version) REFERENCES encryption_key_versions(organization_id, key_id, number),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RUNNING','FAILED','COMPLETED','SUPERSEDED')),
    processed integer NOT NULL DEFAULT 0, reason_code text`,
  integrations: `${tenant}, name text NOT NULL, kind text NOT NULL, ${active}, UNIQUE (organization_id, name)`,
  notifications: `${tenant}, user_id uuid NOT NULL, ${fk('user_id', 'organization_members')},
    kind text NOT NULL, resource_id uuid NOT NULL, read_at timestamptz`,
  organization_settings: `${tenant}, UNIQUE (organization_id), default_provider_id uuid NOT NULL,
    ${fk('default_provider_id', 'key_providers', 'id')}, rotation_days integer NOT NULL DEFAULT 90 CHECK (rotation_days BETWEEN 1 AND 365)`,
  audit_exports: 'audit_id uuid NOT NULL UNIQUE REFERENCES audit_logs(id), exported_at timestamptz',
} as const;

export class InitialSchema1796428800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE SEQUENCE keyora_nonce AS bigint MINVALUE 1 NO CYCLE');
    for (const [name, columns] of Object.entries(tables)) {
      await queryRunner.query(`CREATE TABLE ${name} (${id}, ${columns}, ${stamp})`);
      if (columns.includes('organization_id')) {
        await queryRunner.query(
          `CREATE INDEX ${name}_tenant_idx ON ${name} (organization_id, created_at DESC)`,
        );
      }
    }
    await queryRunner.query(`
      CREATE UNIQUE INDEX secret_live_name ON secrets (organization_id, environment_id, name) WHERE deleted_at IS NULL;
      CREATE UNIQUE INDEX encryption_key_active ON encryption_key_versions (organization_id, key_id) WHERE status = 'ACTIVE';
      CREATE UNIQUE INDEX rotation_job_active ON rotation_jobs (organization_id, key_id) WHERE status IN ('PENDING','RUNNING','FAILED');
      CREATE INDEX secret_key_references ON secret_versions (organization_id, key_version_id);
      CREATE INDEX pending_audit_export ON audit_exports (created_at, id) WHERE exported_at IS NULL;
      ALTER TABLE secrets ADD CONSTRAINT secret_current_version_fk
        FOREIGN KEY (organization_id, id, current_version)
        REFERENCES secret_versions (organization_id, secret_id, number) DEFERRABLE INITIALLY DEFERRED;
      CREATE FUNCTION keyora_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'append-only relation' USING ERRCODE = '42501';
      END; $$;
      CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs
        FOR EACH STATEMENT EXECUTE FUNCTION keyora_append_only();
      CREATE TRIGGER security_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON security_events
        FOR EACH STATEMENT EXECUTE FUNCTION keyora_append_only();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE secrets DROP CONSTRAINT secret_current_version_fk');
    for (const name of Object.keys(tables).reverse()) await queryRunner.query(`DROP TABLE ${name}`);
    await queryRunner.query('DROP FUNCTION keyora_append_only(); DROP SEQUENCE keyora_nonce');
  }
}
