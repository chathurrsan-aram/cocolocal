// Collection slots: pure functions over the pickup config and opening hours.
// Every time is Europe/London. Slot ids are the slot start as an ISO instant.
import type { DayHours, PickupConfig, WeekHours } from '../../data/collect/config.ts';
import { addDays, clockLabel, dayLabel, londonDayKey, londonTime, minutesOf, weekdayOf } from './time.ts';

export type Slot = {
  /** ISO instant of the slot start; also the slot id. */
  start: string;
  end: string;
  /** London calendar day, "2026-12-09". */
  day: string;
  /** "5:30pm–6pm" */
  label: string;
  full: boolean;
};

export type SlotDay = { day: string; label: string; slots: Slot[]; closed?: boolean };

export type SlotOptions = {
  config: PickupConfig;
  hours: WeekHours;
  /** Licensed hours; only applied when the basket has alcohol. */
  alcoholHours?: WeekHours;
  hasAlcohol?: boolean;
  /** Orders already holding each slot (by slot start), for the optional cap. */
  taken?: Record<string, number>;
};

type Special = Record<string, DayHours | null> | undefined;

/** Hours on one UK date: a special day's hours when it has them, else the weekday's. */
export function hoursOn(day: string, hours: WeekHours, special?: Special): DayHours | null {
  if (special && Object.prototype.hasOwnProperty.call(special, day)) return special[day] ?? null;
  return hours[weekdayOf(day)] ?? null;
}

/** Every slot on a calendar day, ignoring lead time and capacity. */
export function daySlots(day: string, { config, hours, alcoholHours, hasAlcohol }: SlotOptions): Omit<Slot, 'full'>[] {
  if (config.closures.includes(day)) return [];
  if (config.firstDay && day < config.firstDay) return [];
  const open = hoursOn(day, hours, config.specialHours);
  if (!open) return [];
  let from = minutesOf(open.opens) + config.firstSlotAfterOpenMinutes;
  let until = minutesOf(open.closes);
  const latestStart = until - config.lastSlotBeforeCloseMinutes;
  if (hasAlcohol && alcoholHours) {
    const licensed = hoursOn(day, alcoholHours, config.specialHours);
    if (!licensed) return [];
    from = Math.max(from, minutesOf(licensed.opens));
    until = Math.min(until, minutesOf(licensed.closes));
  }
  const out: Omit<Slot, 'full'>[] = [];
  for (let m = from; m + config.slotMinutes <= until && m <= latestStart; m += config.slotMinutes) {
    const start = londonTime(day, hhmm(m));
    const end = londonTime(day, hhmm(m + config.slotMinutes));
    out.push({ start: start.toISOString(), end: end.toISOString(), day, label: `${clockLabel(start)}–${clockLabel(end)}` });
  }
  return out;
}

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Slots a customer can still choose: after the lead time, today plus `daysAhead` days. */
export function listSlots(now: Date, opts: SlotOptions): SlotDay[] {
  const { config, taken = {} } = opts;
  const cutoff = now.getTime() + config.leadMinutes * 60e3;
  const today = londonDayKey(now);
  const days: SlotDay[] = [];
  for (let i = 0; i <= config.daysAhead; i++) {
    const day = addDays(today, i);
    const all = daySlots(day, opts);
    const slots = all
      .filter(s => Date.parse(s.start) >= cutoff)
      .map(s => ({ ...s, full: config.ordersPerSlot != null && (taken[s.start] ?? 0) >= config.ordersPerSlot }));
    days.push({ day, label: dayLabel(day, now), slots, ...(all.length === 0 ? { closed: true } : {}) });
  }
  return days;
}

/** The slot with this start if a customer may book it right now (capacity aside), else null. */
export function findBookableSlot(start: string, now: Date, opts: SlotOptions): Omit<Slot, 'full'> | null {
  const t = Date.parse(String(start ?? ''));
  if (!Number.isFinite(t)) return null;
  for (const day of listSlots(now, { ...opts, taken: {} })) {
    const hit = day.slots.find(s => Date.parse(s.start) === t);
    if (hit) { const { full: _full, ...slot } = hit; void _full; return slot; }
  }
  return null;
}

/** The first slot a customer could pick, for the "next collection" line. */
export function nextSlot(now: Date, opts: SlotOptions): Slot | null {
  for (const day of listSlots(now, opts)) {
    const free = day.slots.find(s => !s.full);
    if (free) return free;
  }
  return null;
}

/** When a ready order stops being held (closing time on its collection day). */
export function holdUntil(day: string, hours: WeekHours, special?: Special) {
  const open = hoursOn(day, hours, special);
  return open ? londonTime(day, open.closes) : londonTime(addDays(day, 1), '00:00');
}

/** "Today, 5:30pm–6pm" / "Tomorrow, 7:30am–8am" / "Fri 11 Dec, …" */
export function slotSummary(slot: { day: string; label: string }, now: Date) {
  return `${dayLabel(slot.day, now)}, ${slot.label}`;
}
