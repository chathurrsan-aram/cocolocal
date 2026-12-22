// Margin maths for Chat's price checker (/chats-price-checker).
// It copies the formulas in the pricing sheet "Coco Local - Deliveroo prices, first draft (14 Dec 2026) + competitors 18 Dec":
//   Shop margin (column G)                  (F / (1 + E) - C) / C
//   Margin at a Deliveroo price P (H, P)    (P * (1 / (1 + E) - fee) - C) / C
//   Price that keeps the shop margin (I)    CEILING(F / (1 + E) / (1 / (1 + E) - fee) + 0.01, 0.1) - 0.01
// where C = cost ex VAT, E = VAT rate, F = shop (till) price, fee = Deliveroo's commission on the VAT-inclusive
// price (35% on delivery orders in the signed contract). "Margin" is profit divided by cost, as in the sheet.
// Thanes Ltd is VAT registered, so the VAT Deliveroo adds to its fee is claimed back and the fee costs 35%.

export const DEFAULT_FEE = 0.35;
/** Deliveroo's commission when the customer collects (Pickup), from the same contract. */
export const PICKUP_FEE = 0.12;

const cents = (n: number) => Math.round(n * 100) / 100;

/** What is left from each £1 of Deliveroo price after VAT and the fee. */
export function keptPerPound(vat: number, fee = DEFAULT_FEE) {
  return 1 / (1 + vat) - fee;
}

const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Profit ÷ cost when selling at `price` on Deliveroo. null when the cost is unknown. */
export function deliverooMargin(price: number, cost: number | null, vat: number | null, fee = DEFAULT_FEE) {
  if (!ok(price) || !ok(cost) || !(cost > 0)) return null;
  return (price * keptPerPound(vat ?? 0, fee) - cost) / cost;
}

/** Profit ÷ cost in the shop at the till price (sheet column G). */
export function shopMargin(shopPrice: number | null, cost: number | null, vat: number | null) {
  if (!ok(shopPrice) || !ok(cost) || !(cost > 0)) return null;
  return (shopPrice / (1 + (vat ?? 0)) - cost) / cost;
}

export interface Breakdown { price: number; vat: number; fee: number; cost: number; profit: number; margin: number }

/** Where each pound of a Deliveroo price goes. */
export function breakdown(price: number, cost: number, vat: number, fee = DEFAULT_FEE): Breakdown {
  const exVat = price / (1 + vat);
  const feeAmount = price * fee;
  const profit = exVat - feeAmount - cost;
  return { price, vat: price - exVat, fee: feeAmount, cost, profit, margin: profit / cost };
}

/** The lowest price, to the penny, that reaches `margin`. null when no price can (fee and VAT take everything). */
export function exactPriceForMargin(margin: number, cost: number | null, vat: number | null, fee = DEFAULT_FEE) {
  if (!ok(cost) || !(cost > 0)) return null;
  const kept = keptPerPound(vat ?? 0, fee);
  if (!(kept > 0)) return null;
  return Math.ceil(((cost * (1 + margin)) / kept) * 100 - 1e-6) / 100;
}

/** Rounds up to a price ending in 9 the way the sheet does: CEILING(p + 0.01, 0.1) - 0.01. */
export function endIn9(price: number) {
  return cents(Math.ceil((price + 0.01) * 10 - 1e-9) / 10 - 0.01);
}

/** The draft's price endings: x.x9 under £10, then .49 or .99. Never below `price`. */
export function niceUp(price: number) {
  if (price < 10) return endIn9(price);
  const pounds = Math.floor(price);
  for (const end of [pounds + 0.49, pounds + 0.99, pounds + 1.49]) if (end + 1e-9 >= price) return cents(end);
  return cents(pounds + 1.49);
}

/** Sheet column I: the price that leaves the same profit per item as selling in the shop, ending in 9. */
export function keepShopMarginPrice(shopPrice: number | null, vat: number | null, fee = DEFAULT_FEE) {
  if (!ok(shopPrice)) return null;
  const v = vat ?? 0;
  const kept = keptPerPound(v, fee);
  if (!(kept > 0)) return null;
  return endIn9(shopPrice / (1 + v) / kept);
}

