import { MigrationInterface, QueryRunner } from 'typeorm';
import { permissions, roles } from '../../shared/domain/model';

export class SeedRoles1796428800001 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    for (const code of permissions) await runner.query('INSERT INTO permissions(code) VALUES ($1)', [code]);
    for (const [role, grants] of Object.entries(roles)) {
      await runner.query('INSERT INTO roles(code,description) VALUES ($1,$1)', [role]);
      for (const permission of grants) {
        await runner.query('INSERT INTO role_permissions(role_code,permission_code) VALUES ($1,$2)', [
          role,
          permission,
        ]);
      }
    }
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DELETE FROM role_permissions; DELETE FROM permissions; DELETE FROM roles');
  }
}
