import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { application, describeApi } from '../src/application';
import type { Config } from '../src/config/environment';
import { Oidc } from '../src/modules/auth/infrastructure/oidc';
import { Keys } from '../src/modules/key-management/application/use-cases/keys';
import { LocalDevelopmentProvider } from '../src/modules/key-providers/infrastructure/providers';
import { Sessions } from '../src/modules/sessions/application/use-cases/sessions';
import { Cache } from '../src/shared/application/ports/cache';
import { unavailable } from '../src/shared/domain/model';
import { Telemetry } from '../src/shared/infrastructure/observability';
import { TypeOrmUnitOfWork } from '../src/shared/infrastructure/persistence/typeorm-unit-of-work';
import { RedisCache } from '../src/shared/infrastructure/redis/redis';
import { database } from './helpers/database';
import { inject } from './helpers/http';

jest.setTimeout(40000);

let persistence: Awaited<ReturnType<typeof database>>;
let uow: TypeOrmUnitOfWork;
let app: INestApplication;
let realCache: RedisCache | undefined;
let failRedis = false;
let failProvider = false;
let failDatabase = false;
const local = new LocalDevelopmentProvider(randomBytes(32));
const state = new Map<string, string>();
const config: Config = {
  production: false,
  port: 3000,
  kind: 'local',
  keyRef: 'local-development-v1',
  redisUrl: 'redis://127.0.0.1:6379/15',
  proxies: [],
  origins: [],
  issuers: [],
  elasticUrl: undefined,
  elasticToken: undefined,
  rotation: true,
  registration: true,
  swagger: false,
};

