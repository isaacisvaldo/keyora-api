# Keyora API

Backend NestJS e PostgreSQL para gerir segredos, versões, chaves, acessos temporários e configuração runtime. Segue a estrutura hexagonal de `team-management/backend-api`, com casos de uso por domínio, ports, adapters e migrations TypeORM explícitas.

## Desenvolvimento

Requer Node.js 24 LTS para o ambiente de desenvolvimento recomendado, Docker Compose e OpenSSL.

```sh
./scripts/init-dev.sh
docker compose up --build -d
curl http://localhost:3000/api/v1/health/ready
docker compose run --rm api npm run seed:dev
```

O Compose arranca PostgreSQL, Redis, migrations e API. O exemplo de dados contém uma organização, um projecto, um ambiente e segredos fictícios. Para entrar na aplicação, configurar o IdP em `.local/oidc.json` e executar o bootstrap com um `sub` real do IdP seguindo o guia de operações. Executar novamente o seed após o bootstrap para associar o administrador à organização de demonstração. A rota local de Swagger está em `/api/v1/docs`.

Para ligar o CLI à API local em Linux, execute estes comandos nesta pasta. O script gera uma CA e um certificado de desenvolvimento com validade de 90 dias para `localhost` e `127.0.0.1`.

```sh
./scripts/init-dev-tls.sh
docker compose --profile tls up -d
curl --cacert .local/tls/ca.pem https://127.0.0.1/api/v1/health/ready
keyora --profile local config set-server https://127.0.0.1 --ca "$PWD/.local/tls/ca.pem"
keyora config use local
```

O perfil `local` configura a instância e a confiança TLS. Para activar `keyora login`, inclua o `--issuer` e o `--provider` correspondentes a `.local/oidc.json` no comando `keyora --profile local config set-server` e reinicie a API depois de alterar a configuração OIDC. Para certificados próprios, monte `fullchain.pem` e `privkey.pem` em `.local/tls/` e aponte `--ca` para a CA respectiva quando for privada.

Para parar o ambiente de desenvolvimento e preservar os dados, execute `./scripts/stop-dev.sh`. Para voltar a arrancar, use `docker compose up -d`. Se usava o perfil TLS, use `docker compose --profile tls up -d`.

### API e consola Web no mesmo endereço

Com o repositório `keyora-web` ao lado de `keyora-api`, execute `./scripts/init-web-dev.sh`. A consola fica em `https://127.0.0.1` e o CLI usa o mesmo endereço com a CA de `.local/tls/ca.pem`. Configure o fornecedor OIDC com o callback `https://127.0.0.1/oidc/callback` e use `./scripts/stop-web-dev.sh` para parar o conjunto. [Guia de integração](../keyora-web/docs/INTEGRACAO.md)

### Desenvolvimento com Keycloak local

```sh
./scripts/init-web-local.sh
```

O comando cria uma instalação de desenvolvimento em `https://127.0.0.1:9443` com Keycloak, HTTPS, um administrador e dados de demonstração. Usa o nome de projecto Compose `keyora-oidc-dev` e volumes próprios. Abra `/login` com o utilizador `keyora-dev` e a palavra-passe gerada em `.local/oidc-dev/config/password`. Importe a CA `.local/oidc-dev/tls/ca.pem` no browser de desenvolvimento. Para parar os serviços e conservar os dados, execute `./scripts/init-web-local.sh stop`. [Guia de integração](../keyora-web/docs/INTEGRACAO.md)

## Verificação

```sh
npm install
npm run typecheck
npm test
npm run build
npm run openapi
```

Os testes locais usam PostgreSQL embebido via PGlite. Definir `TEST_DATABASE_URL` para uma base dedicada com sufixo `_test` e `TEST_REDIS_URL` para testar também PostgreSQL e Redis de rede e o smoke test Supertest. O workflow CI fornece ambos. Os testes locais chamam a camada HTTP NestJS sem abrir uma porta. Para o registo npm, usar um mirror autorizado da organização se a instalação estiver numa rede fechada.

## Integração

- [Contratos HTTP](docs/API.md) e [OpenAPI](docs/openapi.json)
- [Arquitectura, modelo relacional e política criptográfica](docs/ARCHITECTURE.md)
- [Modelo de ameaças](docs/THREAT-MODEL.md)
- [Bootstrap, implantação, backups e recuperação](docs/OPERATIONS.md)

## Limites antes de produção

- Validar o fluxo completo com o IdP escolhido, AWS KMS, Redis/BullMQ, proxy TLS e Elasticsearch num ambiente com os serviços reais e políticas IAM definitivas.
- O adapter OpenBao Transit está disponível para desenvolvimento e mantém a activação de produção bloqueada até validar a integração real.
- Integração de workload via OIDC ou credencial bootstrap temporária de service account. A identidade AWS IAM é utilizada para o KMS. A autenticação directa de workloads AWS com STS/IAM é uma extensão operacional pendente.
- O catálogo de integrações serve como inventário. Os pedidos de acesso enviam notificações dentro da API. A entrega externa de notificações e a rotação da credencial no serviço de origem requerem adapters próprios. A integração com GitHub Actions publica a imagem no GHCR ao criar tags `v*`.
- As listagens administrativas actuais devolvem até 100 recursos. A configuração runtime limita o número de segredos e o tamanho total da resposta. A serialização por tenant reduz a concorrência em organizações com muitas escritas.
- A política usa esquema partilhado, filtros por tenant e FKs compostas. Uma instalação que exija controlo de inquilino na camada da base deve validar RLS ou bases dedicadas antes de adoptar a API.
