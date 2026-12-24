// Click & collect aisles, in the order customers see them. The main site's range sections
// (src/lib/shop.ts) are broader marketing copy; these follow how the shop's lines are filed.
import type { CategoryId } from '../../lib/collect/catalogue.ts';

export type CollectCategory = { id: CategoryId; title: string; short: string };

export const collectCategories: CollectCategory[] = [
  { id: 'soft-drinks', title: 'Soft drinks', short: 'Drinks' },
  { id: 'energy', title: 'Energy & sports drinks', short: 'Energy' },
  { id: 'chocolate', title: 'Chocolate', short: 'Chocolate' },
  { id: 'sweets', title: 'Sweets, gum & mints', short: 'Sweets' },
  { id: 'crisps', title: 'Crisps & snacks', short: 'Crisps' },
  { id: 'biscuits', title: 'Biscuits & cakes', short: 'Biscuits' },
  { id: 'chilled', title: 'Milk & chilled', short: 'Chilled' },
  { id: 'frozen', title: 'Ice cream & frozen', short: 'Frozen' },
  { id: 'groceries', title: 'Cupboard & breakfast', short: 'Cupboard' },
  { id: 'beer-cider', title: 'Beer & cider', short: 'Beer & cider' },
  { id: 'wine', title: 'Wine & fizz', short: 'Wine' },
  { id: 'spirits', title: 'Spirits', short: 'Spirits' },
  { id: 'cans-cocktails', title: 'Cans & cocktails', short: 'Cocktails' },
  { id: 'household', title: 'Household', short: 'Household' },
  { id: 'health', title: 'Health & beauty', short: 'Health' },
  { id: 'pets', title: 'Pets', short: 'Pets' },
  { id: 'vapes', title: 'Vapes (18+)', short: 'Vapes' },
  // The sample catalogue's groups.
  { id: 'snacks', title: 'Snacks', short: 'Snacks' },
  { id: 'slushies', title: 'Drinks', short: 'Drinks' },
  { id: 'world-foods', title: 'Cupboard', short: 'Cupboard' },
  { id: 'everyday-extras', title: 'Extras', short: 'Extras' },
  { id: 'off-licence', title: 'Beer & wine', short: 'Beer & wine' },
];

export const categoryShort = Object.fromEntries(collectCategories.map(c => [c.id, c.short])) as Record<string, string>;
