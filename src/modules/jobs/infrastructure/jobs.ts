import { randomUUID } from 'node:crypto';
import { Queue, Worker, Job } from 'bullmq';
import { Config } from '../../../config/environment';
import { UnitOfWork } from '../../../shared/application/ports/persistence';
import { Environment } from '../../../shared/application/resources';
import { DomainError } from '../../../shared/domain/model';
import { Audit } from '../../audit/application/use-cases/audit';
import { Keys } from '../../key-management/application/use-cases/keys';

type JobData = { id: string; organizationId?: string } | Record<string, never>;
interface Reference {
  id: string;
  organization_id: string;
}

export class Jobs {
  private readonly queue: Queue<JobData>;
  private worker?: Worker<JobData>;
  private stopping = false;

  constructor(
    private readonly config: Config,
    private readonly uow: UnitOfWork,
    private readonly keys: Keys,
    private readonly audit: Audit,
    private readonly failed: (name: string) => void,
  ) {
    const url = new URL(config.redisUrl);
    this.queue = new Queue('keyora', {
      connection: {
        host: url.hostname,
        port: Number(url.port || 6379),
        username: decodeURIComponent(url.username) || undefined,
        password: decodeURIComponent(url.password) || undefined,
        db: Number(url.pathname.slice(1) || '0'),
        ...(url.protocol === 'rediss:' ? { tls: { servername: url.hostname } } : {}),
        connectTimeout: 2500,
        maxRetriesPerRequest: 1,
      },
    });
    this.queue.on('error', () => this.failed('queue'));
  }

  async start() {
    const url = new URL(this.config.redisUrl);
    this.worker = new Worker('keyora', (job) => this.process(job), {
      concurrency: 2,
      connection: {
        host: url.hostname,
        port: Number(url.port || 6379),
        username: decodeURIComponent(url.username) || undefined,
        password: decodeURIComponent(url.password) || undefined,
        db: Number(url.pathname.slice(1) || '0'),
        ...(url.protocol === 'rediss:' ? { tls: { servername: url.hostname } } : {}),
        connectTimeout: 2500,
        maxRetriesPerRequest: null,
      },
    });
    this.worker.on('error', () => this.failed('worker'));
    this.worker.on('failed', (job) => this.failed(job?.name ?? 'worker'));
    await this.queue.upsertJobScheduler(
      'dispatch',
      { every: 15000 },
      {
        name: 'dispatch',
        data: {},
        opts: { removeOnComplete: true, removeOnFail: true },
      },
    );
    await this.queue.upsertJobScheduler(
      'maintenance',
      { every: 60000 },
      {
        name: 'maintenance',
        data: {},
        opts: { removeOnComplete: true, removeOnFail: true },
      },
    );
  }

  private async dispatch() {
    const [rotations, exports] = await this.uow.global((db) =>
      Promise.all([
        db.query<Reference>(`
        SELECT j.id,j.organization_id FROM rotation_jobs j JOIN organizations o ON o.id = j.organization_id
        WHERE j.status IN ('PENDING','RUNNING') AND o.status = 'ACTIVE' ORDER BY j.created_at LIMIT 100`),
        this.config.elasticUrl
          ? db.query<{ id: string }>(`
        SELECT audit_id AS id FROM audit_exports WHERE exported_at IS NULL ORDER BY created_at LIMIT 100`)
          : [],
      ]),
    );
    const opts = {
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: true,
    };
    for (const row of rotations) {
      await this.queue.add(
        'rotation',
        { id: row.id, organizationId: row.organization_id },
        { ...opts, jobId: 'rotate-' + row.id },
      );
    }
    for (const row of exports) {
      await this.queue.add('audit', { id: row.id }, { ...opts, jobId: 'audit-' + row.id });
    }
  }

