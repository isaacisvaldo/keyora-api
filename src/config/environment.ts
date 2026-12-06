import { readFileSync } from 'node:fs';
import type { IssuerConfig } from '../modules/auth/infrastructure/oidc';

function bool(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  if (value !== 'true' && value !== 'false') throw new Error(`Invalid boolean: ${name}`);
  return value === 'true';
}

export function mounted(name: string): string | undefined {
  const file = process.env[name + '_FILE'];
  return file ? readFileSync(file, 'utf8').trim() : process.env[name];
}

export function settings() {
  const production = process.env.NODE_ENV === 'production';
  const kind = process.env.KEYORA_KEY_PROVIDER ?? (production ? '' : 'local');
  const redisUrl = mounted('REDIS_URL');
  if (!redisUrl || !/^rediss?:\/\//.test(redisUrl)) throw new Error('REDIS_URL must be provided');
  const proxies = (process.env.KEYORA_TRUST_PROXIES ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const origins = (process.env.KEYORA_CORS_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  for (const origin of origins) {
    const url = new URL(origin);
    if ((production && url.protocol !== 'https:') || url.origin !== origin)
      throw new Error('Invalid CORS origin');
  }
  if (production && !proxies.length) throw new Error('KEYORA_TRUST_PROXIES is required for TLS termination');
  if (proxies.some((value) => ['0.0.0.0/0', '::/0', '*', 'true'].includes(value)))
    throw new Error('Invalid trusted proxy');
  if (!bool('KEYORA_AUDIT_ENABLED', true)) throw new Error('Mandatory audit cannot be disabled');
  const config = mounted('KEYORA_OIDC_CONFIG');
  const issuers: IssuerConfig[] = config ? JSON.parse(config) : [];
  if (!Array.isArray(issuers) || (production && !issuers.length))
    throw new Error('Set KEYORA_OIDC_CONFIG_FILE');
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const elasticUrl = process.env.KEYORA_ELASTICSEARCH_URL;
  const elasticToken = mounted('KEYORA_ELASTICSEARCH_TOKEN');
  if (elasticUrl) {
    const url = new URL(elasticUrl);
    if (url.username || url.password || (production && (url.protocol !== 'https:' || !elasticToken))) {
      throw new Error('Invalid Elasticsearch endpoint configuration');
    }
  }
  return {
    production,
    port,
    kind,
    keyRef:
      kind === 'local'
        ? 'local-development-v1'
        : ((kind === 'openbao' ? process.env.KEYORA_OPENBAO_KEY : process.env.KEYORA_KMS_KEY_ARN) ?? ''),
    redisUrl,
    proxies,
    origins,
    issuers,
    elasticUrl,
    elasticToken,
    rotation: bool('KEYORA_ROTATION_ENABLED', true),
    registration: bool('KEYORA_REGISTRATION_ENABLED', false),
    swagger: bool('KEYORA_SWAGGER_ENABLED', !production),
  };
}
export type Config = ReturnType<typeof settings>;
