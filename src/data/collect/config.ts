// Click & collect pickup rules.
//
// TEST VALUES from the 5 Dec 2026 brief (decision D3a is still open), except where the
// owner has decided:
//   - no cap on orders per slot (8 Dec 2026): ordersPerSlot stays null; set a number to cap
//   - licensed alcohol hours = opening hours (9 Dec 2026): alcoholHours copies shop.hours
// Opening hours always come from src/lib/shop.ts. Nothing here comes from the Deliveroo setup.
import { shop } from '../../lib/shop.ts';

export type DayHours = { opens: string; closes: string }; // "HH:MM", Europe/London
/** Indexed by JavaScript weekday: 0 = Sunday … 6 = Saturday. null = closed all day. */
export type WeekHours = (DayHours | null)[];

export const pickup = {
  timeZone: 'Europe/London',
  slotMinutes: 30,
  /** Places per slot. null = unlimited (owner, 8 Dec 2026). */
  ordersPerSlot: null as number | null,
  /** Orders must be sent at least this long before the slot starts. */
  leadMinutes: 60,
  firstSlotAfterOpenMinutes: 30,
  lastSlotBeforeCloseMinutes: 30,
  /** A ready order is held until the shop closes on the collection day. */
  holdUntil: 'closing-same-day' as const,
  /** Today plus this many days. */
  daysAhead: 2,
  maxLines: 30,
  maxQtyPerLine: 6,
  /** ISO dates (YYYY-MM-DD, UK) with no collections, e.g. "2026-12-25". */
  closures: [] as string[],
  /** Days with different hours (UK dates): see launchCalendar. */
  specialHours: {} as Record<string, DayHours | null>,
  /** No collections before this UK date (null: no limit). */
  firstDay: null as string | null,
  /** Added to every order once, card or in the shop (owner, 24 Dec 2026: about 30p). COLLECT_FEE_PENCE overrides it. */
  collectionFeePence: 30,
  /**
   * Card payment for baskets with vapes (owner, 24 Dec 2026), with the same 18+ confirmation and
   * Challenge 25 at collection as alcohol. E-cigarettes are on Stripe's restricted list: if Stripe
   * objects, COLLECT_VAPES_BY_CARD=0 makes those baskets pay in the shop without a code change.
   */
  vapesByCard: true,
};

export type PickupConfig = typeof pickup;

/**
 * The real calendar, applied by the live site (runtime.ts); tests use the plain rules above.
 * Owner, 24 Dec 2026: 9am to 9pm on Christmas Day, Boxing Day, New Year's Eve and New Year's
 * Day (licensed hours follow), and click & collect starts on the 27th.
 */
export const launchCalendar: Pick<PickupConfig, 'specialHours' | 'firstDay'> & { publicFrom: string } = {
  specialHours: {
    '2026-12-25': { opens: '09:00', closes: '21:00' },
    '2026-12-26': { opens: '09:00', closes: '21:00' },
    '2026-12-31': { opens: '09:00', closes: '21:00' },
    '2027-01-01': { opens: '09:00', closes: '21:00' },
  },
  firstDay: '2026-12-27',
  /**
   * Customers can order from 9am UK time (GMT in December) on Sunday 27 December. Until then the
   * live shop opens only for signed-in staff, so the owner can place one real order first (owner,
   * 24 Dec 2026: no test mode, "just the real thing"). COLLECT_PUBLIC_FROM overrides it: an ISO
   * time, or "now". The website's Click & collect buttons appear at the same moment.
   */
  publicFrom: '2026-12-27T09:00:00Z',
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function weekHoursFrom(hours: { schema: string[]; opens: string; closes: string }[]): WeekHours {
  return WEEKDAYS.map(day => {
    const row = hours.find(h => h.schema.includes(day));
    return row ? { opens: row.opens, closes: row.closes } : null;
  });
}

/** Opening hours by weekday, from the site's shop details. */
export const openingHours: WeekHours = weekHoursFrom(shop.hours);

/**
 * Hours alcohol may be picked and handed over (Licensing Act 2003 s190: the sale happens where
 * the alcohol is appropriated to the order). Owner, 9 Dec 2026: same as opening hours.
 * Keep this separate so a licence change only needs editing here.
 */
export const alcoholHours: WeekHours = weekHoursFrom(shop.hours);
