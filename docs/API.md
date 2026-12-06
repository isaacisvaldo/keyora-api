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

## Administração e promoção

O contrato inclui `/teams`, `/policies`, `/roles`, `/permissions`, `/notifications`, `/settings`, `/integrations`, associação de membros e revogação de pedidos de acesso.

`POST /environments/:id/secrets/compare` compara nomes visíveis em dois ambientes do mesmo projecto. `POST /secrets/:id/promote` exige leitura do valor na origem, `secrets.promote` no destino, a permissão de criação ou alteração e a versão esperada da origem. Para substituir um valor, enviar a revisão do destino. `POST /environments/:id/secrets/bulk-delete` aplica a eliminação lógica numa única transacção.

`POST /key-providers` valida uma KEK autorizada na configuração e pode escolhê-la como padrão da organização. `POST /keys/:id/rewrap` reprotege até cinco versões de DEK por pedido usando esse padrão. Repita com o valor `nextAfterVersion` até receber `null`. A operação de rewrap conserva a versão da DEK. A rotação de DEK e a migração da configuração são operações distintas.

A CLI pode iniciar o fluxo PKCE com `codeChallenge` S256, guardar localmente o `ticket`, `state` e o verificador, e entregar o código e o estado devolvidos pelo IdP a `/auth/oidc/complete`. No fluxo Device, a CLI apresenta apenas o `userCode` e a URL de verificação, guarda o `deviceCode` internamente e respeita o intervalo de polling. Os access tokens opacos da Keyora têm até cinco minutos. A sessão humana permite renovação de refresh token por até oito horas. As sessões de workload são limitadas ao prazo menor entre o token OIDC e os limites da Keyora.
