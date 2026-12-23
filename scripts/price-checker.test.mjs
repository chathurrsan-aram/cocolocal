import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FEE, PICKUP_FEE, keptPerPound, deliverooMargin, shopMargin, breakdown, exactPriceForMargin, endIn9, niceUp,
  keepShopMarginPrice, marginExample, feeFromFormula, parsePrice, money, percent, recommendPrice, niceDown, productRole, parseOffer,
} from '../src/lib/price-checker/maths.ts';
import { buildBoard, recommendFor, applyUpdate, approvalState, finalSource, cheapestExact, orderNearby, safeUrl, isExactMatch, shopExcluded } from '../src/lib/price-checker/model.ts';
import { authConfig, checkPassword, signCookie, verifyCookie, allowAttempt, isSameOrigin, SAMPLE_PASSWORD } from '../src/lib/price-checker/auth.ts';
import { sampleList } from '../src/lib/price-checker/sample.ts';
import { suggestFor, varietyGroups, varietyLine } from '../src/lib/price-checker/variety.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// The sheet's formulas, written out as in "Coco Local - Deliveroo prices, first draft (14 Dec 2026)".
const sheetMargin = (P, C, E) => (P * (1 / (1 + E) - 0.35) - C) / C;                       // columns H and P
const sheetShopMargin = (F, C, E) => (F / (1 + E) - C) / C;                                 // column G
const sheetCeiling = (x, s) => Math.ceil(Math.round(x / s * 1e9) / 1e9) * s;
const sheetKeep = (F, E) => Math.round((sheetCeiling(F / (1 + E) / (1 / (1 + E) - 0.35) + 0.01, 0.1) - 0.01) * 100) / 100; // column I

test('margins match the sheet formulas for zero-rated and standard-rated items', () => {
  for (const [P, C, E] of [[2.59, 1.49, 0], [1.19, 0.52, 0.2], [2.19, 1.1, 0.2], [6.09, 3.2, 0.2], [0.99, 0.6, 0.2], [1.99, 1.31, 0]]) {
    near(deliverooMargin(P, C, E), sheetMargin(P, C, E));
    near(shopMargin(P, C, E), sheetShopMargin(P, C, E));
  }
  assert.equal(DEFAULT_FEE, 0.35);
  assert.equal(PICKUP_FEE, 0.12);
  near(keptPerPound(0.2), 1 / 1.2 - 0.35);
});

test('the price that keeps the shop margin matches column I', () => {
  for (const [F, E] of [[1.99, 0], [1.09, 0.2], [1.75, 0.2], [3.99, 0.2], [0.75, 0.2], [12.99, 0.2], [1.29, 0]]) {
    assert.equal(keepShopMarginPrice(F, E), sheetKeep(F, E), `F=${F} E=${E}`);
  }
});

test('no margin without a cost', () => {
  assert.equal(deliverooMargin(2, null, 0.2), null);
  assert.equal(deliverooMargin(2, 0, 0.2), null);
  assert.equal(exactPriceForMargin(0.1, null, 0), null);
});

test('10% and 20% example prices reach their margin and round up to a price ending in 9', () => {
  for (const [C, E] of [[1.49, 0], [0.52, 0.2], [1.1, 0.2], [3.2, 0.2], [8.4, 0.2], [0.18, 0.2]]) {
    for (const m of [0, 0.1, 0.2]) {
      const ex = marginExample(m, C, E);
      assert.ok(deliverooMargin(ex.exact, C, E) >= m - 1e-9, 'exact price reaches the margin');
      assert.ok(deliverooMargin(ex.exact - 0.01, C, E) < m, 'one penny less does not');
      assert.ok(ex.nice >= ex.exact);
      assert.ok(ex.niceMargin >= m - 1e-9);
      if (ex.nice < 10) assert.match(ex.nice.toFixed(2), /9$/);
      else assert.match(ex.nice.toFixed(2), /\.(49|99)$/);
    }
  }
});