/** Example prices for a target margin: the exact minimum and the same rounded up to a price ending. */
export function marginExample(margin: number, cost: number | null, vat: number | null, fee = DEFAULT_FEE) {
  const exact = exactPriceForMargin(margin, cost, vat, fee);
  if (exact === null) return null;
  const nice = niceUp(exact);
  return { margin, exact, nice, niceMargin: deliverooMargin(nice, cost, vat, fee) };
}

/** Reads the fee out of the sheet's own margin formula, e.g. "(O5*(1/(1+E5)-0.35)-C5)/C5" gives 0.35. */
export function feeFromFormula(formula: string | null | undefined) {
  const m = String(formula ?? '').match(/1\s*\+\s*\$?E\$?\d+\s*\)\s*-\s*(0?\.\d+)/i);
  const fee = m ? Number(m[1]) : NaN;
  return fee > 0 && fee < 0.9 ? fee : null;
}

/** "2.59", "£2.59", " 2.5 " → 2.59 / 2.5. Anything else → null. */
export function parsePrice(text: string) {
  const t = String(text ?? '').replace(/[£\s,]/g, '');
  if (!/^\d{0,4}(\.\d{0,2})?$/.test(t) || t === '' || t === '.') return null;
  const n = Number(t);
  return n > 0 ? cents(n) : null;
}

export const money = (n: number | null | undefined) => (ok(n) ? `£${n.toFixed(2)}` : '–');
export const percent = (n: number | null | undefined, digits = 0) => (ok(n) ? `${(n * 100).toFixed(digits)}%` : '–');

// ---------- recommended price ----------
// One rule per kind of product (20 Dec), using every same-pack Deliveroo rival price seen, not just the cheapest:
//   Everyday basics (milk, bread, groceries, chilled, frozen, household, health, pets): people compare these, so
//     match the cheapest rival; may go down to 10% over cost because they bring the order in.
//   Drinks and snacks (soft drinks, energy, confectionery, crisps, ice cream): bought on impulse; sit 5% under the
//     typical (median) rival and no more than 5% above the cheapest. Most are well under rivals, so the raises are here.
//   Alcohol: supermarket rivals run member and multibuy prices, often below our break-even, so stay within 5% of the
//     cheapest and never above the typical rival rather than chasing promos.
// Always: at least 15% over cost and 10p profit (10% for basics), raises capped at 20% a step (10% for Top 200
// sellers), never raise a price-marked pack, and changes under 10p are left alone.
// No rival seen: aim for a typical margin for the kind of product (basics 20%, drinks/snacks 35%, alcohol 25%) and
// only move when the price is well off it.

/** Rounds down to the draft's price endings: x.x9 under £10, then .49 or .99. */
export function niceDown(price: number) {
  if (price >= 10) return cents(Math.floor((price + 0.01) * 2 + 1e-9) / 2 - 0.01);
  return cents(Math.floor((price - 0.09) * 10 + 1e-9) / 10 + 0.09);
}

export type ProductRole = 'basics' | 'impulse' | 'alcohol';
/** Vapes, pods and nic salts (by the shop's category or the product name). */
export function isVape(category: string, product = ''): boolean {
  return /vap/i.test(category) || /\b(vapes?|prefilled pods?|pod kit|replacement pods?|refill pods?|nic ?salts?|nicsalts?|e-liquid|elf ?bar|elfliq|lost ?mary|ske (crystal )?bar|hayati|pixl|hyola|ivg ?2400|elux)\b/i.test(product);
}

