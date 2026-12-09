// SAMPLE catalogue for the click & collect preview demo.
//
// Every name starts with "Sample" and every price is made up. Nothing here is a shop price,
// a Product Master price or a Deliveroo price. Barcodes use the GS1 200–299 range, which is
// reserved for in-store numbers, so they can never match a real product.
// Live mode refuses this catalogue (fixture: true, no approval), see liveGate().
import type { CollectCatalogue, CollectItem } from '../../lib/collect/catalogue.ts';

const CHECKED = '2026-12-09';
const sampleAllergens = (contains: string[], mayContain: string[] = []) => ({
  status: (contains.length || mayContain.length ? 'captured' : 'none-declared') as 'captured' | 'none-declared',
  contains, mayContain, source: 'Sample text for the demo, not from a pack', capturedAt: CHECKED,
});

type Row = Omit<CollectItem, 'priceBasis' | 'priceVerifiedAt' | 'available' | 'availabilityCheckedAt' | 'brand' | 'maxPerOrder'> & Partial<Pick<CollectItem, 'maxPerOrder'>>;

const rows: Row[] = [
  { sku: 'sample-milk-semi-2pt', barcode: '2001202600010', name: 'Sample semi-skimmed milk', packSize: '2 pints', category: 'groceries', pricePence: 165, ageRestriction: null, food: true, allergens: sampleAllergens(['milk']), storage: 'chilled', shopArea: 'chilled', icon: 'Milk' },
  { sku: 'sample-bread-white-800g', barcode: '2001202600027', name: 'Sample white bread', packSize: '800 g', category: 'groceries', pricePence: 145, ageRestriction: null, food: true, allergens: sampleAllergens(['wheat (gluten)'], ['sesame', 'soya']), storage: 'ambient', shopArea: 'middle', icon: 'Wheat' },
  { sku: 'sample-eggs-free-range-6', barcode: '2001202600034', name: 'Sample free range eggs', packSize: '6 pack', category: 'groceries', pricePence: 229, ageRestriction: null, food: true, allergens: sampleAllergens(['egg']), storage: 'chilled', shopArea: 'chilled', icon: 'Egg' },
  { sku: 'sample-butter-salted-250g', barcode: '2001202600041', name: 'Sample salted butter', packSize: '250 g', category: 'groceries', pricePence: 259, ageRestriction: null, food: true, allergens: sampleAllergens(['milk']), storage: 'chilled', shopArea: 'chilled', icon: 'Milk' },
  { sku: 'sample-crisps-ready-salted-6', barcode: '2001202600058', name: 'Sample ready salted crisps', packSize: '6 x 25 g', category: 'snacks', pricePence: 199, ageRestriction: null, food: true, allergens: sampleAllergens([], ['milk']), storage: 'ambient', shopArea: 'front', icon: 'Popcorn' },
  { sku: 'sample-chocolate-milk-110g', barcode: '2001202600065', name: 'Sample milk chocolate bar', packSize: '110 g', category: 'snacks', pricePence: 150, ageRestriction: null, food: true, allergens: sampleAllergens(['milk', 'soya'], ['hazelnuts', 'almonds']), storage: 'ambient', shopArea: 'front', icon: 'Candy' },
  { sku: 'sample-biscuits-choc-digestive-300g', barcode: '2001202600072', name: 'Sample chocolate digestives', packSize: '300 g', category: 'snacks', pricePence: 140, ageRestriction: null, food: true, allergens: sampleAllergens(['wheat (gluten)', 'milk'], ['soya']), storage: 'ambient', shopArea: 'middle', icon: 'Cookie' },
  { sku: 'sample-cola-2l', barcode: '2001202600089', name: 'Sample cola', packSize: '2 L', category: 'slushies', pricePence: 220, ageRestriction: null, food: true, allergens: sampleAllergens([]), storage: 'ambient', shopArea: 'chilled', icon: 'CupSoda' },
  { sku: 'sample-water-still-6', barcode: '2001202600096', name: 'Sample still water', packSize: '6 x 500 ml', category: 'slushies', pricePence: 250, ageRestriction: null, food: true, allergens: sampleAllergens([]), storage: 'ambient', shopArea: 'middle', icon: 'GlassWater' },
  { sku: 'sample-orange-juice-1l', barcode: '2001202600102', name: 'Sample orange juice', packSize: '1 L', category: 'slushies', pricePence: 185, ageRestriction: null, food: true, allergens: sampleAllergens([]), storage: 'chilled', shopArea: 'chilled', icon: 'Citrus' },
  { sku: 'sample-washing-up-450ml', barcode: '2001202600119', name: 'Sample washing-up liquid', packSize: '450 ml', category: 'household', pricePence: 120, ageRestriction: null, food: false, storage: 'ambient', shopArea: 'household', icon: 'Droplets' },
  { sku: 'sample-toilet-roll-9', barcode: '2001202600126', name: 'Sample toilet roll', packSize: '9 rolls', category: 'household', pricePence: 499, ageRestriction: null, food: false, storage: 'ambient', shopArea: 'household', icon: 'Package', maxPerOrder: 3 },
  { sku: 'sample-cat-food-12', barcode: '2001202600133', name: 'Sample cat food pouches', packSize: '12 x 85 g', category: 'pets', pricePence: 499, ageRestriction: null, food: false, storage: 'ambient', shopArea: 'household', icon: 'Cat' },
  { sku: 'sample-dog-biscuits-1kg', barcode: '2001202600140', name: 'Sample dog biscuits', packSize: '1 kg', category: 'pets', pricePence: 349, ageRestriction: null, food: false, storage: 'ambient', shopArea: 'household', icon: 'Bone' },
  { sku: 'sample-basmati-rice-1kg', barcode: '2001202600157', name: 'Sample basmati rice', packSize: '1 kg', category: 'world-foods', pricePence: 249, ageRestriction: null, food: true, allergens: sampleAllergens([]), storage: 'ambient', shopArea: 'middle', icon: 'Soup' },
  { sku: 'sample-chopped-tomatoes-400g', barcode: '2001202600164', name: 'Sample chopped tomatoes', packSize: '400 g', category: 'world-foods', pricePence: 79, ageRestriction: null, food: true, allergens: sampleAllergens([]), storage: 'ambient', shopArea: 'middle', icon: 'Salad' },
  { sku: 'sample-paper-plates-20', barcode: '2001202600171', name: 'Sample paper plates', packSize: '20 pack', category: 'everyday-extras', pricePence: 199, ageRestriction: null, food: false, storage: 'ambient', shopArea: 'household', icon: 'PartyPopper' },
  { sku: 'sample-aa-batteries-4', barcode: '2001202600188', name: 'Sample AA batteries', packSize: '4 pack', category: 'everyday-extras', pricePence: 399, ageRestriction: null, food: false, storage: 'ambient', shopArea: 'front', icon: 'BatteryFull' },
  { sku: 'sample-lager-4x440', barcode: '2001202600195', name: 'Sample lager', packSize: '4 x 440 ml', category: 'off-licence', pricePence: 550, ageRestriction: 18, food: true, allergens: sampleAllergens(['barley (gluten)']), storage: 'chilled', shopArea: 'chilled', icon: 'Beer' },
  { sku: 'sample-red-wine-75cl', barcode: '2001202600201', name: 'Sample red wine', packSize: '75 cl', category: 'off-licence', pricePence: 749, ageRestriction: 18, food: true, allergens: sampleAllergens(['sulphites']), storage: 'ambient', shopArea: 'middle', icon: 'Wine' },
  { sku: 'sample-cider-4x500', barcode: '2001202600218', name: 'Sample apple cider', packSize: '4 x 500 ml', category: 'off-licence', pricePence: 600, ageRestriction: 18, food: true, allergens: sampleAllergens(['sulphites']), storage: 'chilled', shopArea: 'chilled', icon: 'Beer' },
];

export const fixtureCatalogue: CollectCatalogue = {
  version: 'sample-2026-12-09',
  fixture: true,
  priceListId: null,
  approvedBy: null,
  approvedAt: null,
  maxPriceAgeDays: 14,
  items: rows.map(r => ({
    brand: 'Sample',
    priceBasis: 'shelf',
    priceVerifiedAt: CHECKED,
    available: true,
    availabilityCheckedAt: CHECKED,
    maxPerOrder: 6,
    ...r,
  })),
};