test('break-even for milk at £1.49 cost, zero VAT: £2.30, so £2.59 is about 13% margin', () => {
  assert.equal(exactPriceForMargin(0, 1.49, 0), 2.3);
  near(deliverooMargin(2.59, 1.49, 0), (2.59 * 0.65 - 1.49) / 1.49);
  assert.equal(percent(deliverooMargin(2.59, 1.49, 0), 1), '13.0%');
});

test('price endings', () => {
  assert.equal(endIn9(2.07), 2.09);
  assert.equal(endIn9(2.09), 2.09);
  assert.equal(endIn9(2.0), 2.09);
  assert.equal(endIn9(2.1), 2.19);
  assert.equal(niceUp(10.2), 10.49);
  assert.equal(niceUp(10.6), 10.99);
  assert.equal(niceUp(10.995), 11.49);
});

test('breakdown adds up', () => {
  const b = breakdown(2.19, 1.1, 0.2);
  near(b.price - b.vat - b.fee - b.cost, b.profit, 1e-12);
  near(b.margin, sheetMargin(2.19, 1.1, 0.2));
});

test('the fee is read from the sheet formula', () => {
  assert.equal(feeFromFormula('=IF(AND(ISNUMBER(O5),ISNUMBER(C5),C5>0),(O5*(1/(1+E5)-0.35)-C5)/C5,"")'), 0.35);
  assert.equal(feeFromFormula('=(O9*(1/(1+$E$9)-.3)-C9)/C9'), 0.3);
  assert.equal(feeFromFormula(''), null);
  assert.equal(feeFromFormula('=A1+B1'), null);
});

test('typed prices', () => {
  assert.equal(parsePrice('2.59'), 2.59);
  assert.equal(parsePrice('£2.5'), 2.5);
  assert.equal(parsePrice(' 3 '), 3);
  assert.equal(parsePrice('2.599'), null);
  assert.equal(parsePrice('abc'), null);
  assert.equal(parsePrice(''), null);
  assert.equal(parsePrice('0'), null);
  assert.equal(money(2.5), '£2.50');
  assert.equal(money(null), '–');
});

test('colours: yellow is yours, orange is the draft', () => {
  assert.equal(finalSource('#fff3a3'), 'yours');
  assert.equal(finalSource('#FDE2C4'), 'draft');
  assert.equal(finalSource('#ffffff'), 'other');
});

test('approval state follows the sheet', () => {
  assert.equal(approvalState(2.59, null), 'none');
  assert.equal(approvalState(2.59, 2.59), 'approved');
  assert.equal(approvalState(2.49, 2.59), 'changed');
});

test('board joins rows with photos, export prices and nearby prices; only exact matches count as cheapest', () => {
  const board = buildBoard(sampleList(), 'demo');
  assert.equal(board.items.length, 12);
  assert.equal(board.fee, 0.35);
  assert.equal(board.feeFromSheet, true);
  const cola = board.items.find(i => i.num === 2);
  assert.equal(cola.nearby.length, 3);
  assert.equal(cheapestExact(cola).price, 1.25);
  const older = cola.nearby.find(n => n.historical);
  assert.equal(older.latest, false, 'an older check of the same shop is kept but not compared');
  assert.equal(older.seen, '2026-12-08T00:00:00.000Z');
  const crisps = board.items.find(i => i.num === 4);
  assert.equal(crisps.nearby.length, 1);
  assert.equal(cheapestExact(crisps), null, 'a different pack size is shown but not used as the cheapest');
  assert.equal(board.items.find(i => i.num === 3).packPrice, 1.85);
  assert.equal(board.items[0].finalSource, 'yours');
  const after = applyUpdate(cola, { tab: 'Top 200', row: 6, num: 2, final: 1.39, finalColour: '#fff3a3', finalNote: 'x', finalMargin: null, approvedPrice: 1.39, approvedOn: '2026-12-18T17:00:00Z' });
  assert.equal(after.approval, 'approved');
  assert.equal(after.finalSource, 'yours');
});

