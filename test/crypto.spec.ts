import { randomBytes } from 'node:crypto';
import { aad, open, seal } from '../src/modules/encryption/domain/envelope';
import { LocalDevelopmentProvider } from '../src/modules/key-providers/infrastructure/providers';
import { parseImport } from '../src/modules/secrets/domain/import';

test('GCM authenticates the ciphertext, tag, key and resource context', () => {
  const key = randomBytes(32);
  const value = Buffer.from('fictitious value');
  const context = aad(['tenant-a', 'project-a', 'DEV', 'secret-a', 1]);
  const envelope = seal(key, randomBytes(12), value, context);
  expect(open(key, envelope, context)).toEqual(value);
  const modified = Buffer.from(envelope.ciphertext);
  modified[0] ^= 1;
  expect(() => open(key, { ...envelope, ciphertext: modified }, context)).toThrow(
    'CIPHERTEXT_INTEGRITY_FAILURE',
  );
  expect(() => open(key, { ...envelope, auth_tag: randomBytes(16) }, context)).toThrow(
    'CIPHERTEXT_INTEGRITY_FAILURE',
  );
  expect(() => open(randomBytes(32), envelope, context)).toThrow('CIPHERTEXT_INTEGRITY_FAILURE');
  expect(() => open(key, envelope, aad(['tenant-b', 'project-a', 'DEV', 'secret-a', 1]))).toThrow(
    'CIPHERTEXT_INTEGRITY_FAILURE',
  );
});

test('the development provider binds a wrapped DEK to its context and refuses production', async () => {
  const provider = new LocalDevelopmentProvider(randomBytes(32));
  const context = { organizationId: '1', projectId: '2', environmentId: '3', keyId: '4', version: '1' };
  const wrapped = await provider.generateDataKey('local-development-v1', context);
  const dek = await provider.decryptDataKey(wrapped, context);
  expect(dek).toHaveLength(32);
  await expect(provider.decryptDataKey(wrapped, { ...context, version: '2' })).rejects.toThrow(
    'CIPHERTEXT_INTEGRITY_FAILURE',
  );
  const replacement = await provider.reEncryptDataKey(wrapped, 'next', context);
  expect(await provider.decryptDataKey(replacement, context)).toEqual(dek);
  const old = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    expect(() => new LocalDevelopmentProvider(randomBytes(32))).toThrow('LOCAL_PROVIDER_FORBIDDEN');
  } finally {
    process.env.NODE_ENV = old;
  }
});

test('imports env literal data, multiline text, special names, and rejects collisions and invalid JSON', () => {
  expect(
    parseImport('env', '# comment\nexport A="$(echo no)#yes"\nMULTI="a\nb"\nPORT=3000 # port\n'),
  ).toEqual([
    ['A', '$(echo no)#yes'],
    ['MULTI', 'a\nb'],
    ['PORT', '3000'],
  ]);
  expect(parseImport('json', '{"__proto__":"present","A":"a\\nb"}')).toEqual([
    ['__proto__', 'present'],
    ['A', 'a\nb'],
  ]);
  expect(() => parseImport('env', 'A=1\nA=2')).toThrow('INVALID_IMPORT_ENTRY');
  expect(() => parseImport('env', 'run some task')).toThrow('INVALID_IMPORT_ENV');
  expect(() => parseImport('json', '{"A":"1","A":"2"}')).toThrow('INVALID_IMPORT_ENTRY');
  expect(() => parseImport('json', '{"A":1}')).toThrow('INVALID_IMPORT_JSON');
});
