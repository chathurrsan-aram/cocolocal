// Made-up items for preview links and local runs, so the page can be tried without the sheet link.
// None of these numbers are Coco Local's real costs or prices.
import type { ListResponse, SheetRow } from './types.ts';

const base = { costFrom: 'Sample', marginAtShop: null, sheetCompetitors: { sainsburys: null, coop: null, londis: null, premier: null }, onNowNote: '', finalNote: '', finalIsFormula: false, finalMargin: null, approvedPrice: null, approvedOn: null };

const rows: Array<Partial<SheetRow> & { num: number; product: string; cost: number; vat: number; shop: number; final: number; colour: string }> = [
  { num: 1, product: 'Sample semi-skimmed milk 2 L', cost: 1.4, vat: 0, shop: 1.95, final: 2.49, colour: '#fff3a3', draftNote: 'Your price' },
  { num: 2, product: 'Sample cola can 330 ml', cost: 0.6, vat: 0.2, shop: 1.1, final: 1.29, colour: '#fde2c4', draftNote: 'Draft: 25% margin, rounded up to end in 9' },
  { num: 3, product: 'Sample energy drink 500 ml', cost: 1.05, vat: 0.2, shop: 1.79, final: 2.39, colour: '#fde2c4', draftNote: 'Draft: 25% margin, rounded up to end in 9' },
  { num: 4, product: 'Sample salted crisps 150 g', cost: 1.2, vat: 0.2, shop: 2.2, final: 2.99, colour: '#fde2c4', draftNote: 'Capped at 10% above the dearer supermarket' },
  { num: 5, product: 'Sample white bread 800 g', cost: 1.1, vat: 0, shop: 1.65, final: 1.99, colour: '#fde2c4', draftNote: 'Draft: 25% margin, rounded up to end in 9' },
  { num: 6, product: 'Sample lager 4 x 440 ml', cost: 4.2, vat: 0.2, shop: 6.49, final: 8.99, colour: '#fde2c4', draftNote: 'Cost not from an invoice, check it' },
  // Made-up prices for a range with several flavours, to try "price one, pre-fill the rest".
  ...['Berry Ice', 'Cherry Ice', 'Lemon Lime', 'Cola', 'Mint'].map((flavour, i) => ({
    num: 7 + i, product: `Pixl 8000 Prefilled Pod Kit - ${flavour} - 20 mg/ml, 2 ml + 10 ml refill`, cost: 3 + i * 0.1, vat: 0.2, shop: flavour === 'Mint' ? 6 : 9, final: 9.99 + i * 0.1, colour: '#fde2c4', draftNote: 'Sample' })),
  { num: 12, product: 'Pixl 8000 Replacement Pods - Berry Ice - 20 mg/ml, 2 ml + 10 ml refill', cost: 2, vat: 0.2, shop: 6, final: 6.99, colour: '#fde2c4', draftNote: 'Sample' },
];

export function sampleList(): ListResponse {
  const sheetRows: SheetRow[] = rows.map((r, i) => ({
    ...base,
    tab: 'Top 200', row: 5 + i, num: r.num, product: r.product, cost: r.cost, vat: r.vat, shop: r.shop,
    shopMargin: (r.shop / (1 + r.vat) - r.cost) / r.cost,
    keepPrice: null, onNow: r.shop, final: r.final, finalColour: r.colour, draftNote: r.draftNote ?? '',
  }));
  const spot = { Source: 'Sample spot check', 'Seen at': '2026-12-18T09:00:00Z', Checked: '18 Dec 2026, about 09:00', Note: 'Sample' };
  const old = { Source: 'Sample check (historical)', 'Seen at': '2026-12-08T00:00:00Z', Checked: '8 Dec 2026', Note: 'Sample. Historical: not a current price.' };
  const exact = 'Exact (brand, product and size)';
  return {
    ok: true,
    sheet: { name: 'Sample sheet (not your prices)', url: '', updated: new Date().toISOString(), timeZone: 'Europe/London' },
    formulas: { finalMargin: '=IF(AND(ISNUMBER(O5),ISNUMBER(C5),C5>0),(O5*(1/(1+E5)-0.35)-C5)/C5,"")', shopMargin: '', keepPrice: '' },
    rows: sheetRows,
    data: {
      name: 'Sample data', url: '', created: new Date().toISOString(),
      items: rows.map(r => ({ '#': r.num, 'Deliveroo price in export': r.final, Export: 'Sample export', 'Draft price (14 Dec)': r.final, 'Price printed on pack': r.num === 3 ? 1.85 : null })),
      nearby: [
        { '#': 2, Shop: 'Sample Supermarket Local', Platform: 'Deliveroo', 'Their item': 'Sample cola can 330 ml', Price: 1.35, Match: exact, Page: 'https://deliveroo.co.uk/', ...spot },
        { '#': 2, Shop: 'Sample Supermarket Local', Platform: 'Deliveroo', 'Their item': 'Sample cola can 330 ml', Price: 1.30, Match: exact, Page: 'https://deliveroo.co.uk/', ...old },
        { '#': 2, Shop: 'Sample Convenience', Platform: 'Deliveroo', 'Their item': 'Sample cola can 330 ml', Price: 1.25, Match: exact, Page: 'https://deliveroo.co.uk/', Offer: '2 for £2.20 shown', ...spot },
        { '#': 3, Shop: 'Sample Supermarket Local', Platform: 'Deliveroo', 'Their item': 'Sample energy drink 500 ml', Price: 2.55, Match: exact, Page: 'https://deliveroo.co.uk/', ...old },
        { '#': 4, Shop: 'Sample Convenience', Platform: 'Deliveroo', 'Their item': 'Sample salted crisps 165 g', Price: 2.85, Match: 'Different pack or flavour', Page: 'https://deliveroo.co.uk/', ...spot },
      ],
      shops: [
        { Shop: 'Sample Supermarket Local', Platform: 'Deliveroo', Page: 'https://deliveroo.co.uk/', ...spot },
        { Shop: 'Sample Convenience', Platform: 'Deliveroo', Page: 'https://deliveroo.co.uk/', ...spot },
        { Shop: 'Sample Supermarket Local', Platform: 'Deliveroo', Page: 'https://deliveroo.co.uk/', ...old },
      ],
    },
    servedAt: new Date().toISOString(),
  };
}