test('nearby prices: same pack first, newest first; only each shop\'s newest same-pack price can be the cheapest', () => {
  const row = (shop, price, seen, match = 'Exact (brand, product and size)', source = 'Your spot check') =>
    ({ shop, platform: 'Deliveroo', item: 'x', size: '', price, offer: '', match, exact: isExactMatch(match), url: '', checked: '', note: '', source, seen, historical: /historical/i.test(source), latest: true });
  const rows = orderNearby([
    row('Co-op - Benfleet', 1.0, '2026-12-08T00:00:00.000Z', undefined, '8 Dec four-shop check (historical)'),
    row('Co-op - Benfleet', 2.0, '2026-12-18T17:03:00.000Z'),
    row("Sainsbury's Local", 1.65, '2026-12-18T17:02:00.000Z'),
    row('Londis', 0.5, '2026-12-18T17:05:00.000Z', 'Different pack or flavour'),
    { ...row('Premier', 0.9, '2026-12-08T00:00:00.000Z', undefined, '8 Dec four-shop check (historical)'), platform: 'Just Eat' },
  ]);
  assert.deepEqual(rows.map(r => [r.shop, r.price, r.latest]), [
    ['Co-op - Benfleet', 2.0, true], ["Sainsbury's Local", 1.65, true], ['Premier', 0.9, true], ['Co-op - Benfleet', 1.0, false], ['Londis', 0.5, true],
  ]);
  assert.equal(cheapestExact({ nearby: rows }).price, 1.65, 'the old £1.00, the other pack at 50p and the Just Eat 90p are not used');
  assert.equal(cheapestExact({ nearby: rows.filter(r => !r.exact) }), null);
});

test('only https links reach the page', () => {
  assert.equal(safeUrl('https://deliveroo.co.uk/menu/x'), 'https://deliveroo.co.uk/menu/x');
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('http://example.com'), '');
  assert.ok(isExactMatch('Exact (brand, product and size)'));
  assert.ok(!isExactMatch('Different pack or flavour'));
});

test('sign-in: closed on the live site without a password, sample password elsewhere', () => {
  assert.equal(authConfig({ VERCEL_ENV: 'production' }), null);
  assert.equal(authConfig({ VERCEL_ENV: 'production', PRICE_CHECKER_PASSWORD: 'long enough pw' })?.sample ?? null, null, 'no secret at all: shut');
  assert.equal(authConfig({ VERCEL_ENV: 'production', PRICE_CHECKER_PASSWORD: 'long enough pw', PRICE_SHEET_TOKEN: 't'.repeat(64) }).secret, 't'.repeat(64), 'falls back to the sheet token');
  assert.equal(authConfig({ VERCEL_ENV: 'production', PRICE_CHECKER_PASSWORD: 'abc', PRICE_CHECKER_SECRET: 'x'.repeat(32) }), null);
  assert.equal(authConfig({ VERCEL_ENV: 'preview' }).password, SAMPLE_PASSWORD);
  const cfg = authConfig({ VERCEL_ENV: 'production', PRICE_CHECKER_PASSWORD: 'correct horse battery', PRICE_CHECKER_SECRET: 's'.repeat(40) });
  assert.equal(cfg.sample, false);
  assert.ok(checkPassword(' correct horse battery ', cfg));
  assert.ok(!checkPassword('Correct horse battery', cfg), 'case matters');
  const now = new Date('2026-12-18T17:00:00Z');
  const cookie = signCookie(cfg, now);
  assert.ok(verifyCookie(cookie, cfg, now));
  assert.ok(!verifyCookie(cookie, cfg, new Date('2027-01-05T17:00:00Z')), 'expires after 14 days');
  assert.ok(!verifyCookie(cookie, { ...cfg, password: 'a new password' }, now), 'a new password signs everyone out');
  assert.ok(!verifyCookie(cookie.replace(/.$/, c => (c === 'a' ? 'b' : 'a')), cfg, now));
  assert.ok(!verifyCookie(cookie, null, now));
});

test('password guessing is slowed down', () => {
  const t = 1_000_000;
  for (let i = 0; i < 8; i++) assert.ok(allowAttempt('1.2.3.4', t + i));
  assert.ok(!allowAttempt('1.2.3.4', t + 9));
  assert.ok(allowAttempt('1.2.3.4', t + 11 * 60e3));
});

