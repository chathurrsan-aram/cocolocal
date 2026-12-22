// Joins the pricing sheet rows with the price checker data sheet (photos, pack prices, the Deliveroo export,
// nearby shop prices) into the items the page shows. Pure, so it is tested in scripts/price-checker.test.mjs.
import { DEFAULT_FEE, feeFromFormula, recommendPrice } from './maths.ts';
import type { ApprovalState, Board, DataRecord, FinalSource, Item, ListResponse, NearbyPrice, RowUpdate, Shop } from './types.ts';

const YOURS = ['#fff3a3', '#ffff00', '#fff2cc', '#ffe599', '#ffd966', '#fff59d'];
const DRAFT = ['#fde2c4', '#fce5cd', '#f9cb9c', '#ffe0b2'];

export function finalSource(colour: string): FinalSource {
  const c = String(colour || '').toLowerCase();
  if (YOURS.includes(c)) return 'yours';
  if (DRAFT.includes(c)) return 'draft';
  return 'other';
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const nearly = (a: number | null, b: number | null) => a !== null && b !== null && Math.abs(a - b) < 0.005;

export function approvalState(final: number | null, approvedPrice: number | null): ApprovalState {
  if (approvedPrice === null) return 'none';
  return nearly(final, approvedPrice) ? 'approved' : 'changed';
}

export function isExactMatch(match: string) {
  return /^exact/i.test(match.trim());
}

export function isSimilarMatch(match: string) {
  return /^similar/i.test(match.trim());
}

function nearbyFrom(r: DataRecord): NearbyPrice | null {
  const price = num(r['Price']);
  if (price === null) return null;
  const match = text(r['Match']);
  const source = text(r['Source']);
  return {
    shop: text(r['Shop']), platform: text(r['Platform']) || 'Deliveroo', item: text(r['Their item']), size: text(r['Size']),
    price, offer: text(r['Offer']), match, exact: isExactMatch(match), similar: isSimilarMatch(match), url: safeUrl(text(r['Page'])), checked: text(r['Checked']),
    note: text(r['Note']), source, seen: isoOrEmpty(r['Seen at']), historical: /historical/i.test(source), latest: true,
  };
}

function isoOrEmpty(v: unknown) {
  const t = text(v);
  return t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : '';
}

/** Same-pack rows first, newest first, then cheapest; marks the newest row per shop (and per item for other packs). */
export function orderNearby(rows: NearbyPrice[]): NearbyPrice[] {
  const sorted = [...rows].sort((a, b) => Number(b.exact) - Number(a.exact) || b.seen.localeCompare(a.seen) || a.price - b.price);
  const seenKeys = new Set<string>();
  return sorted.map(n => {
    const key = n.exact ? `exact|${n.shop}` : `other|${n.shop}|${n.item.toLowerCase()}`;
    const latest = !seenKeys.has(key);
    seenKeys.add(key);
    return { ...n, latest };
  });
}

/** Only https links to the shops' public pages are passed to the page. */
export function safeUrl(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/** Shops Chat has said not to compare against. BP M&S Food Westwood (Hadleigh) is the wrong BP (Chat, 21 Dec):
 *  its prices are left out of the checker everywhere (nearby tables, cheapest, recommended price, shop list). */
export const EXCLUDED_SHOPS = [/westwood/i];
export const shopExcluded = (shop: string) => EXCLUDED_SHOPS.some(re => re.test(shop));

export function buildBoard(list: ListResponse, mode: Board['mode'] = 'live'): Board {
  const items = new Map<number, DataRecord>();
  for (const r of list.data?.items ?? []) {
    const n = num(r['#']);
    if (n !== null) items.set(n, r);
  }
  const nearby = new Map<number, NearbyPrice[]>();
  for (const r of list.data?.nearby ?? []) {
    const n = num(r['#']);
    const p = nearbyFrom(r);
    if (n === null || !p || shopExcluded(p.shop)) continue;
    if (!nearby.has(n)) nearby.set(n, []);
    nearby.get(n)!.push(p);
  }
  const shops: Shop[] = (list.data?.shops ?? []).map(r => ({
    shop: text(r['Shop']), platform: text(r['Platform']), url: safeUrl(text(r['Page'])), checked: text(r['Checked']), note: text(r['Note']),
    source: text(r['Source']), seen: isoOrEmpty(r['Seen at']),
  })).filter(s => s.shop && !shopExcluded(s.shop)).sort((a, b) => b.seen.localeCompare(a.seen));

  const fee = feeFromFormula(list.formulas?.finalMargin);
  const out: Item[] = [];
  for (const row of list.rows) {
    if (row.num === null) continue;
    const extra = items.get(row.num) ?? {};
    const deliverooPrice = num(extra['Deliveroo price in export']);
    out.push({
      key: `${row.tab}:${row.num}`,
      tab: row.tab,
      num: row.num,
      product: row.product,
      cost: row.cost,
      costFrom: row.costFrom,
      vat: row.vat ?? 0,
      shop: row.shop,
      shopMargin: row.shopMargin,
      keepPrice: row.keepPrice,
      final: row.final,
      finalSource: finalSource(row.finalColour),
      finalIsFormula: row.finalIsFormula,
      finalNote: row.finalNote,
      draft14: num(extra['Draft price (14 Dec)']),
      startDraft: num(extra['Starting draft price']),
      onNow14: row.onNow,
      deliveroo: deliverooPrice === null ? null : { price: deliverooPrice, name: text(extra['Name on Deliveroo']), label: text(extra['Export']) },
      approvedPrice: row.approvedPrice,
      approvedOn: row.approvedOn,
      approval: approvalState(row.final, row.approvedPrice),
      photoId: /^[A-Za-z0-9_-]{10,100}$/.test(text(extra['Photo file id'])) ? text(extra['Photo file id']) : '',
      photoNote: text(extra['Photo note']),
      barcodes: text(extra['Barcodes']).split('|').map(s => s.trim()).filter(Boolean),
      category: text(extra['Category']),
      packPrice: num(extra['Price printed on pack']),
      packNote: text(extra['Pack price note']),
      draftNote: row.draftNote,
      nearby: orderNearby(nearby.get(row.num) ?? []),
      offer: (row.offer ?? '').trim(),
      removed: row.removed === true,
    });
  }
  out.sort((a, b) => a.num - b.num);
  return {
    mode,
    sheet: { name: list.sheet.name, url: safeUrl(list.sheet.url), updated: list.sheet.updated },
    data: list.data ? { name: list.data.name, url: safeUrl(list.data.url), created: list.data.created } : null,
    fee: fee ?? DEFAULT_FEE,
    feeFromSheet: fee !== null,
    formulas: list.formulas,
    shops,
    items: out,
    servedAt: list.servedAt,
  };
}

/** Applies what the sheet says after an approve or undo to one item. */
export function applyUpdate(item: Item, u: RowUpdate): Item {
  return {
    ...item,
    final: u.final,
    finalSource: finalSource(u.finalColour),
    finalNote: u.finalNote,
    approvedPrice: u.approvedPrice,
    approvedOn: u.approvedOn,
    approval: approvalState(u.final, u.approvedPrice),
  };
}

/** Rows that count as a Deliveroo competitor's price: same pack, the shop's newest observation, on Deliveroo. */
export const comparable = (n: NearbyPrice) => n.exact && n.latest && /deliveroo/i.test(n.platform);

/** The cheapest same-pack price seen on Deliveroo nearby (each shop's newest observation). Null when there is none.
 *  Other platforms (Premier on Just Eat) are shown for reference but not matched against. */
export function cheapestExact(item: Pick<Item, 'nearby'>) {
  return item.nearby.filter(comparable).reduce<NearbyPrice | null>((best, n) => (!best || n.price < best.price ? n : best), null);
}

const shopName = (shop: string) => shop.split(/,| - /)[0].replace(/@.*$/, '').trim();

/** The recommended price for one item (see recommendPrice in maths.ts), from its sheet price and the same-pack
 *  Deliveroo rivals' newest prices. Used by the page and when writing the "Recommended price" column. */
export function recommendFor(item: Item, fee: number) {
  return recommendPrice({
    // New items: the 20% raise cap counts from the first draft, so a draft that already holds a raise isn't raised again.
    current: item.startDraft ?? item.final ?? item.deliveroo?.price ?? null, cost: item.cost, vat: item.vat, fee,
    category: item.category, product: item.product, topSeller: /top 200/i.test(item.tab), packPrice: item.packPrice,
    rivals: item.nearby.filter(comparable).map(n => ({ price: n.price, shop: shopName(n.shop) })),
  });
}
