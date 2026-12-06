import { createHash } from 'node:crypto';
import { Oidc } from '../src/modules/auth/infrastructure/oidc';
import { OpenBaoProvider } from '../src/modules/key-providers/infrastructure/openbao';
import type { Cache } from '../src/shared/application/ports/cache';

test('OIDC validates S256, nonce, issuer, audience, signature and one-time state', async () => {
  const { generateKeyPair, exportJWK, SignJWT } = await import('jose');
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const issuer = 'https://id.example.invalid';
  const clientId = 'keyora-test';
  const values = new Map<string, string>();
  const cache: Cache = {
    async set(key, value) {
      values.set(key, value);
    },
    async get(key) {
      return values.get(key) ?? null;
    },
    async take(key) {
      const value = values.get(key);
      values.delete(key);
      return value ?? null;
    },
    async acquire() {
      return true;
    },
    async rate() {
      return true;
    },
    async ping() {},
  };
  const oidc = new Oidc(
    [
      {
        id: 'test',
        issuer,
        clientId,
        redirectUri: 'https://web.example.invalid/cb',
        algorithms: ['RS256'],
        acr: ['test-mfa'],
        workloadAudiences: ['keyora-ci'],
      },
    ],
    cache,
  );
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-id', alg: 'RS256' };
  const metadata = {
    issuer,
    jwks_uri: issuer + '/jwks',
    authorization_endpoint: issuer + '/authorize',
    token_endpoint: issuer + '/token',
    code_challenge_methods_supported: ['S256'],
  };
  let idToken = '';
  const mock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('openid-configuration')) return Response.json(metadata);
    if (url.endsWith('/jwks')) return Response.json({ keys: [jwk] });
    if (url.endsWith('/token')) {
      expect(init?.body).toBeInstanceOf(URLSearchParams);
      return Response.json({ id_token: idToken });
    }
    throw new Error('Unexpected OIDC test URL');
  });
  try {
    const verifier = 'a'.repeat(43);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const flow = await oidc.start('test', challenge);
    const authorization = new URL(flow.authorizationUrl);
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    async function sign(audience: string, nonce?: string, tokenIssuer = issuer) {
      return new SignJWT(nonce ? { nonce, acr: 'test-mfa' } : { azp: 'ci-application' })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-id' })
        .setIssuer(tokenIssuer)
        .setAudience(audience)
        .setSubject('stable-id')
        .setIssuedAt()
        .setExpirationTime('60s')
        .sign(privateKey);
    }
    idToken = await sign(clientId, authorization.searchParams.get('nonce')!);
    const info = await oidc.complete({ ticket: flow.ticket, state: flow.state, verifier, code: 'test-code' });
    expect(info.subject).toBe('stable-id');
    await expect(
      oidc.complete({ ticket: flow.ticket, state: flow.state, verifier, code: 'test-code' }),
    ).rejects.toThrow('UNAUTHENTICATED');
    const wrong = await oidc.start('test', challenge);
    idToken = await sign(clientId, 'nonce-elsewhere');
    await expect(
      oidc.complete({ ticket: wrong.ticket, state: wrong.state, verifier, code: 'test-code' }),
    ).rejects.toThrow('UNAUTHENTICATED');
    await expect(oidc.workload(issuer, 'keyora-ci', await sign('wrong-audience'))).rejects.toThrow(
      'UNAUTHENTICATED',
    );
    await expect(
      oidc.workload(issuer, 'keyora-ci', await sign('keyora-ci', undefined, 'https://other.example.invalid')),
    ).rejects.toThrow('UNAUTHENTICATED');
    await expect(oidc.workload(issuer, 'keyora-ci', await sign('keyora-ci'))).resolves.toMatchObject({
      subject: 'stable-id',
    });
  } finally {
    mock.mockRestore();
  }
});

test('OpenBao sends derived context and persists only a wrapped envelope', async () => {
  const ctx = { organizationId: 'o', projectId: 'p', environmentId: 'e', keyId: 'k', version: '1' };
  const transit = new OpenBaoProvider('https://bao.example.invalid', () => 'test-token');
  const dek = Buffer.alloc(32, 7);
  const mock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/keys/keyora'))
      return Response.json({
        data: {
          type: 'aes256-gcm96',
          derived: true,
          convergent_encryption: false,
          supports_encryption: true,
          supports_decryption: true,
        },
      });
    const data = JSON.parse(String(init?.body));
    expect(JSON.parse(Buffer.from(data.context, 'base64').toString())).toEqual([
      'keyora:bao:v1',
      'o',
      'p',
      'e',
      'k',
      '1',
    ]);
    if (url.endsWith('/datakey/wrapped/keyora')) {
      expect(data.bits).toBe(256);
      return Response.json({ data: { ciphertext: 'vault:v1:YQ==' } });
    }
    if (url.endsWith('/decrypt/keyora'))
      return Response.json({ data: { plaintext: dek.toString('base64') } });
    throw new Error('Unexpected test request');
  });
  try {
    expect(await transit.healthCheck('keyora')).toBe(true);
    const wrapped = await transit.generateDataKey('keyora', ctx);
    expect(wrapped.ciphertext.toString()).toBe('vault:v1:YQ==');
    expect(await transit.decryptDataKey(wrapped, ctx)).toEqual(dek);
  } finally {
    mock.mockRestore();
    dek.fill(0);
  }
});
