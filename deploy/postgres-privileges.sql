-- Execute como proprietário das tabelas depois de criar a role keyora_runtime externamente.
GRANT USAGE ON SCHEMA public TO keyora_runtime;
GRANT USAGE ON SEQUENCE keyora_nonce TO keyora_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO keyora_runtime;
REVOKE UPDATE, DELETE ON audit_logs, security_events FROM keyora_runtime;
REVOKE INSERT, UPDATE, DELETE ON roles, permissions, role_permissions, migrations FROM keyora_runtime;
REVOKE INSERT, UPDATE, DELETE ON users, external_identities FROM keyora_runtime;
GRANT INSERT (display_name) ON users TO keyora_runtime;
GRANT INSERT (user_id, issuer, subject) ON external_identities TO keyora_runtime;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM keyora_runtime;
