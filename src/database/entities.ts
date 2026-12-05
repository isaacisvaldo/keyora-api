import { EntitySchema } from 'typeorm';
import { tables } from './migrations/1796428800000-InitialSchema';

export type Table = keyof typeof tables;
export const tenantTables = new Set<Table>(
  (Object.keys(tables) as Table[]).filter(name => tables[name].includes('organization_id uuid')),
);

// Migrations own relational constraints. The SQL adapter projects records explicitly.
export const entities = (Object.keys(tables) as Table[]).map(name => {
  return new EntitySchema({
    name,
    tableName: name,
    columns: {
      id: { type: 'uuid', primary: true, generated: 'uuid' },
      created_at: { type: 'timestamptz', createDate: true },
      updated_at: { type: 'timestamptz', updateDate: true },
      revision: { type: 'integer', version: true },
      ...(tenantTables.has(name) ? { organization_id: { type: 'uuid' as const } } : {}),
    },
  });
});
