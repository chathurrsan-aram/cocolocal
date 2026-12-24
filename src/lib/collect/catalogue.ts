// The click & collect catalogue contract, its validator and the live gate.
//
// Owner's rule (5 Dec 2026): no live ordering and no placeholder prices until a dated,
// shop-approved collection price list exists for every listed SKU, barcode and pack.
// Collection prices never come from the Deliveroo draft, its uplift or its fee terms.
// Pure functions only, so `node --test` covers every rule.

export const CATEGORY_IDS = [
  'soft-drinks', 'energy', 'chocolate', 'sweets', 'crisps', 'biscuits',
  'beer-cider', 'wine', 'spirits', 'cans-cocktails',
  'chilled', 'frozen', 'groceries', 'household', 'health', 'pets', 'vapes',
  // The sample catalogue's older, broader groups.
  'snacks', 'slushies', 'world-foods', 'everyday-extras', 'off-licence',
] as const;
export type CategoryId = (typeof CATEGORY_IDS)[number];
/** Categories where every item is 18+ (Challenge 25 at collection). */
export const ADULT_CATEGORIES: readonly CategoryId[] = ['beer-cider', 'wine', 'spirits', 'cans-cocktails', 'vapes', 'off-licence'];
export const SHOP_AREAS = ['front', 'middle', 'household', 'chilled', 'entrance'] as const;
export type ShopArea = (typeof SHOP_AREAS)[number];

export type Allergens = {
  /**
   * captured: allergens listed (from the pack or a barcode database, `source` says which).
   * none-declared: checked on the pack and none declared.
   * ask: not captured yet, so the page tells customers to ask the shop before ordering.
   */
  status: 'captured' | 'none-declared' | 'ask';
  contains: string[];
  mayContain: string[];
  source: string;
  capturedAt: string;
};

export type CollectItem = {
  sku: string;
  /** Exactly one GTIN-8/12/13/14 with a valid check digit. */
  barcode: string;
  /** Product Master naming standard: brand, product, variant, pack. */
  name: string;
  brand: string;
  packSize: string;
  category: CategoryId;
  /** Integer pence > 0: the approved collection price. */
  pricePence: number;
  priceBasis: 'shelf' | 'price-marked' | 'promotion';
  promotionEnds?: string;
  priceVerifiedAt: string;
  available: boolean;
  availabilityCheckedAt: string;
  ageRestriction: null | 16 | 18;
  food: boolean;
  allergens?: Allergens;
  storage: 'ambient' | 'chilled' | 'frozen';
  shopArea: ShopArea;
  maxPerOrder: number;
  substituteGroup?: string;
  /** Picture for the item, a path under /public. Optional. */
  image?: string;
  /** Icon name for the item tile when there is no pack photo (see the collect UI). */
  icon?: string;
};

export type CollectCatalogue = {
  version: string;
  /** true for sample data; live mode refuses it. */
  fixture: boolean;
  priceListId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  maxPriceAgeDays: number;
  items: CollectItem[];
};

export type CatalogueIssue = { sku: string; field: string; message: string };

const DAY_MS = 864e5;

