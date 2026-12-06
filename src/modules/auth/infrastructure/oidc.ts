import { createHash, randomBytes } from 'node:crypto';
import type { JWTVerifyGetKey, JWTPayload } from 'jose' with { 'resolution-mode': 'import' };
import { Cache } from '../../../shared/application/ports/cache';
import { conflict, DomainError, invalid, unauthorized, unavailable } from '../../../shared/domain/model';
import { Identity, IdentityProvider } from '../application/ports/identity';

export interface IssuerConfig {
  id: string;
  issuer: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  algorithms: ('RS256' | 'ES256' | 'PS256')[];
  acr?: string[];
  workloadAudiences?: string[];
}
interface Discovery {
  issuer: string;
  jwks_uri: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  device_authorization_endpoint?: string;
  code_challenge_methods_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
}
interface TokenResult {
  id_token?: string;
  error?: string;
}
interface CodeFlow {
  providerId: string;
  state: string;
  nonce: string;
  challenge: string;
}
interface DeviceFlow {
  providerId: string;
  hash: string;
  interval: number;
  expiresAt: number;
}
const opaque = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');

export class Oidc implements IdentityProvider {
  private readonly cached = new Map<string, { expires: number; metadata: Discovery }>();
  private readonly keys = new Map<string, { uri: string; get: JWTVerifyGetKey }>();

  constructor(
    private readonly configs: IssuerConfig[],
    private readonly cache: Cache,
  ) {
    if (
      new Set(configs.map((c) => c.id)).size !== configs.length ||
      new Set(configs.map((c) => c.issuer)).size !== configs.length
    )
      throw new Error('Duplicate OIDC configuration');
    for (const config of configs) {
      this.https(config.issuer);
      if (config.redirectUri) this.https(config.redirectUri);
      if (
        !config.id ||
        !Array.isArray(config.algorithms) ||
        !config.algorithms.length ||
        config.algorithms.some((value) => !['RS256', 'ES256', 'PS256'].includes(value))
      )
        throw new Error('Invalid OIDC configuration');
      if (config.clientId && config.workloadAudiences?.includes(config.clientId))
        throw new Error('Use separate OIDC and workload audiences');
    }
  }

