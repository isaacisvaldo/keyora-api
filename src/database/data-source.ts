import 'reflect-metadata';
import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { mounted } from '../config/environment';
import { entities } from './entities';
import { InitialSchema1796428800000 } from './migrations/1796428800000-InitialSchema';
import { SeedRoles1796428800001 } from './migrations/1796428800001-SeedRoles';

export const options = {
  type: 'postgres',
  url: mounted('DATABASE_URL'),
  entities,
  migrations: [InitialSchema1796428800000, SeedRoles1796428800001],
  synchronize: false,
  installExtensions: false,
  migrationsRun: false,
  logging: false,
  ssl:
    process.env.DB_SSL === 'true'
      ? {
          rejectUnauthorized: true,
          ca: process.env.DB_SSL_CA?.replace(/\\n/g, '\n'),
        }
      : false,
  extra: { max: 20, connectionTimeoutMillis: 5000, statement_timeout: 15000, lock_timeout: 5000 },
} satisfies DataSourceOptions;
export const AppDataSource = new DataSource(options);
