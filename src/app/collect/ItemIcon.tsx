// Pack-photo stand-in: a category-coloured tile with the item's icon. Real pack photos
// (item.image) replace it once the shop has them; the demo catalogue has none.
import {
  Milk, Wheat, Egg, Popcorn, Candy, Cookie, CupSoda, GlassWater, Citrus, Droplets, Package, Cat, Bone, Soup, Salad,
  PartyPopper, BatteryFull, Beer, Wine, ShoppingBasket, type LucideIcon,
} from 'lucide-react';
import { categoryShort } from '../../data/collect/categories';

const ICONS: Record<string, LucideIcon> = {
  Milk, Wheat, Egg, Popcorn, Candy, Cookie, CupSoda, GlassWater, Citrus, Droplets, Package, Cat, Bone, Soup, Salad,
  PartyPopper, BatteryFull, Beer, Wine,
};

/** Short names for the category chips. */
export const CATEGORY_SHORT: Record<string, string> = categoryShort;

export function ItemIcon({ icon, category, size = 'md' }: { icon?: string; category: string; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = (icon && ICONS[icon]) || ShoppingBasket;
  const px = size === 'lg' ? 56 : size === 'sm' ? 22 : 34;
  return (
    <span className={`cc-icon cc-icon-${size}`} data-cat={category} aria-hidden="true">
      <Icon size={px} strokeWidth={1.75} />
    </span>
  );
}

type Pictured = { image?: string; icon?: string; category: string };

/** The pack photo when there is one, otherwise the icon tile. Photos load lazily. */
export function ItemPicture({ item, size = 'md' }: { item: Pictured; size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  if (!item.image) return <ItemIcon icon={item.icon} category={item.category} size={size === 'xs' ? 'sm' : size} />;
  const px = size === 'lg' ? 260 : size === 'md' ? 200 : size === 'sm' ? 88 : 64;
  return (
    <span className={`cc-pic cc-pic-${size}`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={item.image} alt="" width={px} height={px} loading={size === 'lg' ? 'eager' : 'lazy'} decoding="async" />
    </span>
  );
}
