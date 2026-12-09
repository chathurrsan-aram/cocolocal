// Europe/London calendar maths for collection slots. No I/O, no dependencies:
// works the same on the server, in the browser and under `node --test`.
const ZONE = 'Europe/London';

const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
});
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export type LondonFields = { y: number; m: number; d: number; h: number; min: number; s: number; weekday: number };

export function londonFields(date: Date): LondonFields {
  const p = Object.fromEntries(parts.formatToParts(date).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second, weekday: WEEKDAY[p.weekday] };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-12-09" for the London calendar day of this instant. */
export function londonDayKey(date: Date) {
  const f = londonFields(date);
  return `${f.y}-${pad(f.m)}-${pad(f.d)}`;
}

/** Milliseconds London is ahead of UTC at this instant (0 in winter, 1 hour in summer). */
function offsetAt(ms: number) {
  const f = londonFields(new Date(ms));
  return Date.UTC(f.y, f.m - 1, f.d, f.h, f.min, f.s) - Math.floor(ms / 1000) * 1000;
}

/** The instant of a London wall-clock time on a London calendar day ("2026-03-29", "07:30"). */
export function londonTime(dayKey: string, hhmm: string) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const first = guess - offsetAt(guess);
  const second = guess - offsetAt(first);
  return new Date(second);
}

/** Add whole calendar days to a day key (DST-proof: works on the calendar, not on hours). */
export function addDays(dayKey: string, days: number) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 0 = Sunday … 6 = Saturday for a day key. */
export function weekdayOf(dayKey: string) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function minutesOf(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** "7:30am", "12pm", "5:05pm" in London time. */
export function clockLabel(date: Date) {
  const f = londonFields(date);
  const suffix = f.h < 12 ? 'am' : 'pm';
  const h12 = f.h % 12 === 0 ? 12 : f.h % 12;
  return f.min === 0 ? `${h12}${suffix}` : `${h12}:${pad(f.min)}${suffix}`;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today", "Tomorrow" or "Fri 11 Dec", relative to `now` in London. */
export function dayLabel(dayKey: string, now: Date) {
  const today = londonDayKey(now);
  if (dayKey === today) return 'Today';
  if (dayKey === addDays(today, 1)) return 'Tomorrow';
  const [, m, d] = dayKey.split('-').map(Number);
  return `${DAY_NAMES[weekdayOf(dayKey)]} ${d} ${MONTHS[m - 1]}`;
}

/** "Wednesday 9 December" — for emails, where "today" can be read days later. */
export function longDayLabel(dayKey: string) {
  const [, m, d] = dayKey.split('-').map(Number);
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1];
  return `${LONG_DAY_NAMES[weekdayOf(dayKey)]} ${d} ${month}`;
}
