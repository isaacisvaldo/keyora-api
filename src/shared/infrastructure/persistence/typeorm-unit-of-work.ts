import { DataSource, EntityManager } from 'typeorm';
import { Table, tenantTables } from '../../../database/entities';
import { tables } from '../../../database/migrations/1796428800000-InitialSchema';
import { Fields, ReadOptions, Repository, UnitOfWork } from '../../application/ports/persistence';
import { conflict, missing } from '../../domain/model';

function identifier(value: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error('Invalid SQL identifier');
  return `"${value}"`;
}

class TypeOrmRepository implements Repository {
  constructor(
    private readonly manager: EntityManager,
    private readonly tenantId?: string,
  ) {}

  query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.manager.query(sql, params);
  }

  private fields(table: string, fields: Fields): Fields {
    if (!Object.hasOwn(tables, table)) throw new Error('Unknown table');
    if (!this.tenantId) return fields;
    if (!tenantTables.has(table as Table)) throw new Error('Global table in tenant repository');
    if (
      fields.organization_id !== undefined &&
      String(fields.organization_id).toLowerCase() !== this.tenantId
    ) {
      throw new Error('Mismatched tenant');
    }
    return { ...fields, organization_id: this.tenantId };
  }

  private where(fields: Fields, parameters: unknown[]): string {
    const clauses = Object.entries(fields).map(([name, value]) => {
      if (value === null) return `${identifier(name)} IS NULL`;
      return `${identifier(name)} = $${parameters.push(value)}`;
    });
    return clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  }

  async list<T>(table: string, where: Fields = {}, options: ReadOptions = {}): Promise<T[]> {
    const parameters: unknown[] = [];
    const predicate = this.where(this.fields(table, where), parameters);
    const order = identifier(options.order ?? 'created_at');
    const limit = '$' + parameters.push(Math.min(5000, options.limit ?? 100));
    return this.query<T>(
      `SELECT * FROM ${identifier(table)}${predicate} ORDER BY ${order} ${options.descending ? 'DESC' : 'ASC'}, id LIMIT ${limit}`,
      parameters,
    );
  }

  async one<T>(table: string, where: Fields): Promise<T | undefined> {
    return (await this.list<T>(table, where, { limit: 1 }))[0];
  }

  async insert<T>(table: string, data: Fields): Promise<T> {
    const entries = Object.entries(this.fields(table, data));
    const [row] = await this.query<T>(
      `INSERT INTO ${identifier(table)} (${entries.map(([name]) => identifier(name)).join(',')})
      VALUES (${entries.map((_, index) => '$' + (index + 1)).join(',')}) RETURNING *`,
      entries.map(([, value]) => value),
    );
    return row;
  }

  async update<T>(table: string, where: Fields, data: Fields): Promise<T | undefined> {
    if (!Object.keys(where).length || data.organization_id !== undefined || data.id !== undefined) {
      throw new Error('Invalid update');
    }
    const parameters: unknown[] = [];
    const fields = Object.entries(data).map(
      ([name, value]) => `${identifier(name)} = $${parameters.push(value)}`,
    );
    fields.push('updated_at = now()', 'revision = revision + 1');
    const predicate = this.where(this.fields(table, where), parameters);
    const result = await this.manager.query(
      `UPDATE ${identifier(table)} SET ${fields.join(',')}${predicate} RETURNING *`,
      parameters,
    );
    return result[0][0];
  }

  async remove(table: string, where: Fields): Promise<void> {
    if (!Object.keys(where).length) throw new Error('Missing delete filter');
    const parameters: unknown[] = [];
    const predicate = this.where(this.fields(table, where), parameters);
    await this.manager.query(`DELETE FROM ${identifier(table)}${predicate}`, parameters);
  }

  async nonce(): Promise<Buffer> {
    const [row] = await this.query<{ counter: string }>("SELECT nextval('keyora_nonce')::text AS counter");
    const value = Buffer.alloc(12);
    value.write('KOR1', 'ascii');
    value.writeBigUInt64BE(BigInt(row.counter), 4);
    return value;
  }
}

export class TypeOrmUnitOfWork implements UnitOfWork {
  constructor(private readonly dataSource: DataSource) {}

  private async run<T>(
    tenantId: string | undefined,
    execute: (db: Repository) => Promise<T>,
    recovery = false,
  ): Promise<T> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const db = new TypeOrmRepository(manager, tenantId);
        if (tenantId) {
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 8712))', [tenantId]);
          const [org] = await db.query(
            `SELECT id FROM organizations WHERE id = $1${recovery ? '' : " AND status = 'ACTIVE'"}`,
            [tenantId],
          );
          if (!org) throw missing();
        }
        return execute(db);
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '23505') throw conflict('RESOURCE_CONFLICT');
      if (code === '23503') throw conflict('INVALID_REFERENCE');
      throw error;
    }
  }

  tenant<T>(organizationId: string, execute: (db: Repository) => Promise<T>): Promise<T> {
    return this.run(organizationId.toLowerCase(), execute);
  }

  recoverTenant<T>(organizationId: string, execute: (db: Repository) => Promise<T>): Promise<T> {
    return this.run(organizationId.toLowerCase(), execute, true);
  }

  global<T>(execute: (db: Repository) => Promise<T>): Promise<T> {
    return this.run(undefined, execute);
  }
}