  private async maintenance() {
    const rows = await this.uow.global((db) =>
      db.query<Reference>(`
      SELECT DISTINCT r.organization_id AS id, r.organization_id FROM access_requests r JOIN organizations o ON o.id = r.organization_id
      WHERE r.status IN ('PENDING','APPROVED') AND r.expires_at <= now() AND o.status = 'ACTIVE'`),
    );
    for (const org of rows) {
      await this.uow.tenant(org.id, async (db) => {
        const expired = await db.query<{ id: string; user_id: string }>(
          `WITH expired AS (
          UPDATE access_requests SET status = 'EXPIRED', updated_at = now(), revision = revision + 1
          WHERE organization_id = $1 AND status IN ('PENDING','APPROVED') AND expires_at <= now() RETURNING id,user_id
        ) SELECT * FROM expired`,
          [org.id],
        );
        for (const row of expired) {
          await db.insert('notifications', {
            user_id: row.user_id,
            kind: 'ACCESS_EXPIRED',
            resource_id: row.id,
          });
          await this.audit.record(db, { requestId: randomUUID(), system: true }, 'access.expired', {
            organizationId: org.id,
            resourceId: row.id,
          });
        }
      });
    }
    if (!this.config.rotation) return;
    const keys = await this.uow.global((db) =>
      db.query<Reference>(`
      SELECT k.id,k.organization_id FROM encryption_keys k
      JOIN encryption_key_versions v ON v.organization_id = k.organization_id AND v.key_id = k.id AND v.status = 'ACTIVE'
      JOIN organization_settings s ON s.organization_id = k.organization_id
      JOIN organizations o ON o.id = k.organization_id AND o.status = 'ACTIVE'
      JOIN environments e ON e.id = k.environment_id AND e.organization_id = k.organization_id AND e.deleted_at IS NULL
      JOIN projects p ON p.id = e.project_id AND p.organization_id = e.organization_id AND p.deleted_at IS NULL
      WHERE (v.created_at <= now() - make_interval(days => s.rotation_days) OR v.write_count >= 1000000)
        AND NOT EXISTS (SELECT 1 FROM rotation_jobs j WHERE j.organization_id = k.organization_id AND j.key_id = k.id
          AND j.status IN ('PENDING','RUNNING','FAILED'))
      ORDER BY k.id LIMIT 100`),
    );
    for (const key of keys) {
      await this.uow.tenant(key.organization_id, async (db) => {
        const row = await db.one<{ environment_id: string }>('encryption_keys', { id: key.id });
        const environment =
          row && (await db.one<Environment>('environments', { id: row.environment_id, deleted_at: null }));
        if (environment)
          await this.keys.start(db, { requestId: randomUUID(), system: true }, environment, key.id);
      });
    }
  }

  private async exportAudit(id: string) {
    if (!this.config.elasticUrl) return;
    const event = await this.uow.global((db) => db.one('audit_logs', { id }));
    if (!event) return;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.config.elasticToken) headers.authorization = 'ApiKey ' + this.config.elasticToken;
    const response = await fetch(
      new URL('/keyora-audit/_doc/' + encodeURIComponent(id), this.config.elasticUrl),
      {
        method: 'PUT',
        headers,
        body: JSON.stringify(event),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      },
    );
    await response.body?.cancel();
    if (!response.ok) throw new Error('Audit export unavailable');
    await this.uow.global((db) => db.update('audit_exports', { audit_id: id }, { exported_at: new Date() }));
  }

  private async process(job: Job<JobData>) {
    if (job.name === 'dispatch') return this.dispatch();
    if (job.name === 'maintenance') return this.maintenance();
    if (job.name === 'audit' && job.data.id) return this.exportAudit(job.data.id);
    if (job.name !== 'rotation' || !job.data.id || !job.data.organizationId) return;
    const { id, organizationId } = job.data;
    try {
      while (!this.stopping && !(await this.keys.migrateBatch(organizationId, id))) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } catch (error) {
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await this.uow.tenant(organizationId, async (db) => {
          const reason = error instanceof DomainError ? error.code : 'ROTATION_FAILED';
          await db.update('rotation_jobs', { id }, { status: 'FAILED', reason_code: reason });
          await this.audit.record(db, { requestId: randomUUID(), system: true }, 'keys.rotation.failed', {
            organizationId,
            resourceId: id,
            result: 'FAILED',
            reason,
          });
        });
      }
      throw new Error('Rotation batch failed');
    }
  }

  async ready() {
    await this.queue.getJobCounts('wait');
    if (!this.worker?.isRunning()) throw new Error('Worker unavailable');
  }

  async close() {
    this.stopping = true;
    await this.worker?.close();
    await this.queue.close();
  }
}
