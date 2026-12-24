// When the live shop opens to customers. Before then (live mode only) /collect lets in signed-in
// staff alone, so the owner can place one real order first, and the website shows no button.
// Pure, so the gate, the site header and the tests all agree on the same moment.
import { collectMode } from './mode.ts';
import { launchCalendar, pickup } from '../../data/collect/config.ts';

type Env = Record<string, string | undefined>;

/** The moment customers can order, or null when this deployment isn't the live shop. */
export function publicFrom(env: Env = process.env): Date | null {
  if (collectMode(env) !== 'live') return null;
  const raw = env.COLLECT_PUBLIC_FROM?.trim() ?? '';
  if (raw.toLowerCase() === 'now') return new Date(0);
  const at = raw && !Number.isNaN(Date.parse(raw)) ? Date.parse(raw) : Date.parse(launchCalendar.publicFrom);
  return new Date(at);
}

/** For the website's Click & collect buttons: null means no buttons on this deployment at all. */
export function collectButton(env: Env = process.env, now = new Date()): { opensAt: string; openNow: boolean } | null {
  const from = publicFrom(env);
  return from ? { opensAt: from.toISOString(), openNow: now.getTime() >= from.getTime() } : null;
}

/** The collection fee per order, in pence: COLLECT_FEE_PENCE when it's a sensible number, else the shop's setting. */
export function collectionFee(env: Env = process.env): number {
  const raw = env.COLLECT_FEE_PENCE?.trim();
  return raw && /^\d{1,3}$/.test(raw) ? Number(raw) : pickup.collectionFeePence;
}

/** "30p", or "£1.20" from a pound up. */
export const feeLabel = (pence: number) => (pence < 100 ? `${pence}p` : `£${(pence / 100).toFixed(2)}`);
