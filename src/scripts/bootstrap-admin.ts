import { randomUUID } from "node:crypto";
import { mounted } from "../config/environment";
import { AppDataSource } from "../database/data-source";
import { Audit } from "../modules/audit/application/use-cases/audit";
import type { IssuerConfig } from "../modules/auth/infrastructure/oidc";
import { TypeOrmUnitOfWork } from "../shared/infrastructure/persistence/typeorm-unit-of-work";

async function bootstrap() {
  const [providerId, subject, displayName, mode] = process.argv.slice(2);
  const reuseLocalAdmin =
    mode === "--reuse-local" && process.env.NODE_ENV === "development";
  const configured = JSON.parse(
    mounted("KEYORA_OIDC_CONFIG") ?? "[]",
  ) as IssuerConfig[];
  const provider = configured.find(
    (item) => item.id === providerId && item.clientId,
  );
  if (
    !provider ||
    !subject?.trim() ||
    subject.length > 500 ||
    !displayName?.trim() ||
    displayName.length > 120 ||
    (mode !== undefined && !reuseLocalAdmin)
  ) {
    throw new Error(
      "Usage: bootstrap:admin -- <configured-provider-id> <verified-oidc-subject> <display-name>",
    );
  }
  await AppDataSource.initialize();
  const uow = new TypeOrmUnitOfWork(AppDataSource);
  const audit = new Audit(uow);
  try {
    const id = await uow.global(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(87121001)");
      const admin = await db.one<{ id: string; status: string }>("users", {
        platform_admin: true,
      });
      if (admin) {
        if (
          reuseLocalAdmin &&
          admin.status === "ACTIVE" &&
          (await db.one("external_identities", {
            user_id: admin.id,
            issuer: provider.issuer,
            subject,
          }))
        )
          return admin.id;
        throw new Error("Platform administrator already initialized");
      }
      const user = await db.insert<{ id: string }>("users", {
        display_name: displayName,
        platform_admin: true,
      });
      await db.insert("external_identities", {
        user_id: user.id,
        issuer: provider.issuer,
        subject,
      });
      await audit.record(
        db,
        { requestId: randomUUID(), system: true },
        "platform.bootstrap",
        {
          resourceId: user.id,
        },
      );
      return user.id;
    });
    process.stdout.write(JSON.stringify({ adminId: id }) + "\n");
  } finally {
    await AppDataSource.destroy();
  }
}

void bootstrap().catch(() => {
  process.stderr.write(
    "Bootstrap recusado. Verifique o provider, o subject, as migrations e se já existe um administrador.\n",
  );
  process.exitCode = 1;
});
