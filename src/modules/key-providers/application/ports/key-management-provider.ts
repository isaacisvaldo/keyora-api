export interface KeyContext {
  organizationId: string;
  projectId: string;
  environmentId: string;
  keyId: string;
  version: string;
}

export interface WrappedKey {
  ciphertext: Buffer;
  keyRef: string;
}

export interface KeyManagementProvider {
  generateDataKey(keyRef: string, context: KeyContext): Promise<WrappedKey>;
  decryptDataKey(key: WrappedKey, context: KeyContext): Promise<Buffer>;
  reEncryptDataKey(key: WrappedKey, target: string, context: KeyContext): Promise<WrappedKey>;
  getKeyMetadata(keyRef: string): Promise<{ keyRef: string; enabled: boolean }>;
  validateProvider(keyRef: string): Promise<void>;
  healthCheck(keyRef: string): Promise<boolean>;
}

export interface ProviderRegistry {
  defaultKey(): { kind: string; keyRef: string };
  get(kind: string): KeyManagementProvider;
  canConfigure(kind: string, keyRef: string): boolean;
}
