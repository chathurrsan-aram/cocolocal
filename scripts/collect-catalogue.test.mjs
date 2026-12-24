import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCatalogue, liveGate, publicItems, validGtin } from '../src/lib/collect/catalogue.ts';
import { fixtureCatalogue } from '../src/data/collect/fixture.ts';
import { priceBasket, formatPence } from '../src/lib/collect/basket.ts';

const NOW = new Date('2026-12-09T12:00:00Z');
const item = (over = {}) => ({
  sku: 'cola-500', barcode: '5000112637922', name: 'Coca-Cola Original 500 ml', brand: 'Coca-Cola', packSize: '500 ml',
  category: 'slushies', pricePence: 179, priceBasis: 'shelf', priceVerifiedAt: '2026-12-08', available: true,
  availabilityCheckedAt: '2026-12-08', ageRestriction: null, food: true,
  allergens: { status: 'none-declared', contains: [], mayContain: [], source: 'pack photo', capturedAt: '2026-12-08' },
  storage: 'ambient', shopArea: 'chilled', maxPerOrder: 6, ...over,
});
const approved = (items, over = {}) => ({
  version: '2026-12-08-approved-1', fixture: false, priceListId: 'PL-1', approvedBy: 'Shop owner', approvedAt: '2026-12-08T18:00:00Z',
  maxPriceAgeDays: 14, items, ...over,
});
const problems = cat => validateCatalogue(cat, { now: NOW }).issues.map(i => `${i.sku}:${i.field}`);

test('GTIN check digits', () => {
  assert(validGtin('5000112637922'));
  assert(validGtin('2001202600010'));
  assert(validGtin('96385074'));
  assert(!validGtin('5000112637923'));
  assert(!validGtin('50001126379'));
});

test('the sample catalogue passes every structural rule and is clearly sample data', () => {
  const { ok, issues } = validateCatalogue(fixtureCatalogue, { now: NOW, checkDates: false });
  assert.deepEqual(issues, []);
  assert(ok);
  assert.equal(fixtureCatalogue.fixture, true);
  assert(fixtureCatalogue.items.every(i => i.name.startsWith('Sample')));
  assert(fixtureCatalogue.items.length >= 10 && fixtureCatalogue.items.length <= 24);
});

test('AT-04: two barcodes, a bad price, a stale price or food without allergens are rejected', () => {
  assert.deepEqual(problems(approved([item({ barcode: '5000112637922|5449000000996' })])), ['cola-500:barcode']);
  assert.deepEqual(problems(approved([item({ barcode: '5000112637923' })])), ['cola-500:barcode']);
  assert.deepEqual(problems(approved([item({ pricePence: 0 })])), ['cola-500:pricePence']);
  assert.deepEqual(problems(approved([item({ pricePence: 1.79 })])), ['cola-500:pricePence']);
  assert.deepEqual(problems(approved([item({ priceVerifiedAt: '2026-11-01' })])), ['cola-500:priceVerifiedAt']);
  assert.deepEqual(problems(approved([item({ allergens: undefined })])), ['cola-500:allergens']);
  assert.deepEqual(problems(approved([item({ priceBasis: 'promotion' })])), ['cola-500:promotionEnds']);
  assert.deepEqual(problems(approved([item(), item({ sku: 'cola-b' })])), ['cola-b:barcode'], 'barcode reused');
});

test('vapes are listed only as 18+ items in their own category (owner, 24 Dec 2026)', () => {
  const vape = { sku: 'vape-1', barcode: '5060000000009', name: 'Elf Bar vape 600 Blueberry', category: 'vapes' };
  assert.deepEqual(problems(approved([item({ ...vape, ageRestriction: 18, food: false })])), []);
  assert.deepEqual(problems(approved([item({ ...vape, ageRestriction: null, food: false })])), ['vape-1:ageRestriction']);
});

test('AT-05: tobacco, lottery, blades, solvents and medicines are refused', () => {
  for (const name of ['Marlboro Gold cigarettes 20', 'National Lottery scratchcard', 'Stanley knife blades 10',
    'Clipper lighter gas 300 ml', 'Paracetamol 500 mg 16 tablets', 'Rolling papers king size']) {
    assert.deepEqual(problems(approved([item({ name })])), ['cola-500:name'], name);
  }
});

