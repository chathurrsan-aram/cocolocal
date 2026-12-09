// Network helpers for click & collect on Vercel.
//
// Vercel functions have been seen failing every name lookup for the Upstash Redis host with
// "getaddrinfo EBUSY" (December 2026). That happens when Node asks for IPv4 and IPv6 addresses in
// one go. preferIpv4Lookups() asks for IPv4 first and only falls back to the normal lookup if that
// fails. Vercel functions reach the internet over IPv4, so nothing is lost.
//
// FallbackStore keeps the demo usable if Redis still can't be reached: preview mode only, it
// switches that server to its own memory (the same as having no database) and says so on the
// staff set-up panel. Live mode never uses it: real orders must be saved.
import dns from 'node:dns';
import type { WheelStore } from '../wheel/store.ts';

type LookupCallback = (err: NodeJS.ErrnoException | null, ...rest: unknown[]) => void;

export function preferIpv4Lookups() {
  const g = globalThis as unknown as { __cocoIpv4Lookups?: boolean };
  if (g.__cocoIpv4Lookups) return;
  g.__cocoIpv4Lookups = true;
  const original = dns.lookup;
  const patched = (hostname: string, options: unknown, callback?: unknown) => {
    const cb = (typeof options === 'function' ? options : callback) as LookupCallback;
    const opts: dns.LookupOptions = typeof options === 'function' || options == null ? {}
      : typeof options === 'number' ? { family: options } : { ...(options as dns.LookupOptions) };
    const family = opts.family;
    if (family === 4 || family === 6 || family === 'IPv4' || family === 'IPv6') {
      return Reflect.apply(original, dns, [hostname, opts, cb]);
    }
    return Reflect.apply(original, dns, [hostname, { ...opts, family: 4 }, (err: NodeJS.ErrnoException | null, ...rest: unknown[]) => {
      if (!err) return cb(null, ...rest);
      Reflect.apply(original, dns, [hostname, opts, cb]);
    }]);
  };
  dns.lookup = patched as unknown as typeof dns.lookup;
}

const NETWORK_CODES = new Set([
  'EBUSY', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT',
]);

/** True for "couldn't reach the server" errors, false for answers the server gave. */
export function isNetworkError(err: unknown) {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string } } | null;
  const code = e?.cause?.code ?? e?.code;
  if (code && NETWORK_CODES.has(code)) return true;
  return e?.name === 'TypeError' && /fetch failed/i.test(e.message ?? '');
}

export class FallbackStore implements WheelStore {
  /** When this server gave up on Redis and switched to memory, or null while Redis works. */
  degradedSince: string | null = null;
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