export function productRole(category: string, product = ''): ProductRole {
  if (/alcohol|beer|wine|spirit|cider/i.test(category)) return 'alcohol';
  if (/\b(wine|vodka|gin|rum|whisky|whiskey|brandy|lager|beer|cider|ale|stout|prosecco)\b/i.test(product) && !/ginger (ale|beer)|root beer/i.test(product)) return 'alcohol';
  // Vapes use the everyday-basics setting (match the cheapest same-pack rival), whatever the flavour name says ("Cola Ice").
  if (isVape(category, product)) return 'basics';
  if (/soft drink|energy|confection|snack|crisp|sweet|chocolate/i.test(category)) return 'impulse';
  // Treats filed under groceries or frozen on Deliveroo (Pringles, ice cream) behave like snacks.
  if (/crisps?\b|pringles|chocolate|ice cream|cornetto|magnum|\bsweets?\b|biscuits?\b|cookies?\b|frappuccino|\bdrinks?\b|juice|\bwater\b|cola\b/i.test(product)) return 'impulse';
  return 'basics';
}
export const ROLE_LABEL: Record<ProductRole, string> = { basics: 'Everyday basics', impulse: 'Drinks & snacks', alcohol: 'Alcohol' };
const ROLE = {
  basics: { minMargin: 0.1, noRivalMargin: 0.2 },
  impulse: { minMargin: 0.15, noRivalMargin: 0.35 },
  alcohol: { minMargin: 0.15, noRivalMargin: 0.25 },
} as const;

export type RecommendAction = 'Lower' | 'Raise' | 'Keep' | 'Hold' | 'Check cost';
export interface Recommendation { price: number; action: RecommendAction; why: string; floor: number; role: ProductRole }

const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); const h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };

export function recommendPrice(input: {
  current: number | null; cost: number | null; vat: number | null; fee?: number; category?: string; product?: string; topSeller?: boolean;
  rivals: Array<{ price: number; shop: string }>; packPrice?: number | null;
}): Recommendation | null {
  const { current: L, cost: c } = input;
  const fee = input.fee ?? DEFAULT_FEE;
  if (!ok(L) || !ok(c) || !(c > 0)) return null;
  const k = keptPerPound(input.vat ?? 0, fee);
  if (!(k > 0)) return null;
  const role = productRole(input.category ?? '', input.product ?? '');
  const cfg = ROLE[role];
  const floor = niceUp(Math.max(c * (1 + cfg.minMargin), c + 0.1) / k);
  const breakEven = c / k;
  const m = (L * k - c) / c;
  const pm = ok(input.packPrice ?? null);
  const maxRaise = input.topSeller ? 0.1 : 0.2;
  const done = (price: number, why: string): Recommendation => {
    const p = cents(price);
    const action: RecommendAction = p < L - 0.004 ? 'Lower' : p > L + 0.004 ? 'Raise' : 'Keep';
    return { price: p, action, why, floor, role };
  };
  const rivals = input.rivals.filter(r => ok(r.price) && r.price > 0);

  if (!rivals.length) {
    // Vapes: with no same-pack rival the draft price stays (as in the 21 Dec list). Cutting on margin alone could take
    // a vape under the shop's own price, and other flavours of the same vape are shown for reference instead.
    if (isVape(input.category ?? '', input.product ?? '')) {
      if (m < cfg.minMargin) return { ...done(L, `Only ${Math.round(m * 100)}% over cost and no rival price seen: check the cost before anything else.`), action: 'Check cost' };
      return done(L, 'No same-pack rival price seen, so the price stays. Vapes aren’t cut on margin alone; check “other flavour” prices nearby if there are any.');
    }
    const target = niceUp((c * (1 + cfg.noRivalMargin)) / k);
    if (m < cfg.minMargin) return { ...done(L, `Only ${Math.round(m * 100)}% over cost and no rival price seen: check the cost before anything else.`), action: 'Check cost' };
    if (target <= L - 0.15) return done(target, `No same-pack rival price seen. ${Math.round(m * 100)}% over cost is high for ${ROLE_LABEL[role].toLowerCase()}; about ${Math.round(cfg.noRivalMargin * 100)}% is typical.`);
    return done(L, `No same-pack rival price seen, and the margin (${Math.round(m * 100)}%) is reasonable for ${ROLE_LABEL[role].toLowerCase()}.`);
  }

  const cheapest = rivals.reduce((a, b) => (b.price < a.price ? b : a));
  const mid = median(rivals.map(r => r.price));
  const ch = cheapest.price, who = cheapest.shop;
  const seen = rivals.length > 1 ? `cheapest ${who} ${money(ch)}, typical ${money(mid)} across ${rivals.length} shops` : `${who} ${money(ch)}`;

  let target: number, aim: string;
  if (role === 'basics') { target = niceDown(ch); aim = 'match the cheapest rival'; }
  else if (role === 'impulse') { target = niceDown(Math.min(ch * 1.05, mid * 0.95)); aim = 'sit 5% under the typical rival, at most 5% above the cheapest'; }
  else { target = niceDown(Math.min(ch * 1.05, mid)); aim = 'stay within 5% of the cheapest, never above the typical rival'; }

  if (target < floor) {
    if (ch < breakEven * 1.02) {
      const p = L > mid && mid >= floor ? niceDown(mid) : L;
      return { ...done(p, `${who} at ${money(ch)} is below what it costs us to sell it (${money(breakEven)}): likely a promo or member price, don't chase it.${p < L ? ' Come down to the typical rival price instead.' : ''} (${seen})`), action: p < L ? 'Lower' : 'Hold' };
    }
    target = floor;
    aim += `, but no lower than ${Math.round(cfg.minMargin * 100)}% over cost`;
  }
  if (target > L) {
    if (pm) return done(L, `Rivals are dearer (${seen}), but it's a price-marked pack, so no raise.`);
    target = Math.min(target, niceDown(L * (1 + maxRaise) + 0.005));
    if (target < L) target = L;
  }
  if (Math.abs(target - L) < 0.1) return done(L, `Already about right. ${ROLE_LABEL[role]}: ${aim} (${seen}).`);
  const capped = target > L && target >= niceDown(L * (1 + maxRaise) + 0.005) - 0.004;
  return done(target, `${ROLE_LABEL[role]}: ${aim} (${seen}).${capped ? ` Raise held to ${Math.round(maxRaise * 100)}% in one go${input.topSeller ? ' for a Top 200 seller' : ''}.` : ''}`);
}

