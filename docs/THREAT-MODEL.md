# Modelo de ameaças

| Fronteira | Risco | Controlo |
| --- | --- | --- |
| Cliente → proxy TLS → API | Roubo de tokens, envenenamento de cabeçalhos, CSRF | TLS, origem permitida, Bearer sem cookies automáticos, PKCE com estado e nonce, limite Redis, rede privada entre proxy e API |
| Identidade → API | JWT de emissor, audiência ou algoritmo errado | Emissor configurado, JWKS verificado, audiência e algoritmos fixos, sujeitos previamente associados |
| Tenant → tenant | BOLA por UUID, privilégios e vínculos cruzados | Consultas com tenant, autorização no âmbito do recurso, FKs compostas, precedência de DENY e transacções serializadas |
| API → PostgreSQL | Exfiltração ou adulteração de valores | Envelope encryption, AAD por recurso e versão, KEK externa, TLS e role de runtime limitada |
| API → KMS | Confused deputy, acesso indevido ou indisponibilidade | ARN explícito, Encryption Context, IAM dedicado e falha fechada |
| API → Redis/BullMQ | Execução repetida, evasão de rate limiting, fuga de dados | Rede privada, autenticação, envelopes de jobs com IDs, validação em PostgreSQL e retries idempotentes |
| API → Elasticsearch | Alteração, perda ou exposição de auditoria | PostgreSQL autoritativo append-only, exportação assíncrona idempotente e credenciais dedicadas |
| Runtime → CLI, CI/CD ou estação | Exfiltração após acesso autorizado | Escopos restritos, expiração, auditoria e protecção do ambiente que recebe os valores |
| Operador → backups | Roubo, rollback e reutilização de IVs | Backups encriptados e imutáveis, restauração isolada e rotação de todas as DEKs antes de activar escritas |
| API ou host comprometido | Memória e privilégios IAM capazes de expor valores | Isolamento de processo, IAM mínimo, alertas, rotação de credenciais e procedimento de incidente |

A API trata material de chave em buffers e faz a limpeza em `finally`. O runtime V8 pode reter cópias do conteúdo em strings, respostas, TLS ou buffers internos. Desactivar core dumps e limitar a inspeção do processo. Compromissos simultâneos da API e do KMS permitem desencriptação com os privilégios dessa instância. O controlo de integridade da auditoria não protege de superutilizadores da base de dados. Preservar uma cópia externa imutável conforme a retenção exigida.
