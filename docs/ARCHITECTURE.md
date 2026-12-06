# Arquitectura da Keyora API

A referência `team-management/backend-api` fornece a organização por módulo, a direcção das dependências, os contratos dos repositórios, a composição NestJS e o uso de migrations explícitas. Os controllers delegam em casos de uso. O domínio contém as regras puras. Os adapters TypeORM, Redis e de identidade implementam as fronteiras externas.

```mermaid
flowchart LR
    C[Keyora Web / CLI / workload] --> P[Proxy TLS]
    P --> H[NestJS HTTP]
    H --> A[Casos de uso]
    A --> Z[RBAC e políticas contextuais]
    A --> D[(PostgreSQL)]
    A --> K[KMS / provider de desenvolvimento]
    H --> I[Fornecedor OIDC / JWKS]
    H --> R[(Redis)]
    D --> J[Outbox e BullMQ]
    R --> J
    J --> A
    J --> E[(Elasticsearch)]
```

A API identifica cada tenant pelo cabeçalho `X-Organization-Id` ou pelo slug no pedido runtime. A identidade já autenticada é validada nesse tenant. FKs compostas reforçam o isolamento de recursos. O adapter limita a consulta pelo tenant. As transacções incluem as alterações, a auditoria obrigatória e as notificações persistidas. Locks transaccionais por organização serializam mudanças de permissões, alterações de segredos e a rotação. Uma leitura que devolve valores só responde depois do commit auditado.

## Modelo de dados

```mermaid
erDiagram
    USERS ||--o{ EXTERNAL_IDENTITIES : federates
    USERS ||--o{ SESSIONS : opens
    SESSIONS ||--o{ REFRESH_TOKENS : rotates
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : contains
    USERS ||--o{ ORGANIZATION_MEMBERS : joins
    ORGANIZATIONS ||--o{ TEAMS : contains
    TEAMS ||--o{ TEAM_MEMBERS : contains
    ORGANIZATIONS ||--o{ PROJECTS : owns
    PROJECTS ||--o{ PROJECT_MEMBERS : contains
    PROJECTS ||--o{ ENVIRONMENTS : owns
    ENVIRONMENTS ||--o{ SECRETS : contains
    SECRETS ||--o{ SECRET_VERSIONS : versions
    ENVIRONMENTS ||--|| ENCRYPTION_KEYS : uses
    KEY_PROVIDERS ||--o{ ENCRYPTION_KEY_VERSIONS : wraps
    ENCRYPTION_KEYS ||--o{ ENCRYPTION_KEY_VERSIONS : versions
    ENCRYPTION_KEY_VERSIONS ||--o{ SECRET_VERSIONS : encrypts
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : maps
    ACCESS_POLICIES ||--o{ POLICY_BINDINGS : binds
    ORGANIZATIONS ||--o{ MACHINE_IDENTITIES : owns
    MACHINE_IDENTITIES ||--|| SERVICE_ACCOUNTS : authenticates
    SERVICE_ACCOUNTS ||--o{ SERVICE_ACCOUNT_CREDENTIALS : bootstraps
    ORGANIZATIONS ||--o{ ACCESS_REQUESTS : receives
    ACCESS_REQUESTS ||--o{ APPROVALS : receives
    ORGANIZATIONS ||--o{ AUDIT_LOGS : records
    ORGANIZATIONS ||--o{ SECURITY_EVENTS : records
    ENCRYPTION_KEYS ||--o{ ROTATION_JOBS : rotates
    ORGANIZATIONS ||--o{ INTEGRATIONS : configures
    ORGANIZATIONS ||--o{ NOTIFICATIONS : receives
    ORGANIZATIONS ||--|| ORGANIZATION_SETTINGS : configures
```

Cada versão de DEK tem um envelope e um contexto KMS que inclui a organização, o projecto, o ambiente e a versão da chave. A AAD dos segredos usa uma lista JSON de posição fixa, incluindo os IDs da organização, projecto, ambiente, segredo, versão do segredo e DEK. O contador PostgreSQL fornece um nonce de 96 bits com prefixo fixo e um contador de 64 bits. A sequência avança mesmo quando uma transacção aborta. As versões aceitam até 1 048 576 escritas persistidas. Cada ambiente conserva até 100 000 versões históricas e correntes para reservar capacidade durante a reencriptação. Uma nova DEK recebe novas escritas antes da migração. A rotação percorre todas as versões de segredos, inclusive o histórico, e conserva o material anterior para recuperação sujeita à retenção. Uma restauração histórica cria outra versão.

Referências para a política criptográfica e a autenticação. [NIST SP 800-38D](https://csrc.nist.gov/pubs/sp/800/38/d/final), [AWS KMS](https://docs.aws.amazon.com/kms/latest/cryptographic-details/generating-data-keys.html), [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html).
