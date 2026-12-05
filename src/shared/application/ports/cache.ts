export interface Cache {
  set(key: string, value: string, ttl: number): Promise<void>;
  get(key: string): Promise<string | null>;
  take(key: string): Promise<string | null>;
  acquire(key: string, ttl: number): Promise<boolean>;
  rate(key: string, limit: number, seconds: number): Promise<boolean>;
  ping(): Promise<void>;
}
