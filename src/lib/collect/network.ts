// Keeps the click & collect demo usable when Redis can't be reached.
//
// FallbackStore is used in preview mode only. If a Redis call fails because the server can't be
// reached (not because Redis answered with an error), that server switches to its own memory, the
// same as having no database, and the staff set-up panel says so. Live mode never uses it: real
// orders must be saved.
//
// Seen on 9 Dec 2026: the Redis address in Vercel pointed at a database that doesn't exist, and
// Vercel's functions reported that as "getaddrinfo EBUSY" (a direct DNS query said ENOTFOUND).
import type { WheelStore } from '../wheel/store.ts';

const NETWORK_CODES = new Set([
  'EBUSY', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT',
]);

function networkErrorCode(err: unknown) {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.cause?.code ?? e?.code ?? null;
}

/** True for "couldn't reach the server" errors, false for answers the server gave. */
export function isNetworkError(err: unknown) {
  const e = err as { name?: string; message?: string } | null;
  const code = networkErrorCode(err);
  if (code && NETWORK_CODES.has(code)) return true;
  return e?.name === 'TypeError' && /fetch failed/i.test(e.message ?? '');
}

export class FallbackStore implements WheelStore {
  /** When this server gave up on Redis and switched to memory, or null while Redis works. */
  degradedSince: string | null = null;
  /** The network error code behind that, such as EBUSY or ENOTFOUND. */
  degradedCode: string | null = null;
  private primary: WheelStore;
  private fallback: WheelStore;
  private log: (message: string, err: unknown) => void;
  constructor(primary: WheelStore, fallback: WheelStore, log: (message: string, err: unknown) => void = (message, err) => console.error(message, err)) {
    this.primary = primary;
    this.fallback = fallback;
    this.log = log;
  }

  private async run<T>(op: (store: WheelStore) => Promise<T>): Promise<T> {
    if (this.degradedSince) return op(this.fallback);
    try {
      return await op(this.primary);
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      if (!this.degradedSince) {
        this.degradedSince = new Date().toISOString();
        this.degradedCode = networkErrorCode(err);
        this.log('[collect] Redis unreachable: this demo server keeps orders in memory from now on', err);
      }
      return op(this.fallback);
    }
  }

  get(key: string) { return this.run(s => s.get(key)); }
  set(key: string, value: string, opts?: { nx?: boolean; ex?: number }) { return this.run(s => s.set(key, value, opts)); }
  del(key: string) { return this.run(s => s.del(key)); }
  incr(key: string, ex: number) { return this.run(s => s.incr(key, ex)); }
  hincrby(key: string, field: string, by?: number, ex?: number) { return this.run(s => s.hincrby(key, field, by, ex)); }
  hgetall(key: string) { return this.run(s => s.hgetall(key)); }
  rpush(key: string, value: string) { return this.run(s => s.rpush(key, value)); }
  lrange(key: string, start: number, stop: number) { return this.run(s => s.lrange(key, start, stop)); }
  mget(keys: string[]) { return this.run(s => s.mget(keys)); }
}
