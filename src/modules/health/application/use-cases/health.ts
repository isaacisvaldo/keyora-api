import { Cache } from '../../../../shared/application/ports/cache';
import { UnitOfWork } from '../../../../shared/application/ports/persistence';
import { ProviderRegistry } from '../../../key-providers/application/ports/key-management-provider';

export class Health {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly cache: Cache,
    private readonly providers: ProviderRegistry,
    private readonly queueStatus: () => Promise<void>,
  ) {}
  async ready() {
    const checks: Record<string, boolean> = {};
    const { kind, keyRef } = this.providers.defaultKey();
    const probes = {
      database: () => this.uow.global((db) => db.query('SELECT id FROM permissions LIMIT 1')),
      redis: () => this.cache.ping(),
      queue: this.queueStatus,
      provider: () => this.providers.get(kind).validateProvider(keyRef),
    };
    await Promise.all(
      Object.entries(probes).map(async ([name, probe]) => {
        try {
          await probe();
          checks[name] = true;
        } catch {
          checks[name] = false;
        }
      }),
    );
    return { status: Object.values(checks).every(Boolean) ? 'ready' : 'unavailable', checks };
  }
}
