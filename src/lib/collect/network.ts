// Network helpers for click & collect on Vercel.
//
// On 9 Dec 2026 Vercel preview functions (iad1, Node 24) failed every system name lookup for the
// Upstash Redis host with "getaddrinfo EBUSY", even when asking for IPv4 only. Others have reported
// the same on preview deployments. hardenDnsLookups() keeps the system lookup but, when it fails
// like that, asks the DNS server directly (Node's built-in resolver) and then, if that fails too,
// Cloudflare's DNS over HTTPS at 1.1.1.1 (an IP address, so it needs no lookup itself). Answers are
// cached for five minutes. Nothing changes while the system lookup works.
//
// FallbackStore keeps the demo usable if Redis still can't be reached: preview mode only, it
// switches that server to its own memory (the same as having no database) and says so on the
// staff set-up panel. Live mode never uses it: real orders must be saved.
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import type { WheelStore } from '../wheel/store.ts';

type LookupCallback = (err: NodeJS.ErrnoException | null, ...rest: unknown[]) => void;
export type Address = { address: string; family: 4 | 6 };
export type Resolver = (hostname: string) => Promise<Address[]>;

/** System lookup failures that mean "the resolver is broken", not "no such host". */
const BROKEN_LOOKUP = new Set(['EBUSY', 'EAI_AGAIN', 'EAI_SYSTEM', 'EAI_FAIL', 'ESERVFAIL', 'ETIMEOUT', 'ETIMEDOUT', 'ECONNREFUSED']);
const CACHE_MS = 5 * 60_000;

/** Asks the DNS server from /etc/resolv.conf directly, without the system resolver. */
export const resolveDirect: Resolver = hostname => new Promise((resolve, reject) => {
  const resolver = new dns.Resolver({ timeout: 1500, tries: 1 });
  resolver.resolve4(hostname, (err, addresses) => (err ? reject(err) : resolve(addresses.map(address => ({ address, family: 4 as const })))));
});

/** Cloudflare DNS over HTTPS, reached by IP address. */
export const resolveOverHttps: Resolver = hostname => new Promise((resolve, reject) => {
  const req = https.get({
    host: '1.1.1.1', path: `/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
    headers: { accept: 'application/dns-json' }, timeout: 2500,
  }, res => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', chunk => { body += chunk; if (body.length > 64_000) req.destroy(new Error('DNS answer too large')); });
    res.on('end', () => {
      try {
        const data = JSON.parse(body) as { Answer?: { type: number; data: string }[] };
        const found = (data.Answer ?? []).filter(a => a.type === 1 && net.isIPv4(a.data)).map(a => ({ address: a.data, family: 4 as const }));
        if (found.length) resolve(found);
        else reject(Object.assign(new Error(`No IPv4 address for ${hostname}`), { code: 'ENOTFOUND' }));
      } catch (err) {
        reject(err);
      }
    });
  });
  req.on('timeout', () => req.destroy(Object.assign(new Error('DNS over HTTPS timed out'), { code: 'ETIMEDOUT' })));
  req.on('error', reject);
});

/** A dns.lookup replacement. Pure apart from what it is given, so tests can drive it. */
export function createLookup(original: typeof dns.lookup, resolvers: Resolver[], now: () => number = Date.now, log: (message: string) => void = () => {}) {
  const cache = new Map<string, { addresses: Address[]; until: number }>();
  let systemBroken = false;
  return (hostname: string, options: unknown, callback?: unknown) => {
    const cb = (typeof options === 'function' ? options : callback) as LookupCallback;
    const opts: dns.LookupOptions = typeof options === 'function' || options == null ? {}
      : typeof options === 'number' ? { family: options } : { ...(options as dns.LookupOptions) };
    const system = (o: dns.LookupOptions, done: LookupCallback) => Reflect.apply(original, dns, [hostname, o, done]);
    // IPv6-only requests and IP literals go straight to the system lookup, as before.
    if (opts.family === 6 || opts.family === 'IPv6' || net.isIP(hostname)) return system(opts, cb);
    const reply = (addresses: Address[]) => (opts.all ? cb(null, addresses) : cb(null, addresses[0].address, addresses[0].family));
    const cached = cache.get(hostname);
    if (cached && cached.until > now()) { process.nextTick(reply, cached.addresses); return; }

    /** Tries each resolver in turn; calls giveUp if none of them answers. */
    const fallback = async (giveUp: () => void) => {
      for (const resolve of resolvers) {
        try {
          const addresses = await resolve(hostname);
          if (addresses.length) {
            cache.set(hostname, { addresses, until: now() + CACHE_MS });
            log(`[collect] DNS: ${resolve.name || 'fallback'} answered for ${hostname}`);
            return reply(addresses);
          }
        } catch (err) {
          const e = err as NodeJS.ErrnoException;
          log(`[collect] DNS: ${resolve.name || 'fallback'} failed for ${hostname}: ${e?.code ?? ''} ${e?.message ?? err}`);
        }
      }
      giveUp();
    };
    // Once the system lookup has failed like that, go straight to the fallbacks, and give the
    // system lookup another go only if they fail too.
    if (systemBroken) { void fallback(() => system(opts, cb)); return; }
    system(opts, (err, ...rest) => {
      if (!err) return cb(null, ...rest);
      if (!BROKEN_LOOKUP.has(err.code ?? '')) return cb(err);
      log(`[collect] DNS: system lookup failed for ${hostname} (${err.code}), trying fallbacks`);
      systemBroken = true;
      void fallback(() => cb(err));
    });
  };
}

/** Installs createLookup once per server. Only called on Vercel. */
export function hardenDnsLookups() {
  const g = globalThis as unknown as { __cocoDnsLookups?: boolean };
  if (g.__cocoDnsLookups) return;
  g.__cocoDnsLookups = true;
  dns.lookup = createLookup(dns.lookup, [resolveDirect, resolveOverHttps], Date.now, message => console.warn(message)) as unknown as typeof dns.lookup;
  console.info('[collect] DNS fallback installed');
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
