import Redis from 'ioredis';
import { Cache } from '../../application/ports/cache';
import { unavailable } from '../../domain/model';

export class RedisCache implements Cache {
  readonly client: Redis;
  constructor(url: string) {
    this.client = new Redis(url, {
      connectTimeout: 2000,
      commandTimeout: 2500,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.client.on('error', () => undefined);
  }

  private async call<T>(execute: () => Promise<T>): Promise<T> {
    try {
      return await execute();
    } catch {
      throw unavailable('REDIS_UNAVAILABLE');
    }
  }

  async set(key: string, value: string, ttl: number) {
    await this.call(() => this.client.set(`keyora:${key}`, value, 'EX', ttl));
  }
  get(key: string) {
    return this.call(() => this.client.get(`keyora:${key}`));
  }
  take(key: string) {
    return this.call(() => this.client.call('GETDEL', `keyora:${key}`) as Promise<string | null>);
  }
  async acquire(key: string, ttl: number) {
    return (await this.call(() => this.client.set(`keyora:${key}`, '1', 'EX', ttl, 'NX'))) === 'OK';
  }

  async rate(key: string, limit: number, seconds: number) {
    const count = await this.call(() =>
      this.client.eval(
        `
      local count = redis.call('INCR', KEYS[1])
      if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
      return count
    `,
        1,
        `keyora:rate:${key}`,
        seconds,
      ),
    );
    return Number(count) <= limit;
  }

  async ping() {
    await this.call(() => this.client.ping());
  }
}
