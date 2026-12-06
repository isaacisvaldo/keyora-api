# Operação e recuperação

## Bootstrap self-hosted

1. Criar a base PostgreSQL com a role proprietária de migrations e uma role de runtime própria. Executar `npm run db:migrate` com o URI do proprietário e aplicar `deploy/postgres-privileges.sql` após criar `keyora_runtime`. Montar na API apenas o URI da role de runtime. Usar PostgreSQL 17 com TLS verificado e Redis 7.4 com autenticação e TLS em rede privada. Reservar Redis para esta instalação e aplicar `noeviction`.
2. Criar uma chave simétrica regional AWS KMS com rotação gerida. Definir `AWS_REGION`, `KEYORA_KMS_KEY_ARN` e `KEYORA_KEY_PROVIDER=aws-kms`. Usar uma role IAM da workload com `kms:DescribeKey`, `kms:GenerateDataKey`, `kms:Decrypt`, e permissões `kms:ReEncryptFrom` / `kms:ReEncryptTo` se o operador usar rewrap. Restringir recursos aos ARNs autorizados, a região e os contextos conforme a política da instalação. Preservar as chaves que protegem backups.
3. Registar um cliente OIDC no Keycloak, Entra ID, Google Workspace ou outro IdP. Registar o redirect HTTPS exacto da Web ou da CLI. Activar PKCE S256, MFA no IdP e, se disponível, Device Authorization. Configurar `acr` com os valores do provedor se a instalação exigir essa claim. Descobrir o `sub` estável pelo directório administrativo do IdP.
4. Montar `DATABASE_URL_FILE`, `REDIS_URL_FILE` e `KEYORA_OIDC_CONFIG_FILE` a partir de um secret mount ou gestor externo. Aplicar permissões que só permitam a leitura à identidade do serviço. Exemplo de estrutura do ficheiro OIDC com dados fictícios

   ```json
   [{
     "id": "company",
     "issuer": "https://id.example.invalid/realms/keyora",
     "clientId": "keyora-web",
     "redirectUri": "https://keyora.example.invalid/oidc/callback",
     "algorithms": ["RS256"],
     "acr": ["urn:example:mfa"],
     "workloadAudiences": ["keyora-ci"]
   }]
   ```

   Quando o cliente for confidencial, incluir `clientSecret` exclusivamente no ficheiro protegido. Em produção, permitir egress da API apenas para IdPs, JWKS, KMS e Elasticsearch confiáveis. Para CI/CD, pinning do emissor, audiência e subject inclui a condição de branch ou ambiente que o IdP codifica no subject. Um emissor federado autorizado deve emitir tokens de workload com audiência própria da Keyora.
5. Com o URI operacional privilegiado montado apenas no processo de bootstrap, executar uma vez `npm run bootstrap:admin -- company '<sub-verificado>' 'Administrador Keyora'` num contexto operacional protegido. Entrar pelo OIDC com essa identidade, criar a primeira organização e associar responsáveis. O comando inicializa uma conta de plataforma. A conta recebe `ORGANIZATION_OWNER` das organizações que criar.
6. Configurar Nginx com certificados válidos, IP/CIDR **específico** do proxy em `KEYORA_TRUST_PROXIES` e as origens da Web em `KEYORA_CORS_ORIGINS`. Expor apenas a porta TLS do proxy. Restringir `/api/v1/metrics` e endpoints de readiness à rede de observabilidade. O Bearer segue no cabeçalho da API. Clientes Web devem proteger os tokens de scripts de terceiros e validar o estado no retorno do OIDC.
7. Validar as dependências e testar criação de ambiente, rotação, histórico, revogação, auditoria exportada e isolamento. Enviar traces através de `OTEL_EXPORTER_OTLP_ENDPOINT` e colectar métricas de `/api/v1/metrics` na rede interna. Configurar índices, retenção e credencial API key do Elasticsearch com privilégios de indexação. Evitar instrumentação de corpo, query string ou cabeçalhos de autenticação.

## Backup e restauro

Definir a retenção, RPO e RTO da instalação. Usar backups físicos cifrados com WAL arquivado para PITR, além de um teste regular de `pg_dump` num ambiente isolado. Encriptar os artefactos no destino antes de os armazenar. Registar, junto de cada backup, os ARNs, a versão da migration e a configuração de providers. Armazenar os ficheiros de configuração de forma protegida e separada. Guardar auditoria externamente com retenção imutável. Os envelopes na base precisam das KEKs activas pelo período útil de cada backup.

1. Suspender a publicação da API recuperada e isolar todos os escritores da base anterior. Restaurar PostgreSQL e confirmar a versão da aplicação e das migrations. Configurar Redis novo em rede privada e conservar o acesso às KEKs históricas.
2. Revogar todas as sessões recuperadas, invalidar credenciais bootstrap emitidas anteriormente e rever pedidos JIT recuperados. Opcionalmente reconstruir as filas através da outbox PostgreSQL. Não restaurar uma fila com credenciais reutilizáveis.
3. **Antes de qualquer escrita de segredos, gerar uma DEK nova e activar uma versão nova em cada ambiente recuperado.** PostgreSQL pode recuperar a sequência de IVs num ponto anterior. Usar `npm run recovery:rotate -- --isolated-restore` no ambiente isolado com acesso do operador e credenciais KMS. O comando bloqueia novas escritas durante a preparação e muda todas as DEKs, inclusive quando havia migração em andamento. Concluir o processamento BullMQ depois. Nunca criar um segundo primário de escrita a partir do snapshot.
4. Validar decriptação de amostras autorizadas e versões históricas, consistência das relações, acessos, exportação de auditoria e contagens da fila. Entregar novamente o tráfego via proxy TLS e registar o resultado. Se a restauração falhar, manter a instância fora da rota e repetir com o artefacto aprovado.

Em caso de suspeita de comprometimento da API, revogar sessões, isolar a instância, desactivar a identidade IAM anterior, inspecionar a auditoria e os eventos KMS e rodar as credenciais externas afectadas nos serviços de origem. A rotação de uma DEK ou KEK não muda credenciais externas.

## Mudança de KEK e OpenBao

Para AWS KMS, adicionar os ARNs de destino a `KEYORA_KMS_ALLOWED_ARNS`, conceder as operações KMS correspondentes e escolher o novo padrão em `/key-providers`. Aplicar o rewrap paginado de todos os ambientes relevantes. Preservar a KEK original para recuperar backups que ainda guardam os envelopes antigos. A rotação interna gerida pelo AWS KMS conserva o ARN e o serviço mantém as versões necessárias para desencriptação.

OpenBao requer HTTPS, uma chave Transit AES-256-GCM derivada e sem encriptação convergente, e acesso ao token pela montagem `KEYORA_OPENBAO_TOKEN_FILE`. Usar `KEYORA_KEY_PROVIDER=openbao`, `KEYORA_OPENBAO_ADDR`, `KEYORA_OPENBAO_KEY` e, se necessário, `KEYORA_OPENBAO_MOUNT`. A política deve restringir os endpoints ao nome da chave. Esta integração está disponível em desenvolvimento. [API Transit OpenBao](https://openbao.org/docs/next/api/secret/transit/).
