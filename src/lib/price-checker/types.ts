// Shapes shared by the price checker's server routes and its page.

/** One row of the pricing sheet as the Apps Script link returns it (see docs/price-checker/bridge.gs). */
export interface SheetRow {
  tab: string;
  row: number;
  num: number | null;
  product: string;
  cost: number | null;
  costFrom: string;
  vat: number | null;
  shop: number | null;
  shopMargin: number | null;
  marginAtShop: number | null;
  keepPrice: number | null;
  sheetCompetitors: { sainsburys: number | null; coop: number | null; londis: number | null; premier: number | null };
  onNow: number | null;
  onNowNote: string;
  final: number | null;
  finalColour: string;
  finalNote: string;
  finalIsFormula: boolean;
  finalMargin: number | null;
  draftNote: string;
  approvedPrice: number | null;
  approvedOn: string | null;
  /** "Offer" column, e.g. "2 for £3" (blank or missing when none). */
  offer?: string;
  /** Taken off the price checker by Chat (unticked "On price checker", or ticked "Removed from checker"). Missing on older scripts. */
  removed?: boolean;
}

export type DataRecord = Record<string, string | number | boolean | null>;

export interface ListResponse {
  ok: true;
  sheet: { name: string; url: string; updated: string; timeZone: string };
  formulas: { finalMargin: string; shopMargin: string; keepPrice: string } | null;
  rows: SheetRow[];
  data: { name: string; url: string; created: string; items: DataRecord[]; nearby: DataRecord[]; shops: DataRecord[] } | null;
  servedAt: string;
}

export interface RowUpdate {
  tab: string;
  row: number;
  num: number | null;
  final: number | null;
  finalColour: string;
  finalNote: string;
  finalMargin: number | null;
  approvedPrice: number | null;
  approvedOn: string | null;
}

export interface NearbyPrice {
  shop: string;
  platform: string;
  item: string;
  size: string;
  price: number;
  offer: string;
  match: string;
  /** Same brand, product and pack size. Only these count as "cheapest nearby". */
  exact: boolean;
  /** A comparable alternative (e.g. another brand's 2 L semi-skimmed milk): shown apart, never compared as the same pack. */
  similar: boolean;
  url: string;
  checked: string;
  note: string;
  /** Where the price came from, e.g. "Your spot check" or "8 Dec four-shop check (historical)". */
  source: string;
  /** When it was seen (ISO). Every nearby price is a dated observation, never a live price. */
  seen: string;
  /** From an old check kept for reference only. */
  historical: boolean;
  /** The newest observation of this item at this shop (older ones are shown greyed). */
  latest: boolean;
}

export type ApprovalState = 'approved' | 'changed' | 'none';
export type FinalSource = 'yours' | 'draft' | 'other';

/** One item as the page shows it: the sheet row joined with photos, pack prices, the Deliveroo export and nearby prices. */
export interface Item {
  key: string;
  tab: string;
  num: number;
  product: string;
  cost: number | null;
  costFrom: string;
  vat: number;
  shop: number | null;
  shopMargin: number | null;
  keepPrice: number | null;
  final: number | null;
  finalSource: FinalSource;
  finalIsFormula: boolean;
  finalNote: string;
  /** The orange draft price of 14 Dec, to spot prices you changed in the sheet since. */
  draft14: number | null;
  /** New items only: the first draft price (19 Dec rule), the base for the 20% raise cap. */
  startDraft: number | null;
  onNow14: number | null;
  deliveroo: { price: number; name: string; label: string } | null;
  approvedPrice: number | null;
  approvedOn: string | null;
  approval: ApprovalState;
  photoId: string;
  photoNote: string;
  barcodes: string[];
  category: string;
  packPrice: number | null;
  packNote: string;
  draftNote: string;
  nearby: NearbyPrice[];
  /** Chat's offer for this item from the sheet's "Offer" column, e.g. "2 for £3" or "BOGOF". */
  offer: string;
  /** Chat took this item off the checker. It stays in the sheet and can be put back. */
  removed: boolean;
}

export interface Shop { shop: string; platform: string; url: string; checked: string; note: string; source: string; seen: string }

export interface Board {
  mode: 'live' | 'demo';
  sheet: { name: string; url: string; updated: string };
  data: { name: string; url: string; created: string } | null;
  fee: number;
  feeFromSheet: boolean;
  formulas: ListResponse['formulas'];
  shops: Shop[];
  items: Item[];
  servedAt: string;
}
