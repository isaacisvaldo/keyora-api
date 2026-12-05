export type Fields = Record<string, unknown>;

export interface ReadOptions {
  limit?: number;
  order?: string;
  descending?: boolean;
}

export interface Repository {
  one<T>(table: string, where: Fields): Promise<T | undefined>;
  list<T>(table: string, where?: Fields, options?: ReadOptions): Promise<T[]>;
  insert<T>(table: string, fields: Fields): Promise<T>;
  update<T>(table: string, where: Fields, fields: Fields): Promise<T | undefined>;
  remove(table: string, where: Fields): Promise<void>;
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  nonce(): Promise<Buffer>;
}

export interface UnitOfWork {
  tenant<T>(organizationId: string, execute: (db: Repository) => Promise<T>): Promise<T>;
  global<T>(execute: (db: Repository) => Promise<T>): Promise<T>;
}