test('off-licence items must be 18+, and no cost, margin or Deliveroo field may appear', () => {
  assert.deepEqual(problems(approved([item({ category: 'off-licence' })])), ['cola-500:ageRestriction']);
  assert.deepEqual(problems(approved([item({ costPence: 90 })])), ['cola-500:costPence']);
  assert.deepEqual(problems(approved([item({ deliverooPricePence: 249 })])), ['cola-500:deliverooPricePence']);
  assert.deepEqual(problems(approved([item()], { marginNote: 'x' })), ['*:marginNote']);
});

test('AT-03: live gate refuses sample data, missing or expired approval, missing setup and pause', () => {
  const ready = { storageReady: true, secretReady: true, staffPinReady: true, paused: false, now: NOW };
  assert.equal(liveGate({ catalogue: approved([item()]), ...ready }).ok, true);
  assert.equal(liveGate({ catalogue: fixtureCatalogue, ...ready }).ok, false);
  assert.match(liveGate({ catalogue: approved([item()], { approvedAt: null }), ...ready }).reasons.join(), /not approved/);
  assert.match(liveGate({ catalogue: approved([item()], { approvedAt: '2026-11-01T00:00:00Z' }), ...ready }).reasons.join(), /older than 14 days/);
  assert.match(liveGate({ catalogue: approved([item()]), ...ready, storageReady: false }).reasons.join(), /Redis/);
  assert.match(liveGate({ catalogue: approved([item()]), ...ready, staffPinReady: false }).reasons.join(), /PIN/);
  assert.match(liveGate({ catalogue: approved([item()]), ...ready, paused: true }).reasons.join(), /paused/);
});

test('AT-19: the public catalogue only carries customer fields and hides items that are off today', () => {
  const pub = publicItems(approved([item(), item({ sku: 'off-today', barcode: '5449000000996', available: false })]));
  assert.deepEqual(pub.map(i => i.sku), ['cola-500']);
  const json = JSON.stringify(publicItems(fixtureCatalogue));
  assert(!/cost|margin|deliveroo|uplift|commission|barcode|availabilityChecked/i.test(json));
});

test('AT-08: basket totals are approved prices × quantities, re-priced on the server', () => {
  const items = publicItems(fixtureCatalogue);
  const basket = priceBasket(items, [
    { sku: 'sample-milk-semi-2pt', qty: 2, pricePence: 1 }, // a sent price is ignored
    { sku: 'sample-lager-4x440', qty: 1, substitute: 'similar' },
  ]);
  assert.equal(basket.ok, true);
  assert.equal(basket.totalPence, 165 * 2 + 550);
  assert.equal(basket.itemCount, 3);
  assert.equal(basket.maxAge, 18);
  assert.equal(basket.lines[1].substitute, 'similar');
  assert.equal(formatPence(basket.totalPence), '£8.80');
});

test('AT-08: quantities over the item limit, unknown items and silly quantities are refused', () => {
  const items = publicItems(fixtureCatalogue);
  assert.deepEqual(priceBasket(items, [{ sku: 'sample-toilet-roll-9', qty: 4 }]), { ok: false, error: 'over-limit', sku: 'sample-toilet-roll-9' });
  assert.deepEqual(priceBasket(items, [{ sku: 'sample-toilet-roll-9', qty: 2 }, { sku: 'sample-toilet-roll-9', qty: 2 }]).error, 'over-limit', 'split lines are merged');
  assert.equal(priceBasket(items, [{ sku: 'nope', qty: 1 }]).error, 'unknown-item');
  assert.equal(priceBasket(items, [{ sku: 'sample-cola-2l', qty: 0 }]).error, 'bad-quantity');
  assert.equal(priceBasket(items, [{ sku: 'sample-cola-2l', qty: 1.5 }]).error, 'bad-quantity');
  assert.equal(priceBasket(items, []).error, 'empty');
  assert.equal(priceBasket(items, 'cola').error, 'empty');
  assert.equal(priceBasket(items, [{ sku: 'sample-cola-2l', qty: 1 }]).maxAge, null, 'no 18+ check for a basket without alcohol');
});
