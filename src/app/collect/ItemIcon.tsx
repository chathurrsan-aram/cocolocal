// Pack-photo stand-in: a category-coloured tile with the item's icon. Real pack photos
// (item.image) replace it once the shop has them; the demo catalogue has none.
import {
  Milk, Wheat, Egg, Popcorn, Candy, Cookie, CupSoda, GlassWater, Citrus, Droplets, Package, Cat, Bone, Soup, Salad,
  PartyPopper, BatteryFull, Beer, Wine, ShoppingBasket, type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  Milk, Wheat, Egg, Popcorn, Candy, Cookie, CupSoda, GlassWater, Citrus, Droplets, Package, Cat, Bone, Soup, Salad,
  PartyPopper, BatteryFull, Beer, Wine,
};

/** Short names for the category chips (the shop's own long titles stay on the main site). */
export const CATEGORY_SHORT: Record<string, string> = {
  groceries: 'Groceries', snacks: 'Snacks', slushies: 'Drinks', household: 'Household', pets: 'Pets',
  'world-foods': 'Cupboard', 'everyday-extras': 'Extras', 'off-licence': 'Beer & wine',
};

export function ItemIcon({ icon, category, size = 'md' }: { icon?: string; category: string; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = (icon && ICONS[icon]) || ShoppingBasket;
  const px = size === 'lg' ? 56 : size === 'sm' ? 22 : 34;
  return (
    <span className={`cc-icon cc-icon-${size}`} data-cat={category} aria-hidden="true">
      <Icon size={px} strokeWidth={1.75} />
    </span>
  );
}
