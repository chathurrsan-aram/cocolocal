// Talks to the Apps Script link inside the pricing sheet (docs/price-checker/bridge.gs).
// PRICE_SHEET_URL is the web app's /exec address, PRICE_SHEET_TOKEN the secret setup() printed
// (optional: with openWithoutKey() run in the script, the /exec address alone is the lock).
// Without them the live site says "not set up"; preview links and local runs show sample data instead.
import { isProduction } from './auth.ts';
import { buildBoard } from './model.ts';
import { sampleList } from './sample.ts';
import type { Board, ListResponse, RowUpdate } from './types.ts';

export class BridgeError extends Error {
  constructor(public code: string, message?: string, public current?: number | null) { super(message ?? code); }
}

export function bridgeConfig(env: Record<string, string | undefined> = process.env) {
  const url = (env.PRICE_SHEET_URL ?? '').trim();
  const token = (env.PRICE_SHEET_TOKEN ?? '').trim();
  if (!url) return null;
  try {
    const u = new URL(url);
    const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    if (!(u.protocol === 'https:' && u.hostname === 'script.google.com') && !(local && !isProduction(env))) return null;
  } catch { return null; }
  return { url, token };
}

export const sampleMode = () => !bridgeConfig() && !isProduction();

async function call<T>(action: string, payload: Record<string, unknown> = {}, timeoutMs = 30000): Promise<T> {
  const cfg = bridgeConfig();
  if (!cfg) throw new BridgeError('not_set_up', 'The price checker is not linked to the sheet yet.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(cfg.token ? { ...payload, action, token: cfg.token } : { ...payload, action }),
      redirect: 'follow',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    const body = await res.text();
    let json: { ok?: boolean; error?: string; message?: string; current?: number | null } & Record<string, unknown>;
    try { json = JSON.parse(body); } catch { throw new BridgeError('bad_reply', `The sheet link replied with something unexpected (HTTP ${res.status}).`); }
    if (!json.ok) throw new BridgeError(String(json.error ?? 'failed'), json.message ? String(json.message) : undefined, json.current ?? null);
    return json as T;
  } catch (err) {
    if (err instanceof BridgeError) throw err;
    if ((err as Error)?.name === 'AbortError') throw new BridgeError('timeout', 'The sheet took too long to answer.');
    throw new BridgeError('unreachable', 'Could not reach the sheet.');
  } finally {
    clearTimeout(timer);
  }
}

// Sample mode keeps approvals in memory so the preview behaves like the real thing.
const sampleOffers = new Map<string, string>();
const sampleRemoved = new Set<string>();
const sampleApprovals = new Map<string, { price: number; on: string; before: number | null; colour: string }>();

export async function loadBoard(): Promise<Board> {
  if (sampleMode()) {
    const list = sampleList();
    for (const row of list.rows) {
      const a = sampleApprovals.get(`${row.tab}:${row.num}`);
      if (a) Object.assign(row, { final: a.price, finalColour: '#fff3a3', approvedPrice: a.price, approvedOn: a.on });
      const o = sampleOffers.get(`${row.tab}:${row.num}`);
      if (o !== undefined) row.offer = o;
      if (sampleRemoved.has(`${row.tab}:${row.num}`)) row.removed = true;
    }
    return buildBoard(list, 'demo');
  }
  return buildBoard(await call<ListResponse>('list'), 'live');
}

export interface ApproveInput { tab: string; num: number; product: string; price: number; expected: number | null; note?: string }

export async function approve(input: ApproveInput): Promise<RowUpdate> {
  if (sampleMode()) {
    const row = sampleList().rows.find(r => r.tab === input.tab && r.num === input.num);
    if (!row) throw new BridgeError('row_missing');
    const key = `${input.tab}:${input.num}`;
    const current = sampleApprovals.get(key)?.price ?? row.final;
    if (input.expected !== null && current !== null && Math.abs(current - input.expected) > 0.004) throw new BridgeError('changed', undefined, current);
    sampleApprovals.set(key, { price: input.price, on: new Date().toISOString(), before: row.final, colour: row.finalColour });
    return { tab: row.tab, row: row.row, num: row.num, final: input.price, finalColour: '#fff3a3', finalNote: '', finalMargin: null, approvedPrice: input.price, approvedOn: sampleApprovals.get(key)!.on };
  }
  const res = await call<{ row: RowUpdate }>('approve', { ...input });
  return res.row;
}

export async function undo(input: { tab: string; num: number; product: string }): Promise<RowUpdate> {
  if (sampleMode()) {
    const row = sampleList().rows.find(r => r.tab === input.tab && r.num === input.num);
    const key = `${input.tab}:${input.num}`;
    if (!row || !sampleApprovals.has(key)) throw new BridgeError('nothing_to_undo');
    sampleApprovals.delete(key);
    return { tab: row.tab, row: row.row, num: row.num, final: row.final, finalColour: row.finalColour, finalNote: '', finalMargin: null, approvedPrice: null, approvedOn: null };
  }
  const res = await call<{ row: RowUpdate }>('undo', { ...input });
  return res.row;
}

export async function photo(id: string): Promise<{ type: string; bytes: Buffer }> {
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) throw new BridgeError('bad_id');
  if (sampleMode()) throw new BridgeError('no_photo');
  const res = await call<{ type: string; data: string }>('photo', { id }, 20000);
  return { type: res.type, bytes: Buffer.from(res.data, 'base64') };
}

export interface RecommendRow { tab: string; num: number; product: string; price: number; why: string }

/** Writes the "Recommended price" / "Why recommended" columns. Never touches the final price column or Deliveroo. */
export async function writeRecommendations(rows: RecommendRow[]): Promise<number> {
  if (sampleMode()) return rows.length;
  const r = await call<{ ok: true; written: number }>('recommend', { rows }, 55000);
  return r.written;
}

/** Sets (or clears, with '') the Offer cell for one row. Returns the offer as saved. */
export async function setOffer(input: { tab: string; num: number; product: string; offer: string }): Promise<string> {
  const offer = input.offer.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (sampleMode()) { sampleOffers.set(`${input.tab}:${input.num}`, offer); return offer; }
  const r = await call<{ ok: true; offer: string }>('offer', { ...input, offer });
  return r.offer;
}

/** Takes an item off the price checker (or puts it back). In the sheet: unticks "On price checker" where the tab has
 *  that column, otherwise ticks a "Removed from checker" column. Nothing else changes, and Deliveroo is never touched. */
export async function setRemoved(input: { tab: string; num: number; product: string; removed: boolean }): Promise<boolean> {
  if (sampleMode()) {
    const key = `${input.tab}:${input.num}`;
    if (input.removed) sampleRemoved.add(key); else sampleRemoved.delete(key);
    return input.removed;
  }
  const r = await call<{ ok: true; removed: boolean }>('remove', { ...input });
  return r.removed;
}
