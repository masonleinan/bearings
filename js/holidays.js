// Holidays: worked out on this device from their rules, so they're there for every year,
// offline, and nothing is fetched. A holiday is a label on its day, never an event, so it
// doesn't block scheduling. Four kinds: US federal holidays (with the weekday they're
// observed on when they fall on a weekend), common observances, Christian holidays, and
// school breaks, which follow no rule: the user types those in Settings, and they're kept in the
// encrypted settings.

import { toKey, fromKey } from './dates.js';

// In this order on a day: one-day holidays first, then school breaks, which run for days and
// would otherwise push the day's own holiday out of a narrow label.
export const HOLIDAY_KINDS = [
  { key: 'federal', title: 'US holidays' },
  { key: 'christian', title: 'Christian holidays' },
  { key: 'observance', title: 'Observances' },
  { key: 'school', title: 'School breaks' },
];
const ORDER = Object.fromEntries(HOLIDAY_KINDS.map((k, i) => [k.key, i]));

/* ---------- School breaks ---------- */

export const SCHOOL_LIMITS = { lines: 200, name: 60, days: 200 };
const pad = (n) => String(n).padStart(2, '0');

// A real date as YYYY-MM-DD, or '' ("2026-02-30" isn't one).
function realDate(y, m, d) {
  const x = new Date(y, m - 1, d);
  return y >= 2000 && y <= 2100 && x.getMonth() === m - 1 && x.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : '';
}
const DATE = '(\\d{4})-(\\d{1,2})-(\\d{1,2})|(\\d{1,2})/(\\d{1,2})/(\\d{4})';
const LINE = new RegExp(`^(?:${DATE})(?:\\s*(?:to|through|thru|until|till|->|\u2192|-|\u2013|\u2014)\\s*(?:${DATE}))?(?!\\d)[\\s,:;\u2013\u2014-]*(.*)$`, 'i');
// Signs of a range that wasn't read, so it isn't saved as one day: another full date, or a range
// word, left in the name; and for a single day, an end without its year ("thru 1/4", "- 27",
// "- Jan 4"). Names like "1/2 day", "Patriot Day 9/11" and "2 hour delay" are fine.
const LEFTOVER = /^(?:to|through|thru|until|till)\b|^[&>\u2192]|\d{4}-\d{1,2}-\d|\d{1,2}\/\d{1,2}\/\d{4}/i;
const LONE_END = /(?:^|(?:\b(?:to|through|thru|until|till|and)|[&>\u2192\u2013\u2014-])\s*)\d{1,2}\/\d{1,2}(?!\d)(?![\s-]*day\b)/i;
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const SHORT_END = new RegExp(`^(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}/\\d{1,2}/\\d{4})\\s*[-\u2013\u2014]\\s*(?:${MONTH}\\.?\\s+\\d{1,2}(?!\\d)|\\d{1,2}(?![\\d/-])(?!st|nd|rd|th)(?!\\s*(?:hours?|hrs?|days?|weeks?|months?|minutes?|mins?)\\b))`, 'i');
const dateOf = (m, i) => (m[i] ? realDate(+m[i], +m[i + 1], +m[i + 2]) : m[i + 3] ? realDate(+m[i + 5], +m[i + 3], +m[i + 4]) : '');
const daysIn = (from, to) => Math.round((fromKey(to) - fromKey(from)) / 86400000) + 1;
const goodBreak = (b) => Array.isArray(b) && b.length === 3 && b.every((x) => typeof x === 'string')
  && [b[0], b[1]].every((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && realDate(...k.split('-').map(Number)) === k)
  && b[0] <= b[1] && daysIn(b[0], b[1]) <= SCHOOL_LIMITS.days && !!b[2].trim();

// What's typed in Settings, one break a line: "2026-12-19 to 2027-01-03 Winter break", or one
// date for a single day. -> { days: [[from, to, name]], error }, in date order.
export function parseSchoolDays(text) {
  const days = [];
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (lines.length > SCHOOL_LIMITS.lines) return { days: [], error: `That's more than ${SCHOOL_LIMITS.lines} lines. Leave out the older ones.` };
  for (const l of lines) {
    const bad = (why) => ({ days: [], error: `"${l.length > 40 ? `${l.slice(0, 40)}...` : l}": ${why}` });
    const m = LINE.exec(l);
    if (!m) return bad('start the line with a date, like 2026-12-24.');
    const from = dateOf(m, 1);
    const two = !!(m[7] || m[10]);
    const to = two ? dateOf(m, 7) : from;
    if (!from || !to) return bad("that date doesn't exist.");
    if (to < from) return bad('it ends before it starts.');
    if (daysIn(from, to) > SCHOOL_LIMITS.days) return bad(`that's longer than ${SCHOOL_LIMITS.days} days. Check the year.`);
    const name = m[13].trim();
    if (!name) return bad('add a name after the date.');
    if (LEFTOVER.test(name) || (!two && (LONE_END.test(name) || SHORT_END.test(l)))) return bad('write both dates in full, with "to" between them.');
    if (name.length > SCHOOL_LIMITS.name) return bad(`keep the name under ${SCHOOL_LIMITS.name} letters.`);
    days.push([from, to, name]);
  }
  return { days: byDay(days), error: '' };
}
const byDay = (days) => days.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

// What the form saves: was is what it opened with, typed what it says, now what's saved by then. What was
// added or taken out in the form goes on top of that, so a line added on another device stays.
export function breaksOnTop(was, typed, now) {
  const has = (list, day) => list.some((x) => x.join() === day.join());
  const kept = goodBreaks(now).filter((x) => has(typed, x) || !has(goodBreaks(was), x));
  return byDay([...kept, ...typed.filter((x) => !has(goodBreaks(was), x) && !has(kept, x))]);
}
export const schoolDaysText = (days) => goodBreaks(days).map(([a, b, name]) => `${a}${b === a ? '' : ` to ${b}`} ${name}`).join('\n');
export const goodBreaks = (days) => (Array.isArray(days) ? days.filter(goodBreak) : []);

// The breaks to show, from the encrypted settings. app.js passes them in before each redraw, and
// none while Bearings is locked.
let given = null;
let school = [];
export function useSchoolDays(days) {
  if ((days || null) === given) return;
  given = days || null;
  school = goodBreaks(days);
  cache.clear();
}

const key = (y, m, d) => toKey(new Date(y, m - 1, d));
const shift = (k, n) => { const d = fromKey(k); d.setDate(d.getDate() + n); return toKey(d); };

// The nth given weekday of a month (n = -1 for the last). weekday: 0 Sunday ... 6 Saturday.
export function nthWeekday(y, m, weekday, n) {
  if (n > 0) {
    const first = new Date(y, m - 1, 1).getDay();
    return key(y, m, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(y, m, 0);
  return key(y, m, lastDay.getDate() - ((lastDay.getDay() - weekday + 7) % 7));
}

// Western Easter (the Gregorian computus, anonymous algorithm).
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return key(y, month, day);
}

// A fixed-date federal holiday on a Saturday is observed the Friday before; on a Sunday,
// the Monday after.
function observed(k) {
  const wd = fromKey(k).getDay();
  return wd === 6 ? shift(k, -1) : wd === 0 ? shift(k, 1) : null;
}

function rulesFor(y) {
  const out = [];
  const add = (date, name, kind) => out.push({ date, name, kind });
  const fixed = (m, d, name) => {
    const k = key(y, m, d);
    add(k, name, 'federal');
    const o = observed(k);
    if (o) add(o, `${name} (observed)`, 'federal');
  };
  fixed(1, 1, "New Year's Day");
  add(nthWeekday(y, 1, 1, 3), 'Martin Luther King Jr. Day', 'federal');
  add(nthWeekday(y, 2, 1, 3), "Presidents' Day", 'federal');
  add(nthWeekday(y, 5, 1, -1), 'Memorial Day', 'federal');
  fixed(6, 19, 'Juneteenth');
  fixed(7, 4, 'Independence Day');
  add(nthWeekday(y, 9, 1, 1), 'Labor Day', 'federal');
  add(nthWeekday(y, 10, 1, 2), 'Columbus Day', 'federal');
  fixed(11, 11, 'Veterans Day');
  add(nthWeekday(y, 11, 4, 4), 'Thanksgiving', 'federal');
  fixed(12, 25, 'Christmas Day');

  add(key(y, 2, 14), "Valentine's Day", 'observance');
  add(key(y, 3, 17), "St. Patrick's Day", 'observance');
  add(nthWeekday(y, 3, 0, 2), 'Daylight saving starts, clocks forward', 'observance');
  add(nthWeekday(y, 5, 0, 2), "Mother's Day", 'observance');
  add(nthWeekday(y, 6, 0, 3), "Father's Day", 'observance');
  add(key(y, 10, 31), 'Halloween', 'observance');
  add(nthWeekday(y, 11, 0, 1), 'Daylight saving ends, clocks back', 'observance');
  add(key(y, 12, 31), "New Year's Eve", 'observance');

  const e = easter(y);
  add(shift(e, -46), 'Ash Wednesday', 'christian');
  add(shift(e, -7), 'Palm Sunday', 'christian');
  add(shift(e, -2), 'Good Friday', 'christian');
  add(e, 'Easter', 'christian');
  add(key(y, 12, 24), 'Christmas Eve', 'christian');
  return out;
}

function schoolDays(y) {
  const out = [];
  for (const [from, to, name] of school) {
    if (to < `${y}-01-01` || from > `${y}-12-31`) continue;
    for (let k = from; k <= to; k = shift(k, 1)) out.push({ date: k, name, kind: 'school' });
  }
  return out;
}

// Everything by date. A year's rules can land a day in the next or previous year (New Year's
// Day on a Saturday is observed Dec 31), so each year is built from its neighbors too.
const cache = new Map();
function forYear(y) {
  if (!cache.has(y)) {
    const all = [...rulesFor(y - 1), ...rulesFor(y), ...rulesFor(y + 1), ...schoolDays(y)]
      .filter((h) => h.date.startsWith(`${y}-`));
    const byDate = new Map();
    for (const h of all) {
      const list = byDate.get(h.date) || [];
      if (!list.some((x) => x.name === h.name)) list.push(h);
      byDate.set(h.date, list);
    }
    for (const list of byDate.values()) list.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
    cache.set(y, byDate);
  }
  return cache.get(y);
}

// The holidays on one day, federal first and school breaks last: [{ date, name, kind }].
export const holidaysOn = (date) => forYear(Number(date.slice(0, 4))).get(date) || [];

// One line for a day: "Labor Day · School closed". Empty when there's none.
export const holidayLine = (date) => holidaysOn(date).map((h) => h.name).join(' · ');