beforeAll(async () => {
  persistence = await database();
  uow = new TypeOrmUnitOfWork(persistence.ds);
  realCache = process.env.TEST_REDIS_URL ? new RedisCache(process.env.TEST_REDIS_URL) : undefined;
  if (realCache) {
    if (realCache.client.status !== 'ready')
      await new Promise<void>((resolve, reject) => {
        realCache!.client.once('ready', resolve);
        realCache!.client.once('error', reject);
      });
  }
  const check = () => {
    if (failRedis) throw unavailable('REDIS_UNAVAILABLE');
  };
  const cache: Cache = {
    async get(key) {
      check();
      return realCache ? realCache.get(key) : (state.get(key) ?? null);
    },
    async set(key, val, ttl) {
      check();
      if (realCache) await realCache.set(key, val, ttl);
      else state.set(key, val);
    },
    async rate(key, limit, seconds) {
      check();
      return realCache ? realCache.rate(key, limit * 10, seconds) : true;
    },
    async ping() {
      check();
      await realCache?.ping();
    },
    async take(key) {
      check();
      const value = state.get(key);
      state.delete(key);
      return value ?? null;
    },
    async acquire(key) {
      check();
      if (state.has(key)) return false;
      state.set(key, '1');
      return true;
    },
  };
  let pending = Promise.resolve();
  function transaction<T>(work: () => Promise<T>): Promise<T> {
    if (process.env.TEST_DATABASE_URL) return work();
    const result = pending.then(work);
    pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  const guardedUow = {
    global: <T>(execute: Parameters<typeof uow.global<T>>[0]) => {
      if (failDatabase) throw unavailable('DATABASE_UNAVAILABLE');
      return transaction(() => uow.global(execute));
    },
    tenant: <T>(id: string, execute: Parameters<typeof uow.tenant<T>>[1]) => {
      if (failDatabase) throw unavailable('DATABASE_UNAVAILABLE');
      return transaction(() => uow.tenant(id, execute));
    },
  };
  app = await application(config, {
    uow: guardedUow,
    cache,
    oidc: new Oidc([], cache),
    queueStatus: async () => {},
    telemetry: new Telemetry(config),
    providers: {
      canConfigure: (kind, ref) => kind === 'local' && ref === 'local-development-v1',
      defaultKey: () => ({ kind: 'local', keyRef: 'local-development-v1' }),
      get: () => {
        if (failProvider) throw unavailable('KEY_PROVIDER_UNAVAILABLE');
        return local;
      },
    },
  });
});

afterAll(async () => {
  realCache?.client.disconnect();
  if (app) await app.close();
  if (persistence) await persistence.close();
});

function http(method: string, route: string, input?: unknown, access?: string, org?: string) {
  return inject(app, method, '/api/v1' + route, input, {
    ...(access ? { authorization: 'Bearer ' + access } : {}),
    ...(org ? { 'x-organization-id': org } : {}),
  });
}

async function user() {
  const issued = await uow.global(async (db) => {
    const user = await db.insert<{ id: string }>('users', { display_name: 'test identity' });
    const external = await db.insert<{ id: string }>('external_identities', {
      issuer: 'https://issuer.example.invalid',
      subject: user.id,
      user_id: user.id,
    });
    const credentials = await app
      .get(Sessions)
      .issue(db, { requestId: randomUUID() }, { userId: user.id, externalId: external.id });
    return { ...credentials, id: user.id };
  });
  return issued;
}

async function fixture(access: string, slug: string) {
  const org = await http('POST', '/organizations', { slug, name: slug }, access);
  expect(org.status).toBe(201);
  const project = await http(
    'POST',
    '/projects',
    { slug: 'auth-service', name: 'Auth' },
    access,
    org.body.id,
  );
  expect(project.status).toBe(201);
  const env = await http(
    'POST',
    `/projects/${project.body.id}/environments`,
    { name: 'DEV' },
    access,
    org.body.id,
  );
  expect(env.status).toBe(201);
  expect(JSON.stringify(env.body)).not.toMatch(/wrapped_dek|ciphertext|key_ref/);
  return {
    org: org.body.id as string,
    project: project.body.id as string,
    env: env.body.id as string,
    key: env.body.key.id as string,
  };
}

test('tenant and environment isolation, metadata, import, auditing, and plaintext runtime delivery', async () => {
  const a = await user();
  const b = await user();
  const ids = await fixture(a.accessToken, 'example-a');
  const other = await fixture(b.accessToken, 'example-b');
  const sample = 'test-only-value\nmore';
  const imported = await http(
    'POST',
    `/environments/${ids.env}/secrets/import`,
    { format: 'env', content: `ABC="${sample}"` },
    a.accessToken,
    ids.org,
  );
  expect(imported.status).toBe(201);
  expect(JSON.stringify(imported.body)).not.toContain('test-only-value');
  const id = imported.body[0].id;
  const list = await http('GET', `/environments/${ids.env}/secrets`, undefined, a.accessToken, ids.org);
  expect(list.status).toBe(200);
  expect(list.body[0]).toMatchObject({ id, name: 'ABC', version: 1 });
  expect(list.body[0]).not.toHaveProperty('value');
  expect(
    (await http('GET', `/environments/${ids.env}/secrets`, undefined, b.accessToken, other.org)).status,
  ).toBe(404);
  expect((await http('POST', `/secrets/${id}/reveal`, undefined, b.accessToken, ids.org)).status).toBe(404);
  const args = { organization: 'example-a', project: 'auth-service', environment: 'DEV' };
  expect((await http('POST', '/runtime/secrets', args)).status).toBe(401);
  expect((await http('POST', '/runtime/secrets', args, b.accessToken)).status).toBe(404);
  const runtime = await http('POST', '/runtime/secrets', args, a.accessToken);
  expect(runtime.status).toBe(200);
  expect(runtime.headers['cache-control']).toBe('no-store');
  expect(runtime.body).toMatchObject({
    project: 'auth-service',
    environment: 'DEV',
    configurationVersion: 2,
    secrets: { ABC: sample },
  });
  const prod = await http(
    'POST',
    `/projects/${ids.project}/environments`,
    { name: 'PROD' },
    a.accessToken,
    ids.org,
  );
  expect(prod.status).toBe(201);
  const prodConfig = await http('POST', '/runtime/secrets', { ...args, environment: 'PROD' }, a.accessToken);
  expect(prodConfig.body.secrets).toEqual({});
  const persisted = await persistence.ds.query(
    'SELECT ciphertext, iv, auth_tag FROM secret_versions WHERE secret_id = $1',
    [id],
  );
  expect(Buffer.from(persisted[0].ciphertext).includes(Buffer.from(sample))).toBe(false);
  const audit = await http('GET', '/audit-logs', undefined, a.accessToken, ids.org);
  expect(audit.body.some((row: { action: string }) => row.action === 'secrets.runtime.read')).toBe(true);
  expect(JSON.stringify(audit.body)).not.toContain('test-only-value');
  await expect(
    persistence.ds.query('DELETE FROM audit_logs WHERE organization_id = $1', [ids.org]),
  ).rejects.toThrow('append-only');
  await expect(
    persistence.ds.query("INSERT INTO environments(organization_id,project_id,name) VALUES ($1,$2,'CROSS')", [
      other.org,
      ids.project,
    ]),
  ).rejects.toMatchObject({ code: '23503' });
});

test('imports with explicit conflict strategies and reports tenant-scoped dashboard counts', async () => {
  const a = await user();
  const b = await user();
  const primary = await fixture(a.accessToken, 'web-primary');
  const other = await fixture(b.accessToken, 'web-other');
  const endpoint = `/environments/${primary.env}/secrets/import`;
  const send = (content: string, strategy?: string) =>
    http('POST', endpoint, { format: 'env', content, strategy }, a.accessToken, primary.org);
  const first = await send('APP_CONFIG=fixture-initial');
  expect(first.status).toBe(201);
  expect((await send('ROLLED_BACK=fictitious\nAPP_CONFIG=conflict')).status).toBe(409);
  const skipped = await send('APP_CONFIG=fixture-ignored\nNEW_CONFIG=fixture-new', 'skip');
  expect(skipped.status).toBe(201);
  expect(skipped.body.map((row: { name: string }) => row.name)).toEqual(['NEW_CONFIG']);
  const replaced = await send('APP_CONFIG=fixture-replacement', 'replace');
  expect(replaced.status).toBe(201);
  expect(replaced.body[0]).toMatchObject({ id: first.body[0].id, version: 2 });
  expect(replaced.body[0]).not.toHaveProperty('value');
  const revealed = await http('POST', `/secrets/${first.body[0].id}/reveal`, undefined, a.accessToken, primary.org);
  expect(revealed.body.value).toBe('fixture-replacement');
  const overview = await http('GET', '/dashboard/summary', undefined, a.accessToken, primary.org);
  expect(overview.status).toBe(200);
  expect(overview.body).toMatchObject({
    projects: 1, environments: 1, activeKeys: 1, protectedSecrets: 2, activeMembers: 1,
    distribution: [{ id: primary.env, projectId: primary.project, name: 'DEV', count: 2 }],
  });
  expect(JSON.stringify(overview.body)).not.toMatch(/fixture-replacement|fixture-new/);
  const second = await http('GET', '/dashboard/summary', undefined, b.accessToken, other.org);
  expect(second.body).toMatchObject({ protectedSecrets: 0, distribution: [{ id: other.env, count: 0 }] });
  expect((await http('GET', '/dashboard/summary', undefined, b.accessToken, primary.org)).status).toBe(404);
});

test('rotates DEKs idempotently, preserves history, and rejects stale writes', async () => {
  const a = await user();
  const ids = await fixture(a.accessToken, 'rotation-org');
  const created = await http(
    'POST',
    `/environments/${ids.env}/secrets`,
    { name: 'TOKEN', value: 'first' },
    a.accessToken,
    ids.org,
  );
  expect(created.status).toBe(201);
  const path = `/secrets/${created.body.id}`;
  const results = await Promise.all(
    ['second-a', 'second-b'].map((value) =>
      http('PATCH', path, { value, revision: created.body.revision }, a.accessToken, ids.org),
    ),
  );
  expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  const job = await http('POST', `/keys/${ids.key}/rotate`, undefined, a.accessToken, ids.org);
  expect(job.status).toBe(202);
  const retry = await http('POST', `/keys/${ids.key}/rotate`, undefined, a.accessToken, ids.org);
  expect(retry.body.id).toBe(job.body.id);
  const keys = app.get(Keys);
  failProvider = true;
  try {
    await expect(keys.migrateBatch(ids.org, job.body.id)).rejects.toThrow('KEY_PROVIDER_UNAVAILABLE');
  } finally {
    failProvider = false;
  }
  const [state] = await persistence.ds.query('SELECT processed, status FROM rotation_jobs WHERE id = $1', [
    job.body.id,
  ]);
  expect(state).toMatchObject({ processed: 0, status: 'PENDING' });
  expect(await keys.migrateBatch(ids.org, job.body.id)).toBe(false);
  expect(await keys.migrateBatch(ids.org, job.body.id)).toBe(true);
  expect(await keys.migrateBatch(ids.org, job.body.id)).toBe(true);
  const jobResult = await http('GET', `/rotation-jobs/${job.body.id}`, undefined, a.accessToken, ids.org);
  expect(jobResult.body).toMatchObject({ processed: 2, status: 'COMPLETED' });
  const restored = await http('POST', path + '/versions/1/restore', undefined, a.accessToken, ids.org);
  expect(restored.status).toBe(201);
  const value = await http('POST', path + '/reveal', undefined, a.accessToken, ids.org);
  expect(value.body).toMatchObject({ version: 3, value: 'first' });
});

test('checks permissions, JIT approval, separation, expiration and refresh replay', async () => {
  const owner = await user();
  const developer = await user();
  const ids = await fixture(owner.accessToken, 'access-org');
  await uow.tenant(ids.org, (db) =>
    db.insert('organization_members', { user_id: developer.id, role_code: 'DEVELOPER' }),
  );
  const made = await http(
    'POST',
    `/environments/${ids.env}/secrets`,
    { name: 'A', value: 'visible after approval' },
    owner.accessToken,
    ids.org,
  );
  const path = `/secrets/${made.body.id}/reveal`;
  expect((await http('POST', path, undefined, developer.accessToken, ids.org)).status).toBe(403);
  const add = await http(
    'POST',
    '/access-requests',
    {
      projectId: ids.project,
      environmentId: ids.env,
      secretId: made.body.id,
      permission: 'secrets.value.read',
      durationMinutes: 5,
      reason: 'Investigate the deployment.',
    },
    developer.accessToken,
    ids.org,
  );
  expect(add.status).toBe(201);
  const approve = `/access-requests/${add.body.id}/approve`;
  expect((await http('POST', approve, undefined, developer.accessToken, ids.org)).status).toBe(403);
  expect((await http('POST', approve, undefined, owner.accessToken, ids.org)).status).toBe(200);
  const reveal = await http('POST', path, undefined, developer.accessToken, ids.org);
  expect(reveal.body.value).toBe('visible after approval');
  const policy = await http(
    'POST',
    '/policies',
    {
      name: 'Block disclosure',
      projectId: ids.project,
      environmentId: ids.env,
      secretId: made.body.id,
      userId: developer.id,
      permission: 'secrets.value.read',
      effect: 'DENY',
    },
    owner.accessToken,
    ids.org,
  );
  expect(policy.status).toBe(201);
  expect((await http('POST', path, undefined, developer.accessToken, ids.org)).status).toBe(403);
  expect(
    (await http('DELETE', `/policies/${policy.body.id}`, undefined, owner.accessToken, ids.org)).status,
  ).toBe(204);
  await persistence.ds.query(
    "UPDATE access_requests SET expires_at = now() - interval '1 minute' WHERE id = $1",
    [add.body.id],
  );
  expect((await http('POST', path, undefined, developer.accessToken, ids.org)).status).toBe(403);
  const fresh = await http('POST', '/auth/refresh', { refreshToken: developer.refreshToken });
  expect(fresh.status).toBe(200);
  expect((await http('POST', '/auth/refresh', { refreshToken: developer.refreshToken })).status).toBe(401);
  expect((await http('GET', '/auth/me', undefined, fresh.body.accessToken)).status).toBe(401);
});

test('blocks secret release when mandatory dependencies fail, while live still responds', async () => {
  const owner = await user();
  const ids = await fixture(owner.accessToken, 'fail-org');
  const made = await http(
    'POST',
    `/environments/${ids.env}/secrets`,
    { name: 'A', value: 'never in failed replies' },
    owner.accessToken,
    ids.org,
  );
  const path = `/secrets/${made.body.id}/reveal`;
  for (const dependency of ['redis', 'provider', 'database']) {
    failRedis = dependency === 'redis';
    failProvider = dependency === 'provider';
    failDatabase = dependency === 'database';
    try {
      const failed = await http('POST', path, undefined, owner.accessToken, ids.org);
      expect(failed.status).toBe(503);
      expect(JSON.stringify(failed.body)).not.toContain('never in failed replies');
      expect((await http('GET', '/health/live')).status).toBe(200);
      expect((await http('GET', '/health/ready')).status).toBe(503);
    } finally {
      failRedis = false;
      failProvider = false;
      failDatabase = false;
    }
  }
  await persistence.ds.query(`CREATE FUNCTION test_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'test audit unavailable'; END; $$`);
  await persistence.ds.query(
    'CREATE TRIGGER test_reject_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION test_reject_audit()',
  );
  try {
    const failed = await http('POST', path, undefined, owner.accessToken, ids.org);
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain('never in failed replies');
  } finally {
    await persistence.ds.query('DROP TRIGGER test_reject_audit ON audit_logs');
    await persistence.ds.query('DROP FUNCTION test_reject_audit');
  }
});

test('service account bootstrap credentials can be exchanged once and identity revocation takes effect', async () => {
  const owner = await user();
  const ids = await fixture(owner.accessToken, 'workload-org');
  const machine = await http(
    'POST',
    '/machine-identities',
    {
      name: 'ci',
      projectId: ids.project,
      environmentId: ids.env,
      permissions: ['environments.read', 'secrets.runtime.read'],
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    },
    owner.accessToken,
    ids.org,
  );
  expect(machine.status).toBe(201);
  const cred = await http(
    'POST',
    `/machine-identities/${machine.body.id}/credentials`,
    undefined,
    owner.accessToken,
    ids.org,
  );
  expect(cred.status).toBe(201);
  const payload = { organizationId: ids.org, credential: cred.body.credential };
  const attempts = await Promise.all([
    http('POST', '/auth/service-account', payload),
    http('POST', '/auth/service-account', { ...payload, organizationId: ids.org.toUpperCase() }),
  ]);
  expect(attempts.map((result) => result.status).sort()).toEqual([200, 401]);
  const exchange = attempts.find((result) => result.status === 200)!;
  expect(exchange.body).not.toHaveProperty('refreshToken');
  expect((await http('POST', '/auth/service-account', payload)).status).toBe(401);
  const runtime = { organization: 'workload-org', project: 'auth-service', environment: 'DEV' };
  expect((await http('POST', '/runtime/secrets', runtime, exchange.body.accessToken)).status).toBe(200);
  const prod = await http(
    'POST',
    `/projects/${ids.project}/environments`,
    { name: 'PROD' },
    owner.accessToken,
    ids.org,
  );
  expect(prod.status).toBe(201);
  expect(
    (await http('POST', '/runtime/secrets', { ...runtime, environment: 'PROD' }, exchange.body.accessToken))
      .status,
  ).toBe(403);
  expect(
    (
      await http(
        'POST',
        `/machine-identities/${machine.body.id}/revoke`,
        undefined,
        owner.accessToken,
        ids.org,
      )
    ).status,
  ).toBe(204);
  expect((await http('POST', '/runtime/secrets', runtime, exchange.body.accessToken)).status).toBe(401);
});

test('Swagger publishes runtime request and response and all referenced body types', async () => {
  const document = await describeApi();
  const route = document.paths['/api/v1/runtime/secrets'].post!;
  expect(route.requestBody).toBeDefined();
  expect(route.responses['200']).toMatchObject({
    content: { 'application/json': { schema: { $ref: '#/components/schemas/RuntimeResponse' } } },
  });
  expect(Object.keys(document.paths).length).toBeGreaterThanOrEqual(45);
});

const loopbackTest = process.env.TEST_REDIS_URL && process.env.TEST_DATABASE_URL ? test : test.skip;
loopbackTest('Supertest exercises the public health endpoint over an actual HTTP socket', async () => {
  await request(app.getHttpServer()).get('/api/v1/health/live').expect(200, { status: 'live' });
});

test('compares metadata and promotes encrypted values with target concurrency checks', async () => {
  const owner = await user();
  const ids = await fixture(owner.accessToken, 'promotion-org');
  const target = await http(
    'POST',
    `/projects/${ids.project}/environments`,
    { name: 'QA' },
    owner.accessToken,
    ids.org,
  );
  const source = await http(
    'POST',
    `/environments/${ids.env}/secrets`,
    { name: 'VAR', value: 'sample value' },
    owner.accessToken,
    ids.org,
  );
  const comparison = `/environments/${ids.env}/secrets/compare`;
  const targetEnvironmentId = target.body.id;
  const before = await http('POST', comparison, { targetEnvironmentId }, owner.accessToken, ids.org);
  expect(before.body).toEqual({ onlyInSource: ['VAR'], onlyInTarget: [], inBoth: [] });
  const path = `/secrets/${source.body.id}/promote`;
  const promoted = await http(
    'POST',
    path,
    { targetEnvironmentId, sourceVersion: 1 },
    owner.accessToken,
    ids.org,
  );
  expect(promoted.status).toBe(200);
  expect(promoted.body).toMatchObject({ environmentId: targetEnvironmentId, name: 'VAR', version: 1 });
  expect(promoted.body).not.toHaveProperty('value');
  expect(
    (await http('POST', path, { targetEnvironmentId, sourceVersion: 1 }, owner.accessToken, ids.org)).status,
  ).toBe(409);
  const runtime = await http(
    'POST',
    '/runtime/secrets',
    { organization: 'promotion-org', project: 'auth-service', environment: 'QA' },
    owner.accessToken,
  );
  expect(runtime.body.secrets).toEqual({ VAR: 'sample value' });
  const versions = await persistence.ds.query(
    'SELECT v.ciphertext FROM secret_versions v WHERE secret_id IN ($1, $2) ORDER BY v.id',
    [source.body.id, promoted.body.id],
  );
  expect(Buffer.from(versions[0].ciphertext)).not.toEqual(Buffer.from(versions[1].ciphertext));
  const remove = await http(
    'POST',
    `/environments/${targetEnvironmentId}/secrets/bulk-delete`,
    { ids: [promoted.body.id] },
    owner.accessToken,
    ids.org,
  );
  expect(remove.body).toEqual({ deleted: 1 });
});

test('migrations and TypeORM entities describe the same tables and columns', async () => {
  const actual = (await persistence.ds.query(
    'SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()',
  )) as { table_name: string; column_name: string }[];
  expect(new Set(persistence.ds.entityMetadatas.map((entity) => entity.tableName))).toEqual(
    new Set(actual.map((column) => column.table_name).filter((name) => name !== 'migrations')),
  );
  for (const entity of persistence.ds.entityMetadatas) {
    expect(
      actual
        .filter((column) => column.table_name === entity.tableName)
        .map((column) => column.column_name)
        .sort(),
    ).toEqual(entity.columns.map((column) => column.databaseName).sort());
  }
});
