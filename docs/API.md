# Contratos HTTP

Prefixo `/api/v1`. Enviar `Authorization: Bearer <accessToken>` e `X-Organization-Id` nas operações organizacionais. O pedido `POST /runtime/secrets` identifica a organização pelo slug e confirma a associação. UUIDs identificam recursos. O erro devolve `statusCode`, `code` e `requestId`. Os limites e os DTOs são publicados via OpenAPI.

| Área | Operações |
| --- | --- |
| Auth | POST `/auth/oidc/start`, POST `/auth/oidc/complete`, POST `/auth/device/start`, POST `/auth/device/poll`, POST `/auth/workload`, POST `/auth/service-account`, POST `/auth/refresh`, GET `/auth/me`, POST `/auth/logout` |
| Sessões | GET `/sessions`, DELETE `/sessions/:id` |
| Organizações | GET e POST `/organizations`, GET e PATCH `/organizations/:id`, GET e POST `/organizations/:id/members` |
| Projectos | GET e POST `/projects`, GET, PATCH e DELETE `/projects/:id` |
| Ambientes | GET e POST `/projects/:id/environments`, PATCH e DELETE `/environments/:id` |
| Segredos | GET e POST `/environments/:id/secrets`, POST `/environments/:id/secrets/import`, PATCH e DELETE `/secrets/:id`, POST `/secrets/:id/reveal`, GET `/secrets/:id/versions`, POST `/secrets/:id/versions/:version/restore` |
| Chaves | GET e POST `/environments/:id/keys`, POST `/keys/:id/rotate`, GET `/keys/:id/versions`, GET `/rotation-jobs/:id` |
| Runtime | POST `/runtime/secrets`, GET `/runtime/projects`, GET `/runtime/projects/:id/environments` |
| Machine identities | GET e POST `/machine-identities`, PATCH `/machine-identities/:id`, POST `/machine-identities/:id/credentials`, POST `/machine-identities/:id/revoke` |
| Segurança | GET `/audit-logs`, GET `/security/events`, GET `/dashboard/summary`, GET `/dashboard/activity`, GET e POST `/access-requests`, POST `/access-requests/:id/approve`, POST `/access-requests/:id/reject` |
| Health | GET `/health/live` e `/health/ready` |

`POST /runtime/secrets` recebe `organization`, `project` e `environment`. Devolve `requestId`, `project`, `environment`, `configurationVersion` e `secrets`. `secrets` só contém nomes e valores correntes autorizados, activos e dentro da validade. A resposta tem `Cache-Control: no-store`.

A revelação devolve `{ id, version, value }`. Listagens e histórico devolvem metadados. Conflitos de estado devolvem 409, ausência no tenant devolve 404, recusa de acesso devolve 403, falha de dependência crítica devolve 503.
