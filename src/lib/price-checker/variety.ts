// Same product, different flavour (Chat, 23 Dec): price one, and the others in its group are pre-filled with that price.
// A pre-fill is only a suggestion in the price box. It is worked out from the approvals each time, never saved, and never
// counts as an approval: every item is still shown and approved on its own.
import { deliverooMargin, isVape, money } from './maths.ts';
import type { Item } from './types.ts';

export interface VarietyLine { key: string; label: string }
export interface Suggestion {
  /** fill: put this price in the box. check: same line, but something differs, so it is only offered. */
  kind: 'fill' | 'check';
  price: number;
  from: Item;
  why: string;
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`.]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
/** Some live items are listed twice; the second row carries a note in brackets. */
const withoutListingNote = (s: string) => s.replace(/\(second deliveroo listing[^)]*\)?/i, '').trim();

// ---------- vapes ----------
// Device line first, then kit or refill pods: they sell at different prices, so they never share a group.
const VAPES: Array<{ label: string; re: RegExp; one?: string }> = [
  { label: 'PIXL nic salts', re: /^pi?xe?l (nic ?salts?|ncsalts)\b/, one: 'liquid' },
  { label: 'PIXL Duo', re: /^pixl duo\b/ },
  { label: 'PIXL 8000', re: /^pixl\b.*\b(8000|8k|kit8000|kit|pods?|podxl)\b/ },
  { label: 'SKE Crystal nic salts', re: /^(ske|crystal) (nic salts?|liquid|10 mg)|^crystal liquid/, one: 'liquid' },
  { label: 'SKE Crystal 6000', re: /^(ske|crystal|ctal)\b.*(\b6000\b|cl6000)/ },
  { label: 'SKE Crystal Bar 600', re: /^ske (crystal )?(bar|600)\b/ },
  { label: 'Lost Mary BM6000', re: /^lost ?mary\b.*(bm6000|6k\b)/ },
  { label: 'Lost Mary BM600', re: /^(lost ?mary|l ?mary)\b.*\b(bm|mb)600(kit)?\b/ },
  { label: 'Elf Bar 600', re: /^elf ?bar 600\b/ },
  { label: 'Elfliq nic salts', re: /^(elfliq|elfiq|elflio)\b/, one: 'liquid' },
  { label: 'Elux nic salts', re: /^elux\b/, one: 'liquid' },
  { label: 'Hayati Pro Ultra+ 25000', re: /^(hayati|hyti)\b.*\b(25000|25k)\b/ },
  { label: 'Hayati Pro Max+ 6000', re: /^(hayati|hyti)\b/ },
  { label: 'Hyola Ultra 30K', re: /^(hyola|hycla)\b.*\b(30k|ultra)\b/ },
  { label: 'Hyola Pro Max 8000', re: /^hyola\b.*\b(8000|8k|promax)\b/ },
  { label: 'IVG 2400', re: /^ivg ?2400/ },
  { label: 'IVG Smart Max 12', re: /^ivg (smart|smt) max\b/ },
  { label: 'IVG Pro 12', re: /^ivg pro\b/ },
  { label: 'Dojo Blast 10K', re: /^dojo\b/ },
  { label: 'blu bar', re: /^blu bar\b/ },
];

function vapeLine(product: string): VarietyLine | null {
  // "2 ml + 10 ml refill" is what is in the box, not a refill pod.
  const n = plain(product.replace(/-?\s*\d+\s*mg\/ml.*$/i, '').replace(/\d+ ml \+ \d+ ml refill/i, ''));
  const line = VAPES.find(v => v.re.test(n));
  if (!line) return null;
  if (line.one) return { key: `vape|${line.label}`, label: line.label };
  const kit = /\bkt\b|kit(8000)?\b/.test(n);
  const pods = !kit && /\bpods?\b|podxl|reload|\brefill\b/.test(n);
  return { key: `vape|${line.label}|${pods ? 'pods' : 'kit'}`, label: `${line.label} ${pods ? 'refill pods' : 'kits'}` };
}

// ---------- everything else ----------
// A named list rather than guesswork: only ranges whose flavours sell at one price. The pack size is always part of the
// group, so a 330 ml can and a 500 ml bottle never share a price.
const LINES: Array<[label: string, re: RegExp, sizeIfMissing?: string]> = [
  ['Monster', /^monster (?!munch)/, '500ml'],
  ['Red Bull', /^red bull\b/], ['Lucozade Energy', /^lucozade energy\b/], ['Lucozade Sport', /^lucozade sport\b/],
  ['AU Vodka cans', /^au vodka\b/], ['BuzzBallz', /^buzzballz (?!biggies)/], ['Absolut & Sprite', /^absolut vodka and sprite\b/],
  ['Jack Daniel’s & Coca-Cola', /^jack daniels and coca cola\b/], ['Smirnoff cans', /^smirnoff (and|vodka and)\b/],
  ['Coca-Cola', /^(coca cola|diet coke)\b/], ['Pepsi', /^pepsi\b/], ['Fanta', /^fanta\b/], ['Dr Pepper', /^dr pepper\b/],
  ['Tango', /^tango\b/], ['Oasis', /^oasis\b/], ['Ribena', /^ribena\b/], ['Levi Roots', /^levi roots\b/], ['Mo Ja', /^mo ja\b/],
  ['Juice Tree', /^juice tree\b/], ['Volvic Touch of Fruit', /^volvic touch of fruit\b/], ['Fruit Shoot', /^robinsons fruit shoot\b/],
  ['Starbucks Frappuccino', /^starbucks frappuccino\b/], ['Huel', /^huel\b/], ['Yazoo', /^yazoo\b/],
  ['Walkers', /^walkers (?!monster|quavers|wotsits|sensations|squares)/], ['McCoy’s', /^mccoys\b/], ['Hula Hoops Big Hoops', /^hula hoops big hoops\b/],
  ['Doritos', /^doritos\b/], ['Pringles', /^pringles\b/], ['Nik Naks', /^nik naks\b/], ['Squashies', /^swizzels squashies\b/],
  ['Nerds Gummy Clusters', /^nerds gummy clusters\b/], ['Millions tube', /^millions .*tube\b/], ['Haribo', /^haribo\b/],
  ['Cadbury Dairy Milk', /^cadbury dairy milk (?!duo|daim|giant)/], ['Twix Xtra', /^twix (hazelnut xtra|xtra)\b/], ['Twister', /^walls twister\b/],
  ['Jack Link’s', /^jack links\b/], ['7 Days', /^7 ?days\b/], ['Wrigley’s Extra', /^wrigleys extra\b/], ['Fairy washing up liquid', /^fairy\b.*washing up/],
  ['Hardys VR', /^hardys vr\b/], ['i heart wine', /^i heart (?!prosecco)/], ['Casillero del Diablo', /^casillero del diablo\b/],
  ['La Vieille Ferme', /^la vieille ferme\b/], ['Yellow Tail', /^yellow tail\b/],
  ['Freshways milk', /^freshways\b.*\bmilk\b/], ['Müller milk', /^muller\b.*\bmilk\b/], ['Kingsmill', /^kingsmill\b/],
];

/** "4x440ml", "500ml", "1.5l", "70g", "46pcs"; empty when the name has no size. */
export function packSize(product: string): string {
  const s = product.toLowerCase();
  const m = s.match(/(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(ml|kg|cl|g|l|litres?)\b/);
  const count = m?.[1] ?? (m ? s.match(/\b[a-z]?\s*(\d+)\s*pack\b/)?.[1] : undefined);
  if (m) {
    const n = Number(m[2]);
    const [v, u] = m[3] === 'kg' ? [n * 1000, 'g'] : m[3] === 'cl' ? [n * 10, 'ml'] : m[3] === 'ml' || m[3] === 'g' ? [n, m[3]] : [n * 1000, 'ml'];
    return `${count ? `${count}x` : ''}${Number(v.toFixed(1))}${u}`;
  }
  const pieces = s.match(/(\d+)\s*(pieces|rolls|pack|batteries|bags|sacks)\b/);
  return pieces ? `${pieces[1]}${pieces[2]}` : '';
}

const showSize = (size: string) => size.replace(/^(\d+)x/, '$1 x ').replace(/(\d)([a-z]+)$/, '$1 $2').replace(/([\d.]+) ml$/, (all, n) => (Number(n) >= 1000 ? `${Number(n) / 1000} L` : all));

/** The group an item belongs to, or null when it isn't in a known range or its size isn't in the name. */
export function varietyLine(item: Pick<Item, 'product' | 'category'>): VarietyLine | null {
  const product = withoutListingNote(item.product);
  if (isVape(item.category, product)) return vapeLine(product);
  const n = plain(product);
  const line = LINES.find(([, re]) => re.test(n));
  const size = packSize(product) || line?.[2] || '';
  if (!size) return null;
  if (line) return { key: `${line[0]}|${size}`, label: `${line[0]} ${showSize(size)}` };
  // Otherwise only the very same product listed twice.
  return { key: `same|${n}`, label: product };
}

/** The part of the name that tells flavours apart, for the group list. */
export function varietyName(product: string): string {
  const parts = withoutListingNote(product).split(' - ');
  return parts.length >= 3 || (parts.length === 2 && /\b(kit|pods?|e-liquid|vape)\b/i.test(parts[0])) ? parts[1].trim() : withoutListingNote(product);
}

export interface VarietyGroup extends VarietyLine { items: Item[] }

/** Groups of two or more items on the checker, looked up by item key. */
export function varietyGroups(items: Item[]): Map<string, VarietyGroup> {
  const groups = new Map<string, VarietyGroup>();
  for (const i of items) {
    if (i.removed) continue;
    const line = varietyLine(i);
    if (!line) continue;
    const g = groups.get(line.key);
    if (g) g.items.push(i); else groups.set(line.key, { ...line, items: [i] });
  }
  const byItem = new Map<string, VarietyGroup>();
  for (const g of groups.values()) if (g.items.length > 1) for (const i of g.items) byItem.set(i.key, g);
  return byItem;
}

/** Till prices further apart than this suggest a different product, or a till mistake. */
const SHOP_GAP = 0.15;

/** Why this item shouldn't simply take the other one's price. Empty when nothing stands out. */
function difference(item: Item, from: Item, price: number, fee: number): string {
  if (item.shop !== null && from.shop !== null && Math.abs(item.shop - from.shop) > SHOP_GAP * Math.max(item.shop, from.shop))
    return `its shop price is ${money(item.shop)}, but #${from.num} is ${money(from.shop)}`;
  if ((item.packPrice ?? 0) !== (from.packPrice ?? 0))
    return item.packPrice === null ? `#${from.num} is a ${money(from.packPrice)} price-marked pack and this isn’t` : `this pack has ${money(item.packPrice)} printed on it${from.packPrice === null ? ` and #${from.num} doesn’t` : `, #${from.num} has ${money(from.packPrice)}`}`;
  const margin = deliverooMargin(price, item.cost, item.vat, fee);
  if (margin !== null && margin < 0) return `it costs more, so ${money(price)} would lose money`;
  return '';
}

/** The price to suggest for an item, from the newest approval in its group. Null when there is nothing to suggest:
 *  no approval yet, or this item already has Chat's own price (approved, or yellow in the sheet). */
export function suggestFor(item: Item, group: VarietyGroup | undefined, fee: number): Suggestion | null {
  if (!group || item.removed || item.approval !== 'none' || item.finalSource === 'yours' || item.finalIsFormula) return null;
  const approved = group.items.filter(i => i.key !== item.key && i.approval === 'approved' && i.approvedPrice !== null)
    .sort((a, b) => String(b.approvedOn ?? '').localeCompare(String(a.approvedOn ?? '')) || a.num - b.num);
  let check: Suggestion | null = null;
  for (const from of approved) {
    const price = from.approvedPrice!;
    const why = difference(item, from, price, fee);
    if (!why) return { kind: 'fill', price, from, why };
    check ??= { kind: 'check', price, from, why };
  }
  return check;
}