/** GS1 check digit for GTIN-8, -12, -13 and -14. */
export function validGtin(code: string) {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/**
 * Things the shop has decided never to sell for collection (D5). Vapes were on this list until
 * the owner added them on 24 Dec 2026: they now sit in their own 18+ category instead.
 */
export const EXCLUDED_NAME = /\b(tobacco|cigarettes?|cigars?|rolling papers?|lottery|scratch ?cards?|knife|knives|blades?|razor blades?|lighter (?:gas|refills?)|butane|solvents?|paracetamol|ibuprofen|aspirin|medicines?)\b/i;
const FORBIDDEN_FIELD = /cost|margin|deliveroo|uplift|commission/i;

function ageInDays(iso: string | null | undefined, now: number) {
  const t = Date.parse(String(iso ?? ''));
  return Number.isFinite(t) ? (now - t) / DAY_MS : Infinity;
}

/**
 * Checks every rule from the brief. `checkDates` is off for the sample catalogue in preview
 * (its dates are illustrative); live mode always checks them.
 */
export function validateCatalogue(cat: CollectCatalogue, { now = new Date(), checkDates = true } = {}) {
  const issues: CatalogueIssue[] = [];
  const nowMs = now.getTime();
  const seenSku = new Set<string>();
  const seenBarcode = new Set<string>();
  const add = (sku: string, field: string, message: string) => issues.push({ sku, field, message });
  for (const key of Object.keys(cat)) if (FORBIDDEN_FIELD.test(key)) add('*', key, 'Field not allowed in the public catalogue');
  for (const item of cat.items) {
    const sku = String(item.sku ?? '');
    if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(sku)) add(sku || '?', 'sku', 'SKU must be lower-case letters, digits and dashes');
    if (seenSku.has(sku)) add(sku, 'sku', 'Duplicate SKU');
    seenSku.add(sku);
    for (const key of Object.keys(item)) if (FORBIDDEN_FIELD.test(key)) add(sku, key, 'Field not allowed in the public catalogue');
    const barcode = String(item.barcode ?? '');
    if (barcode.includes('|') || /\s/.test(barcode.trim()) || barcode.includes(',')) add(sku, 'barcode', 'Exactly one barcode per listing');
    else if (!validGtin(barcode)) add(sku, 'barcode', 'Barcode is not a valid GTIN (length or check digit)');
    else if (seenBarcode.has(barcode)) add(sku, 'barcode', 'Barcode used by another listing');
    seenBarcode.add(barcode);
    if (!item.name?.trim() || !item.packSize?.trim()) add(sku, 'name', 'Name and pack size are required');
    if (EXCLUDED_NAME.test(`${item.name} ${item.brand ?? ''}`)) add(sku, 'name', 'Excluded category (tobacco, lottery, blades, solvents, medicines)');
    if (!(CATEGORY_IDS as readonly string[]).includes(item.category)) add(sku, 'category', 'Unknown category');
    if (!(SHOP_AREAS as readonly string[]).includes(item.shopArea)) add(sku, 'shopArea', 'Unknown shop area');
    if (!Number.isInteger(item.pricePence) || item.pricePence <= 0) add(sku, 'pricePence', 'Price must be whole pence above zero');
    if (!['shelf', 'price-marked', 'promotion'].includes(item.priceBasis)) add(sku, 'priceBasis', 'Price basis must be shelf, price-marked or promotion');
    if (item.priceBasis === 'promotion' && !Date.parse(String(item.promotionEnds ?? ''))) add(sku, 'promotionEnds', 'A promotion needs an end date');
    if (!Number.isInteger(item.maxPerOrder) || item.maxPerOrder < 1 || item.maxPerOrder > 24) add(sku, 'maxPerOrder', 'Max per order must be 1–24');
    if (ADULT_CATEGORIES.includes(item.category) && item.ageRestriction !== 18) add(sku, 'ageRestriction', 'Alcohol and vapes must be 18+');
    if (item.food) {
      const a = item.allergens;
      if (!a || !['captured', 'none-declared', 'ask'].includes(a.status) || !a.source?.trim() || !Date.parse(String(a.capturedAt ?? ''))) {
        add(sku, 'allergens', 'Food needs allergen status, source and capture date');
      }
    }
    if (cat.fixture && !/^Sample\b/.test(item.name)) add(sku, 'name', 'Sample items must start with "Sample"');
    if (checkDates) {
      if (ageInDays(item.priceVerifiedAt, nowMs) > cat.maxPriceAgeDays) add(sku, 'priceVerifiedAt', `Price not checked in the last ${cat.maxPriceAgeDays} days`);
      if (ageInDays(item.availabilityCheckedAt, nowMs) > cat.maxPriceAgeDays) add(sku, 'availabilityCheckedAt', `Availability not checked in the last ${cat.maxPriceAgeDays} days`);
    }
  }
  return { ok: issues.length === 0, issues };
}

export type LiveGateInput = {
  catalogue: CollectCatalogue;
  now?: Date;
  storageReady: boolean;
  secretReady: boolean;
  staffPinReady: boolean;
  paused: boolean;
};

/** Every condition for live ordering, checked at request time. Any reason = "coming soon". */
export function liveGate({ catalogue, now = new Date(), storageReady, secretReady, staffPinReady, paused }: LiveGateInput) {
  const reasons: string[] = [];
  if (catalogue.fixture) reasons.push('catalogue is sample data');
  if (!catalogue.approvedAt || !catalogue.approvedBy || !catalogue.priceListId) reasons.push('catalogue is not approved (list id, approver and date)');
  else if (ageInDays(catalogue.approvedAt, now.getTime()) > catalogue.maxPriceAgeDays) reasons.push(`approval is older than ${catalogue.maxPriceAgeDays} days`);
  const { issues } = validateCatalogue(catalogue, { now, checkDates: true });
  if (issues.length) reasons.push(`${issues.length} catalogue problem(s)`);
  if (!storageReady) reasons.push('Redis is not connected');
  if (!secretReady) reasons.push('COLLECT_SECRET is not set');
  if (!staffPinReady) reasons.push('COLLECT_STAFF_PIN is not set');
  if (paused) reasons.push('orders are paused');
  return { ok: reasons.length === 0, reasons };
}

export type PublicItem = Pick<CollectItem, 'sku' | 'name' | 'brand' | 'packSize' | 'category' | 'pricePence' | 'priceBasis' | 'promotionEnds' | 'priceVerifiedAt' | 'ageRestriction' | 'food' | 'allergens' | 'storage' | 'maxPerOrder' | 'image' | 'icon'>;

/** Only the fields customers may see. Unavailable items are hidden, not greyed (brief, C2). */
export function publicItems(cat: CollectCatalogue): PublicItem[] {
  return cat.items.filter(i => i.available).map(i => ({
    sku: i.sku, name: i.name, brand: i.brand, packSize: i.packSize, category: i.category,
    pricePence: i.pricePence, priceBasis: i.priceBasis, ...(i.promotionEnds ? { promotionEnds: i.promotionEnds } : {}),
    priceVerifiedAt: i.priceVerifiedAt, ageRestriction: i.ageRestriction, food: i.food,
    ...(i.allergens ? { allergens: i.allergens } : {}), storage: i.storage, maxPerOrder: i.maxPerOrder,
    ...(i.image ? { image: i.image } : {}), ...(i.icon ? { icon: i.icon } : {}),
  }));
}