// ---------- offers ----------
export interface Offer { qty: number; total: number; each: number; label: string }

/** Reads an offer typed in the sheet's Offer column against the item's price:
 *  "2 for £3" / "2 for 3.00" (money), "3 for 2" (pay for 2 of 3), "BOGOF" / "buy one get one free",
 *  "buy 2 get 1 free", "half price". null when it can't be read (it's still saved as typed). */
export function parseOffer(textIn: string, price: number | null): Offer | null {
  const t = String(textIn ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  const n = (x: string) => (x in words ? words[x] : Number(x));
  const make = (qty: number, total: number, label: string): Offer | null =>
    qty >= 1 && total > 0 && Number.isFinite(total) ? { qty, total: cents(total), each: cents(total / qty), label } : null;
  let m = t.match(/^(\d+) ?(?:for|x) ?£ ?(\d+(?:\.\d{1,2})?)p?$/) || t.match(/^(\d+) ?for ?(\d+\.\d{1,2})$/);
  if (m) return make(Number(m[1]), Number(m[2]), `${m[1]} for £${Number(m[2]).toFixed(2)}`);
  m = t.match(/^(\d+) ?for ?(\d+)p$/);
  if (m) return make(Number(m[1]), Number(m[2]) / 100, `${m[1]} for ${m[2]}p`);
  if (!ok(price) || !(price > 0)) return null;
  if (/^(bogof|bogo|buy (one|1) get (one|1) free|2 for 1|two for one)$/.test(t)) return make(2, price, 'Buy one get one free');
  m = t.match(/^buy (\d+|one|two|three|four|five) get (\d+|one|two|three) free$/);
  if (m) return make(n(m[1]) + n(m[2]), n(m[1]) * price, `Buy ${n(m[1])} get ${n(m[2])} free`);
  m = t.match(/^(\d+) ?for ?(\d+)$/);
  if (m && Number(m[2]) < Number(m[1])) return make(Number(m[1]), Number(m[2]) * price, `${m[1]} for the price of ${m[2]}`);
  if (m) return make(Number(m[1]), Number(m[2]), `${m[1]} for £${Number(m[2]).toFixed(2)}`);
  if (/^half price$/.test(t)) return make(1, price / 2, 'Half price');
  return null;
}