  private https(value: string): string {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash)
      throw invalid('OIDC_INVALID_ENDPOINT');
    return url.toString();
  }

  private config(id: string): IssuerConfig {
    const config = this.configs.find((candidate) => candidate.id === id);
    if (!config) throw unauthorized();
    return config;
  }

  private async json<T>(
    url: string,
    params?: URLSearchParams,
    client?: { id: string; secret: string },
  ): Promise<T> {
    try {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (client) {
        const encoded = (value: string) => new URLSearchParams({ value }).toString().slice('value='.length);
        headers.authorization =
          'Basic ' + Buffer.from(encoded(client.id) + ':' + encoded(client.secret)).toString('base64');
      }
      const response = await fetch(this.https(url), {
        ...(params ? { method: 'POST', body: params } : {}),
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok && (!params || response.status !== 400)) throw unavailable('OIDC_UNAVAILABLE');
      const body = await response.text();
      if (Buffer.byteLength(body) > 256 * 1024) throw unavailable('OIDC_UNAVAILABLE');
      return JSON.parse(body) as T;
    } catch {
      throw unavailable('OIDC_UNAVAILABLE');
    }
  }

  private async metadata(config: IssuerConfig): Promise<Discovery> {
    const previous = this.cached.get(config.id);
    if (previous && previous.expires > Date.now()) return previous.metadata;
    const metadata = await this.json<Discovery>(
      config.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration',
    );
    if (metadata.issuer !== config.issuer || !metadata.jwks_uri) throw unavailable('OIDC_DISCOVERY_INVALID');
    this.https(metadata.jwks_uri);
    this.cached.set(config.id, { metadata, expires: Date.now() + 600000 });
    return metadata;
  }

  private async verified(config: IssuerConfig, audience: string, token: string): Promise<JWTPayload> {
    const metadata = await this.metadata(config);
    const { createRemoteJWKSet, jwtVerify } = await import('jose');
    let jwks = this.keys.get(config.id);
    if (!jwks || jwks.uri !== metadata.jwks_uri) {
      jwks = {
        uri: metadata.jwks_uri,
        get: createRemoteJWKSet(new URL(this.https(metadata.jwks_uri)), { timeoutDuration: 4000 }),
      };
      this.keys.set(config.id, jwks);
    }
    try {
      const { payload } = await jwtVerify(token, jwks.get, {
        issuer: config.issuer,
        audience,
        algorithms: config.algorithms,
        requiredClaims: ['sub', 'exp', 'iat'],
        maxTokenAge: '10m',
        clockTolerance: 5,
      });
      if (!payload.sub || !payload.exp) throw unauthorized();
      return payload;
    } catch {
      throw unauthorized();
    }
  }

  private async identity(config: IssuerConfig, token: string | undefined, nonce?: string): Promise<Identity> {
    if (!token || !config.clientId) throw unauthorized();
    const payload = await this.verified(config, config.clientId, token);
    if (
      (nonce && payload.nonce !== nonce) ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== config.clientId) ||
      (payload.azp !== undefined && payload.azp !== config.clientId)
    )
      throw unauthorized();
    if (config.acr?.length && (typeof payload.acr !== 'string' || !config.acr.includes(payload.acr)))
      throw unauthorized();
    return { issuer: config.issuer, subject: payload.sub!, expiresAt: payload.exp! };
  }

  async start(providerId: string, codeChallenge: string) {
    const config = this.config(providerId);
    const metadata = await this.metadata(config);
    if (
      !config.clientId ||
      !config.redirectUri ||
      !metadata.authorization_endpoint ||
      (metadata.code_challenge_methods_supported &&
        !metadata.code_challenge_methods_supported.includes('S256'))
    ) {
      throw unavailable('OIDC_CODE_FLOW_UNAVAILABLE');
    }
    const ticket = opaque();
    const state = opaque();
    const nonce = opaque();
    const url = new URL(this.https(metadata.authorization_endpoint));
    for (const [key, value] of Object.entries({
      response_type: 'code',
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      scope: 'openid',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    }))
      url.searchParams.set(key, value);
    if (config.acr?.length) url.searchParams.set('acr_values', config.acr.join(' '));
    await this.cache.set(
      'oidc:code:' + digest(ticket),
      JSON.stringify({ providerId, state, nonce, challenge: codeChallenge }),
      300,
    );
    return { authorizationUrl: url.toString(), ticket, state };
  }

  private token(config: IssuerConfig, metadata: Discovery, params: URLSearchParams) {
    if (!metadata.token_endpoint || !config.clientId) throw unavailable('OIDC_TOKEN_ENDPOINT_UNAVAILABLE');
    if (config.clientSecret) {
      if (
        metadata.token_endpoint_auth_methods_supported &&
        !metadata.token_endpoint_auth_methods_supported.includes('client_secret_basic')
      ) {
        throw unavailable('OIDC_CLIENT_AUTH_UNAVAILABLE');
      }
      return this.json<TokenResult>(metadata.token_endpoint, params, {
        id: config.clientId,
        secret: config.clientSecret,
      });
    }
    params.set('client_id', config.clientId);
    return this.json<TokenResult>(metadata.token_endpoint, params);
  }

  async complete(input: { ticket: string; state: string; verifier: string; code: string }) {
    const flow = await this.cache.take('oidc:code:' + digest(input.ticket));
    if (!flow) throw unauthorized();
    const { providerId, state, nonce, challenge } = JSON.parse(flow) as CodeFlow;
    if (state !== input.state || digest(input.verifier) !== challenge) throw unauthorized();
    const config = this.config(providerId);
    const metadata = await this.metadata(config);
    const result = await this.token(
      config,
      metadata,
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: input.verifier,
        redirect_uri: config.redirectUri!,
      }),
    );
    return this.identity(config, result.id_token, nonce);
  }

  async deviceStart(providerId: string) {
    const config = this.config(providerId);
    const metadata = await this.metadata(config);
    if (!metadata.device_authorization_endpoint || !config.clientId)
      throw new DomainError(501, 'OIDC_DEVICE_FLOW_UNSUPPORTED');
    const client = config.clientSecret ? { id: config.clientId, secret: config.clientSecret } : undefined;
    const result = await this.json<{
      device_code?: string;
      user_code?: string;
      verification_uri?: string;
      verification_uri_complete?: string;
      expires_in?: number;
      interval?: number;
    }>(
      metadata.device_authorization_endpoint,
      new URLSearchParams({ client_id: config.clientId, scope: 'openid' }),
      client,
    );
    if (
      !result.device_code ||
      !result.user_code ||
      !result.verification_uri ||
      !Number.isSafeInteger(result.expires_in) ||
      result.expires_in! < 1
    )
      throw unavailable('OIDC_DEVICE_FLOW_UNAVAILABLE');
    const ticket = opaque();
    const expiresIn = Math.min(900, result.expires_in!);
    const interval = Math.max(5, Number.isSafeInteger(result.interval) ? result.interval! : 5);
    const flow = {
      providerId,
      hash: digest(result.device_code),
      interval,
      expiresAt: Date.now() + expiresIn * 1000,
    };
    await this.cache.set('oidc:device:' + digest(ticket), JSON.stringify(flow), expiresIn);
    return {
      ticket,
      deviceCode: result.device_code,
      userCode: result.user_code,
      verificationUri: this.https(result.verification_uri),
      verificationUriComplete: result.verification_uri_complete
        ? this.https(result.verification_uri_complete)
        : undefined,
      expiresIn,
      interval,
    };
  }

  async devicePoll(ticket: string, deviceCode: string) {
    const key = 'oidc:device:' + digest(ticket);
    const flow = await this.cache.get(key);
    if (!flow) throw unauthorized();
    const { providerId, hash, interval, expiresAt } = JSON.parse(flow) as DeviceFlow;
    if (hash !== digest(deviceCode)) throw unauthorized();
    if (!(await this.cache.acquire(key + ':poll', interval)))
      throw new DomainError(429, 'OIDC_DEVICE_SLOW_DOWN');
    const config = this.config(providerId);
    const metadata = await this.metadata(config);
    const result = await this.token(
      config,
      metadata,
      new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: deviceCode,
      }),
    );
    if (result.error === 'authorization_pending') throw conflict('OIDC_DEVICE_PENDING');
    if (result.error === 'slow_down') {
      const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
      if (remaining <= 0) throw unauthorized();
      await this.cache.set(
        key,
        JSON.stringify({ providerId, hash, interval: interval + 5, expiresAt }),
        remaining,
      );
      await this.cache.set(key + ':poll', '1', interval + 5);
      throw new DomainError(429, 'OIDC_DEVICE_SLOW_DOWN');
    }
    if (!(await this.cache.take(key))) throw unauthorized();
    return this.identity(config, result.id_token);
  }

  async workload(issuer: string, audience: string, token: string) {
    const config = this.configs.find(
      (candidate) => candidate.issuer === issuer && candidate.workloadAudiences?.includes(audience),
    );
    if (!config) throw unauthorized();
    const payload = await this.verified(config, audience, token);
    if (typeof payload.aud !== 'string' && payload.aud?.length !== 1) throw unauthorized();
    return { issuer, subject: payload.sub!, expiresAt: payload.exp! };
  }
}
