// Basket pricing. The browser keeps the basket, but the server always re-prices it from the
// catalogue at submit, so a customer can never set their own price or quantity limit.
import type { PublicItem } from './catalogue.ts';

export type Substitute = 'none' | 'similar';
export type BasketLineInput = { sku: string; qty: number; substitute?: Substitute };

export type PricedLine = {
  sku: string;
  name: string;
  packSize: string;
  category: PublicItem['category'];
  pricePence: number;
  qty: number;
  linePence: number;
  ageRestriction: null | 16 | 18;
  substitute: Substitute;
  /** Icon name copied from the catalogue, so staff screens show the same picture. */
  icon?: string;
};

export type BasketError = 'empty' | 'too-many-lines' | 'unknown-item' | 'bad-quantity' | 'over-limit';
export type PricedBasket =
  | { ok: true; lines: PricedLine[]; totalPence: number; itemCount: number; maxAge: null | 16 | 18 }
  | { ok: false; error: BasketError; sku?: string };

export function priceBasket(items: PublicItem[], input: unknown, { maxLines = 30 } = {}): PricedBasket {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: 'empty' };
  // Merge repeated SKUs so "2 + 3" can't dodge the per-item limit.
  const merged = new Map<string, { qty: number; substitute: Substitute }>();
  for (const raw of input) {
    const sku = String((raw as BasketLineInput)?.sku ?? '');
    const qty = Number((raw as BasketLineInput)?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { ok: false, error: 'bad-quantity', sku };
    const prev = merged.get(sku);
    const substitute: Substitute = (raw as BasketLineInput)?.substitute === 'similar' ? 'similar' : 'none';
    merged.set(sku, { qty: (prev?.qty ?? 0) + qty, substitute: prev?.substitute === 'similar' ? 'similar' : substitute });
  }
  if (merged.size > maxLines) return { ok: false, error: 'too-many-lines' };
  const bySku = new Map(items.map(i => [i.sku, i]));
  const lines: PricedLine[] = [];
  for (const [sku, { qty, substitute }] of merged) {
    const item = bySku.get(sku);
    if (!item) return { ok: false, error: 'unknown-item', sku };
    if (qty > item.maxPerOrder) return { ok: false, error: 'over-limit', sku };
    lines.push({
      sku, name: item.name, packSize: item.packSize, category: item.category, pricePence: item.pricePence,
      qty, linePence: item.pricePence * qty, ageRestriction: item.ageRestriction, substitute,
      ...(item.icon ? { icon: item.icon } : {}),
    });
  }
  const maxAge = lines.reduce<null | 16 | 18>((m, l) => (l.ageRestriction && (!m || l.ageRestriction > m) ? l.ageRestriction : m), null);
  return {
    ok: true, lines, maxAge,
    totalPence: lines.reduce((sum, l) => sum + l.linePence, 0),
    itemCount: lines.reduce((sum, l) => sum + l.qty, 0),
  };
}

/** "£1.65" */
export function formatPence(pence: number) {
  const sign = pence < 0 ? '-' : '';
  return `${sign}£${(Math.abs(pence) / 100).toFixed(2)}`;
}
