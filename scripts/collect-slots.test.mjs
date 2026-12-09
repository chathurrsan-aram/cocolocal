import test from 'node:test';
import assert from 'node:assert/strict';
import { pickup, openingHours, alcoholHours, weekHoursFrom } from '../src/data/collect/config.ts';
import { listSlots, daySlots, findBookableSlot, nextSlot, holdUntil } from '../src/lib/collect/slots.ts';
import { londonTime, dayLabel, clockLabel, londonDayKey } from '../src/lib/collect/time.ts';

const opts = (over = {}) => ({ hours: openingHours, alcoholHours, ...over, config: { ...pickup, ...(over.config ?? {}) } });

test('opening hours come from the site details (Mon–Thu 7–10, Fri–Sat 7–11, Sun 8:30–9)', () => {
  assert.deepEqual(openingHours[1], { opens: '07:00', closes: '22:00' });
  assert.deepEqual(openingHours[5], { opens: '07:00', closes: '23:00' });
  assert.deepEqual(openingHours[0], { opens: '08:30', closes: '21:00' });
  assert.deepEqual(alcoholHours, openingHours, 'licensed hours = opening hours (owner, 9 Dec 2026)');
});

test('a weekday has 30-minute slots from 30 min after opening to the last one ending at closing', () => {
  const slots = daySlots('2026-12-09', opts()); // Wednesday
  assert.equal(slots[0].label, '7:30am–8am');
  assert.equal(slots.at(-1).label, '9:30pm–10pm');
  assert.equal(slots.length, 29);
  assert.equal(slots[0].start, '2026-12-09T07:30:00.000Z'); // GMT in winter
});

test('Friday runs to 11pm and Sunday starts later and closes earlier', () => {
  assert.equal(daySlots('2026-12-11', opts()).at(-1).label, '10:30pm–11pm');
  const sunday = daySlots('2026-12-13', opts());
  assert.equal(sunday[0].label, '9am–9:30am');
  assert.equal(sunday.at(-1).label, '8:30pm–9pm');
});

test('the lead time hides slots that start within the next hour', () => {
  const now = londonTime('2026-12-09', '10:10');
  const [today] = listSlots(now, opts());
  assert.equal(today.label, 'Today');
  assert.equal(today.slots[0].label, '11:30am–12pm');
  assert(today.slots.every(s => Date.parse(s.start) >= now.getTime() + 60 * 60e3));
});

test('after the last slot today, today is empty and tomorrow still offers slots', () => {
  const now = londonTime('2026-12-09', '21:31');
  const days = listSlots(now, opts());
  assert.equal(days.length, 3, 'today plus two days ahead');
  assert.equal(days[0].slots.length, 0);
  assert.equal(days[1].label, 'Tomorrow');
  assert.equal(days[1].slots[0].label, '7:30am–8am');
  assert.equal(nextSlot(now, opts()).day, '2026-12-10');
});

test('spring clock change (29 Mar 2026): BST slots map to the right instants', () => {
  const saturday = daySlots('2026-03-28', opts());
  assert.equal(saturday[0].start, '2026-03-28T07:30:00.000Z'); // GMT
  const sunday = daySlots('2026-03-29', opts());
  assert.equal(sunday[0].label, '9am–9:30am');
  assert.equal(sunday[0].start, '2026-03-29T08:00:00.000Z'); // 09:00 BST
  assert.equal(sunday.at(-1).end, '2026-03-29T20:00:00.000Z'); // 21:00 BST
  assert.equal(sunday.length, 24);
});

test('autumn clock change (25 Oct 2026): GMT slots map to the right instants', () => {
  const saturday = daySlots('2026-10-24', opts());
  assert.equal(saturday[0].start, '2026-10-24T06:30:00.000Z'); // 07:30 BST
  const sunday = daySlots('2026-10-25', opts());
  assert.equal(sunday[0].start, '2026-10-25T09:00:00.000Z'); // 09:00 GMT
  assert.equal(sunday.length, 24, 'the extra hour at night does not add slots');
  // Every slot is exactly 30 minutes long on both change days.
  for (const s of [...daySlots('2026-03-29', opts()), ...sunday]) assert.equal(Date.parse(s.end) - Date.parse(s.start), 30 * 60e3);
});

test('listing across the clock change keeps calendar days (no skipped or doubled day)', () => {
  const now = londonTime('2026-10-24', '20:00');
  assert.deepEqual(listSlots(now, opts()).map(d => d.day), ['2026-10-24', '2026-10-25', '2026-10-26']);
});

test('closure dates have no slots and are marked closed', () => {
  const days = listSlots(londonTime('2026-12-24', '06:00'), opts({ config: { closures: ['2026-12-25'] } }));
  assert.equal(days[1].day, '2026-12-25');
  assert.equal(days[1].closed, true);
  assert.equal(days[1].slots.length, 0);
});

test('alcohol baskets only see slots inside licensed hours', () => {
  const restricted = weekHoursFrom([{ schema: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], opens: '10:00', closes: '22:00' }]);
  const plain = daySlots('2026-12-09', opts({ alcoholHours: restricted }));
  const alcohol = daySlots('2026-12-09', opts({ alcoholHours: restricted, hasAlcohol: true }));
  assert.equal(plain[0].label, '7:30am–8am');
  assert.equal(alcohol[0].label, '10am–10:30am');
  // With today's licence (= opening hours) nothing is hidden.
  assert.equal(daySlots('2026-12-09', opts({ hasAlcohol: true })).length, plain.length);
});

test('findBookableSlot accepts only real, future, bookable slot starts', () => {
  const now = londonTime('2026-12-09', '10:10');
  assert.equal(findBookableSlot('2026-12-09T11:30:00.000Z', now, opts()).label, '11:30am–12pm');
  assert.equal(findBookableSlot('2026-12-09T10:30:00.000Z', now, opts()), null, 'inside the lead time');
  assert.equal(findBookableSlot('2026-12-09T11:40:00.000Z', now, opts()), null, 'not a slot boundary');
  assert.equal(findBookableSlot('2026-12-09T23:00:00.000Z', now, opts()), null, 'after closing');
  assert.equal(findBookableSlot('2026-12-20T11:30:00.000Z', now, opts()), null, 'beyond days ahead');
  assert.equal(findBookableSlot('nonsense', now, opts()), null);
});

test('an optional cap marks slots full (no cap by default)', () => {
  const now = londonTime('2026-12-09', '06:00');
  const first = '2026-12-09T07:30:00.000Z';
  assert.equal(listSlots(now, opts({ taken: { [first]: 99 } }))[0].slots[0].full, false);
  assert.equal(listSlots(now, opts({ config: { ordersPerSlot: 2 }, taken: { [first]: 2 } }))[0].slots[0].full, true);
});

test('hold time is closing time on the collection day; labels read naturally', () => {
  assert.equal(holdUntil('2026-12-09', openingHours).toISOString(), '2026-12-09T22:00:00.000Z');
  assert.equal(holdUntil('2026-07-04', openingHours).toISOString(), '2026-07-04T22:00:00.000Z'); // 23:00 BST
  const now = londonTime('2026-12-09', '12:00');
  assert.equal(dayLabel('2026-12-09', now), 'Today');
  assert.equal(dayLabel('2026-12-10', now), 'Tomorrow');
  assert.equal(dayLabel('2026-12-11', now), 'Fri 11 Dec');
  assert.equal(clockLabel(new Date('2026-12-09T12:00:00Z')), '12pm');
  assert.equal(londonDayKey(new Date('2026-06-30T23:30:00Z')), '2026-07-01');
});
