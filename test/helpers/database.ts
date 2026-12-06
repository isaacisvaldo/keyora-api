import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DataSource } from 'typeorm';
import { options } from '../../src/database/data-source';

export async function database() {
  const url = process.env.TEST_DATABASE_URL;
  if (url && !new URL(url).pathname.endsWith('_test')) throw new Error('Use a dedicated _test database');
  const embedded = url ? undefined : new (await import('@electric-sql/pglite')).PGlite();
  await embedded?.waitReady;
  // PGlite runs PostgreSQL WASM. Only the wire transport is substituted.
  class Client extends EventEmitter {
    async query(sql: string, params: unknown[] = []) {
      const command = sql.trim().split(/\s/)[0].toUpperCase();
      const result =
        !params.length && sql.includes(';')
          ? (await embedded!.exec(sql)).at(-1)!
          : await embedded!.query(sql, params);
      const rows = result.rows.map((row) =>
        Object.fromEntries(
          Object.entries(row as Record<string, unknown>).map(([key, value]) => [
            key,
            ArrayBuffer.isView(value) && value instanceof Uint8Array ? Buffer.from(value) : value,
          ]),
        ),
      );
      return { ...result, rows, command, rowCount: result.affectedRows ?? rows.length };
    }
  }
  class Pool extends EventEmitter {
    connect(callback: (err: null, client: Client, release: () => void) => void) {
      callback(null, new Client(), () => {});
    }
    end(callback: () => void) {
      callback();
    }
  }
  const schema = 'keyora_' + randomUUID().replaceAll('-', '');
  const setup = url ? new DataSource({ ...options, url, entities: [], migrations: [] }) : undefined;
  if (setup) {
    await setup.initialize();
    await setup.query(`CREATE SCHEMA "${schema}"`);
  }
  const ds = new DataSource({
    ...options,
    url: url ?? 'postgresql://test:test@localhost/keyora_test',
    ...(embedded
      ? { driver: { Pool }, ssl: false }
      : {
          schema,
          extra: { options: '-c search_path=' + schema + ',public' },
        }),
  });
  await ds.initialize();
  await ds.runMigrations();
  return {
    ds,
    close: async () => {
      await ds.destroy();
      if (setup) {
        await setup.query(`DROP SCHEMA "${schema}" CASCADE`);
        await setup.destroy();
      }
      await embedded?.close();
    },
  };
}