test('posts must come from this site (the page sends Origin: null because of its no-referrer policy)', () => {
  const h = o => name => o[name] ?? null;
  assert.equal(isSameOrigin(h({ 'sec-fetch-site': 'same-origin', origin: 'null', host: 'cocolocal.co.uk' })), true);
  assert.equal(isSameOrigin(h({ 'sec-fetch-site': 'cross-site', origin: 'https://cocolocal.co.uk', host: 'cocolocal.co.uk' })), false);
  assert.equal(isSameOrigin(h({ 'sec-fetch-site': 'same-site', origin: 'https://www.cocolocal.co.uk', host: 'cocolocal.co.uk' })), false);
  assert.equal(isSameOrigin(h({ origin: 'https://evil.example', host: 'cocolocal.co.uk' })), false);
  assert.equal(isSameOrigin(h({ origin: 'https://cocolocal.co.uk', host: 'cocolocal.co.uk' })), true);
  assert.equal(isSameOrigin(h({ host: 'cocolocal.co.uk' })), true, 'no browser headers at all (not a browser, so no cookie to abuse)');
});

test('similar alternatives are kept apart and never count as the cheapest same pack', async () => {
  const { isSimilarMatch, comparable } = await import('../src/lib/price-checker/model.ts');
  assert.equal(isSimilarMatch('Similar: different brand or wording, about the same size'), true);
  assert.equal(isSimilarMatch('Exact (same name and size)'), false);
  const n = { shop: 'Co-op - Benfleet', platform: 'Deliveroo', item: 'Co-op Semi-Skimmed Milk 2.27L', size: '2.27L', price: 1.95, offer: '', match: 'Similar: x', exact: false, similar: true, url: '', checked: '', note: '', source: 'Your category capture', seen: '2026-12-18T17:17:00.000Z', historical: false, latest: true };
  assert.equal(comparable(n), false);
});

test('price checker only opens on vercel.app links on Vercel', async () => {
  const { priceCheckerHostAllowed } = await import('../src/lib/price-checker/host.ts');
  assert.equal(priceCheckerHostAllowed('cocolocal.co.uk', 'production'), false);
  assert.equal(priceCheckerHostAllowed('www.cocolocal.co.uk', 'production'), false);
  assert.equal(priceCheckerHostAllowed('cocolocal-git-main-team.vercel.app', 'production'), true);
  assert.equal(priceCheckerHostAllowed('evil.vercel.app.example.com', 'production'), false);
  assert.equal(priceCheckerHostAllowed('localhost:3100', undefined), true);
});

