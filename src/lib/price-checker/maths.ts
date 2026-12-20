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