test('no password on Vercel means the Vercel sign-in is the only lock', async () => {
  const src = await import('node:fs').then(fs => fs.readFileSync(new URL('../src/lib/price-checker/session.ts', import.meta.url), 'utf8'));
  assert.match(src, /Boolean\(env\.VERCEL_ENV\) && !\(env\.PRICE_CHECKER_PASSWORD/);
  const mw = await import('node:fs').then(fs => fs.readFileSync(new URL('../src/middleware.ts', import.meta.url), 'utf8'));
  assert.match(mw, /priceCheckerHostAllowed\(/, 'middleware keeps the checker off the custom domain');
});

test('recommended price changes by kind of product', () => {
  const b = { cost: 1, vat: 0.2 };
  assert.equal(niceDown(2.25), 2.19); assert.equal(niceDown(2.29), 2.29); assert.equal(niceDown(12.3), 11.99);
  assert.equal(productRole('Alcohol'), 'alcohol'); assert.equal(productRole('Groceries & bakery', 'Magnum Tonic Wine 200 ml'), 'alcohol');
  assert.equal(productRole('Groceries & bakery', 'Pringles Original 165 g'), 'impulse'); assert.equal(productRole('Soft drinks', 'Schweppes Ginger Ale 1 L'), 'impulse');
  assert.equal(productRole('Milk & eggs', 'Müller Whole Milk 2 L'), 'basics');
  const two = (a, c) => [{ price: a, shop: 'Co-op' }, { price: c, shop: 'Londis' }];
  // basics match the cheapest rival (floor 10% over cost = £2.29)
  const basic = recommendPrice({ ...b, category: 'Milk & eggs', current: 2.99, rivals: two(2.65, 3.2) });
  assert.equal(basic.action, 'Lower'); assert.equal(basic.price, 2.59); assert.equal(basic.floor, 2.29);
  // drinks & snacks: 5% under the typical rival, at most 5% above the cheapest; raises capped at 20%, 10% for Top 200
  assert.equal(recommendPrice({ ...b, category: 'Soft drinks', current: 2.29, rivals: two(2.8, 3.2) }).price, 2.69);
  assert.equal(recommendPrice({ ...b, category: 'Soft drinks', current: 2.29, topSeller: true, rivals: two(2.8, 3.2) }).price, 2.49);
  assert.equal(recommendPrice({ ...b, category: 'Soft drinks', current: 2.29, packPrice: 2, rivals: two(2.8, 3.2) }).action, 'Keep');
  // a rival below our break-even is a promo: hold rather than chase
  assert.equal(recommendPrice({ ...b, category: 'Alcohol', current: 2.49, rivals: two(1.4, 2.6) }).action, 'Hold');
  // alcohol: within 5% of the cheapest and never above the typical rival
  assert.equal(recommendPrice({ ...b, category: 'Alcohol', current: 3.49, rivals: two(2.7, 3.1) }).price, 2.79);
  // no rival: typical margin for the kind of product; thin margin says check the cost
  assert.equal(recommendPrice({ ...b, category: 'Milk & eggs', current: 3.49, rivals: [] }).price, 2.49);
  assert.equal(recommendPrice({ ...b, category: 'Soft drinks', current: 2.29, rivals: [] }).action, 'Check cost');
  assert.equal(recommendPrice({ ...b, current: null, rivals: [] }), null);
  // vapes: basics rule with a same-pack rival, whatever the flavour says; with none the price stays (not cut on margin)
  assert.equal(productRole('Vapes (18+)', 'Pixl Kit 8000 Cola Lime 20 mg'), 'basics');
  assert.equal(productRole('', 'SKE Crystal Bar 600 Prefilled Pod Kit - Cola Ice'), 'basics');
  const vape = { cost: 3, vat: 0.2, category: 'Vapes (18+)', product: 'SKE Crystal Bar 600 Prefilled Pod Kit - Lemon Lime' };
  assert.equal(recommendPrice({ ...vape, current: 5.49, rivals: [{ price: 10.99, shop: 'Londis' }] }).price, 6.59);
  const none = recommendPrice({ ...vape, current: 7.99, rivals: [] });
  assert.equal(none.action, 'Keep'); assert.equal(none.price, 7.99);
});

test('new items: the raise cap counts from the first draft, not a draft that already holds a raise', () => {
  const list = { ok: true, sheet: { name: 's', url: '', updated: '', timeZone: '' }, formulas: null, servedAt: '',
    rows: [{ tab: 'New items', row: 5, num: 7, product: 'Test vape kit', cost: 2, costFrom: '', vat: 0.2, shop: 6, shopMargin: null, marginAtShop: null, keepPrice: null,
      sheetCompetitors: { sainsburys: null, coop: null, londis: null, premier: null }, onNow: null, onNowNote: '', final: 6, finalColour: '#fde2c4', finalNote: '', finalIsFormula: false, finalMargin: null, draftNote: '', approvedPrice: null, approvedOn: null }],
    data: { name: 'd', url: '', created: '', items: [{ '#': 7, Category: 'Vapes (18+)', 'Starting draft price': 5 }], shops: [{ Shop: 'Shop A', Platform: 'Deliveroo' }],
      nearby: [{ '#': 7, Shop: 'Shop A', Platform: 'Deliveroo', Price: 10, Match: 'Exact (brand, product and size)' }] } };
  const board = buildBoard(list);
  // 20% over the first draft (5) is 6; from the orange draft (6) it would have been 7.19
  assert.equal(recommendFor(board.items[0], board.fee).price, 5.99);
});

test('BP Westwood is never compared (Chat, 21 Dec)', () => {
  assert.equal(shopExcluded('bp M&S Food - Westwood'), true);
  assert.equal(shopExcluded('Londis - Kents Hill'), false);
  const list = { ok: true, sheet: { name: 's', url: '', updated: '', timeZone: '' }, formulas: null, servedAt: '',
    rows: [{ tab: 'Top 200', row: 5, num: 1, product: 'Coke 330', cost: 0.5, costFrom: '', vat: 0.2, shop: 1, shopMargin: null, marginAtShop: null, keepPrice: null,
      sheetCompetitors: { sainsburys: null, coop: null, londis: null, premier: null }, onNow: null, onNowNote: '', final: 1.2, finalColour: '', finalNote: '', finalIsFormula: false, finalMargin: null, draftNote: '', approvedPrice: null, approvedOn: null }],
    data: { name: 'd', url: '', created: '', items: [],
      shops: [{ Shop: 'bp M&S Food - Westwood', Platform: 'Deliveroo' }, { Shop: 'Londis - Kents Hill', Platform: 'Deliveroo' }],
      nearby: [{ '#': 1, Shop: 'bp M&S Food - Westwood', Platform: 'Deliveroo', Price: 0.9, Match: 'Exact' }, { '#': 1, Shop: 'Londis - Kents Hill', Platform: 'Deliveroo', Price: 1.5, Match: 'Exact' }] } };
  const board = buildBoard(list);
  assert.deepEqual(board.shops.map(s => s.shop), ['Londis - Kents Hill']);
  assert.deepEqual(board.items[0].nearby.map(n => n.shop), ['Londis - Kents Hill']);
});

test('offers are read from the Offer column text', () => {
  assert.deepEqual(parseOffer('2 for £3', 1.89), { qty: 2, total: 3, each: 1.5, label: '2 for £3.00' });
  assert.equal(parseOffer('3 for 5.00', 1.89).each, 1.67);
  assert.equal(parseOffer('2 for 3', 1.89).total, 3);           // "2 for 3" = £3 (3 isn't fewer than 2)
  assert.deepEqual(parseOffer('3 for 2', 1.5), { qty: 3, total: 3, each: 1, label: '3 for the price of 2' });
  assert.equal(parseOffer('BOGOF', 2).each, 1);
  assert.equal(parseOffer('Buy one get one free', 2).each, 1);
  assert.equal(parseOffer('buy 2 get 1 free', 3).each, 2);
  assert.equal(parseOffer('2 for 99p', 0.6).each, 0.5);
  assert.equal(parseOffer('half price', 3).each, 1.5);
  assert.equal(parseOffer('meal deal with crisps', 2), null);
  assert.equal(parseOffer('', 2), null);
  assert.equal(parseOffer('BOGOF', null), null);
});

// ---------- same product, other flavours (made-up costs and prices) ----------
const flavour = (num, product, over = {}) => ({
  key: `T:${num}`, tab: 'T', num, product, category: 'Vapes (18+)', cost: 2, vat: 0.2, shop: 8, final: 9, finalSource: 'draft', finalIsFormula: false,
  approval: 'none', approvedPrice: null, approvedOn: null, packPrice: null, removed: false, ...over,
});
const approvedAt = (price, on) => ({ approval: 'approved', approvedPrice: price, approvedOn: on, final: price, finalSource: 'yours' });
const suggestIn = items => { const g = varietyGroups(items); return i => suggestFor(i, g.get(i.key), 0.35); };

test('flavours of one vape share a group; kits, refill pods and other sizes do not', () => {
  const key = (product, category = 'Vapes (18+)') => varietyLine({ product, category })?.key ?? null;
  const kit = key('Lost Mary BM6000 Prefilled Pod Kit - Grape - 20 mg/ml, 2 ml + 10 ml refill');
  assert.equal(kit, key('Lost Mary BM6000 Prefilled Pod Kit - Cola - 20 mg/ml, 2 ml + 10 ml refill'));
  assert.notEqual(kit, key('Lost Mary BM6000 Replacement Pod - Grape - 20 mg/ml, 2 ml + 10 ml refill'));
  assert.notEqual(kit, key('Lost Mary BM600 Prefilled Pod Kit - Grape - 20 mg/ml, 2 ml'));
  assert.equal(key('Pixl 8K Pods Cherry Ice'), key('PIXL 8000 Replacement Pods - Lemon Lime - 20 mg/ml, 2 ml + 10 ml refill'));
  assert.equal(key('SKE Crystal Nic Salt E-Liquid - Cherry Ice - 10 mg/ml, 10 ml'), key('Crystal 10 mg Cherry Ice'));
  assert.notEqual(key('SKE Crystal Nic Salt E-Liquid - Cherry Ice - 10 ml'), key('SKE Crystal Bar 600 Prefilled Pod Kit - Cherry Ice - 2 ml'));
  assert.notEqual(key('Hyola Pro Max 8000 Prefilled Pod Kit - Peach - 20 mg/ml, 2 ml + 8 ml refill'), key('Hyola Pro Max 8000 Replacement Pod - Peach - 20 mg/ml, 2 ml + 8 ml refill'));
  assert.equal(key('Mystery Vape Blue Ice'), null);
  assert.equal(key('Monster Energy Original 500 ml', ''), key('Monster Ultra Ruby Red', ''));
  assert.notEqual(key('Fanta Orange 500 ml', ''), key('Fanta Orange 2 L', ''));
  assert.notEqual(key('Coca-Cola Original Taste Can 330 ml', ''), key('Coca-Cola Zero Sugar Cans 8 x 330 ml', ''));
  assert.equal(key('Fanta Blue', ''), null, 'no size in the name, no group');
  assert.equal(key('Plain Cider 500 ml', ''), key('Plain Cider 500 ml  (second Deliveroo listing; costs from Plain Cider 500 ml)', ''));
});

test('the newest approval pre-fills the other flavours, without approving them', () => {
  const items = [
    flavour(1, 'PIXL 8000 Prefilled Pod Kit - Grape', approvedAt(10.99, '2026-12-23T10:00:00.000Z')),
    flavour(2, 'PIXL 8000 Prefilled Pod Kit - Cola', approvedAt(11.49, '2026-12-23T11:00:00.000Z')),
    flavour(3, 'PIXL 8000 Prefilled Pod Kit - Mint'),
    flavour(4, 'PIXL 8000 Prefilled Pod Kit - Lime', { final: 7.77, finalSource: 'yours' }),
    flavour(5, 'PIXL 8000 Replacement Pods - Mint'),
    flavour(6, 'PIXL 8000 Prefilled Pod Kit - Peach', { removed: true }),
  ];
  const suggest = suggestIn(items);
  const s = suggest(items[2]);
  assert.deepEqual([s.kind, s.price, s.from.num], ['fill', 11.49, 2]);
  assert.equal(items[2].approval, 'none');
  for (const i of [0, 1, 3, 4, 5]) assert.equal(suggest(items[i]), null, `item ${i + 1}`);
});

test('a flavour that looks different is offered the price, not pre-filled', () => {
  const kit = (n, over) => flavour(n, `PIXL 8000 Prefilled Pod Kit - Flavour ${n}`, over);
  const items = [kit(1, approvedAt(9.99, '2026-12-23T10:00:00.000Z')), kit(2, { shop: 5 }), kit(3, { packPrice: 8 }), kit(4, { cost: 9 }), kit(5, { cost: 2.4 })];
  const suggest = suggestIn(items);
  assert.deepEqual(items.slice(1).map(i => suggest(i).kind), ['check', 'check', 'check', 'fill']);
  assert.match(suggest(items[1]).why, /shop price/);
  assert.match(suggest(items[2]).why, /printed/);
  assert.match(suggest(items[3]).why, /lose money/);
});
