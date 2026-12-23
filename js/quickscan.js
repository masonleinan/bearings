// Quick add, first half: finds everything in a line that could be a day, time, length, repeat or
// category. It doesn't decide what counts; quick.js does that from where each part stands.
//
// scan() returns the line as a list of tokens:
//   { t: 'w' } a word, 'g' a small joining word such as "at" or "on", 'p' punctuation
//   { t: 'cat', ids }                       #work
//   { t: 'date', c: [days it could be] }    Friday, Jan 6, in 3 days
//   { t: 'time', from, to }                 3pm, at 3, 9-5 (see clock() for what from and to hold)
//   { t: 'part', part }                     morning, at night
//   { t: 'length', min }                    45 min, for an hour and a half
//   { t: 'repeat', rule, first }            every Friday, MWF, monthly on the 1st
//   { t: 'span', n, unit }                  for 6 weeks (only after a repeat)
// Marks on a part: weak = could be something else, so it's only offered; led = has its own "in" or "at".

import { addDays, weekday, startOfWeek, diffDays, toKey, fromKey, pad } from './dates.js';
import { addUnits } from './repeat.js';
import { easter, nthWeekday } from './holidays.js';
import { DAYS, MONTHS, TOMORROW, TYPOS, NAMES, TITLES, nameDay, VERSES, COUNTED, SUBJECTS, SHORTHAND, ORDINAL_OF, EVENT_WORDS, ACTIVITIES, VERBS, CONNECTORS, NUMBERS, CLUES, NOT_DOING, goesOn, closeDays, slips } from './quickwords.js';

const DAY = '(?:sunday|sun|monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)';
const DAYS_PL = '(?:sun|mon|tues|wednes|thurs|fri|satur)days';
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const MER = '(?:a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)';
const WORDNUM = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const TENS = '(?:five|ten|fifteen|twenty(?:[\\s-]five)?|thirty(?:[\\s-]five)?|forty(?:[\\s-]five)?|fifty(?:[\\s-]five)?)';
const SPOKEN = `${WORDNUM}[\\s-]+(?:oh[\\s-]+five|${TENS})(?!\\s*(?:min|sec|hour|dollar))`; // three thirty
const HOUR = `(?:${WORDNUM}|\\d{1,2}|noon|midnight)`;
// Quarter to nine, ten past four. "Ten to four" is a stretch of time unless "at" comes first.
const PAST = `(?:(?:(?:a\\s+)?quarter|half)\\s+(?:past|after|to|till|til)\\s+${HOUR}|(?:five|ten|twenty(?:[\\s-]five)?)\\s+(?:minutes?\\s+)?(?:past|after)\\s+${HOUR}|(?:twenty(?:[\\s-]five)?|(?:five|ten|twenty(?:[\\s-]five)?)\\s+minutes?|(?<=\\bat\\s)(?:five|ten))\\s+to\\s+${HOUR})`;
const CLOCK = `(?:(?:${PAST}|${SPOKEN}|\\d{1,2}[:.]\\d{2}|\\d{1,4}|${WORDNUM})\\s*${MER}|\\d{1,2}(?::\\d{2})?[ap]|(?:12\\s+|high\\s+)?(?:noon|midday|midnight))(?:-?ish)?`;
const SIDE = `(?:${CLOCK}|${PAST}|${SPOKEN}|\\d{1,2}[:.]\\d{2}|\\d{1,4}|${WORDNUM})`;
const NTH = '\\d{1,2}(?:st|nd|rd|th)';
const WHICH = '(?:first|second|third|fourth|last|1st|2nd|3rd|4th)';
const PARTS = '(?:morning|afternoon|evening|night)';
const WORKDAY = '(?:work\\s?day|business\\s+day|school\\s+day)';
const COUNT = `(?:\\d{1,3}|an?|sixty|ninety|${TENS}|${WORDNUM}|a\\s+couple(?:\\s+of)?|a\\s+few)`;
const UNIT = '(?:day|week|wk|month|mo|year|yr)s?';
const EVERY = '(?:(?:once\\s+)?(?:every|each))';
const AND = '(?:\\s*(?:,|&|/|\\band\\b|\\+)\\s*(?:and\\s+)?|\\s+)';
const LIST = `${DAY}(?:${AND}${DAY})+`;
const SPAN = `${DAY}\\s*(?:-|to|thru|through)\\s*${DAY}`;
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
const ORDWORD = `(?:(?:twenty|thirty)[\\s-](?:${ORDINALS.slice(0, 9).join('|')})|thirtieth|${[...ORDINALS].reverse().join('|')})`;
const YEAR = '(?:,?\\s+(20\\d\\d))?(?!\\.?\\s*\\d)'; // after a month
// Before and after a length: "for 45 min", "2 hour long meeting", "an hour of reading"
const FOR = '(?:(?:for|takes|taking|lasts|lasting)\\s+)?';
const LONG = '(?:[\\s-]long(?!\\s+\\p{L}+ing\\s+to)|\\s+of(?=\\s+\\p{L}))?';
// "2 days before the flight", but "in 2 days before 5pm" and "in 3 days after lunch"
const AHEAD_OF = /^\s+(before|after)(?![\p{L}])(?!\s+(?:\d|(?:noon|midnight|lunch|breakfast|dinner|school|work|class)(?![\p{L}])))/iu;
const HOLIDAY = "(?:(?:christmas|xmas)\\s+eve|(?:christmas|xmas)(?:\\s+day)?|new\\s+year'?s?'?\\s+eve|nye|new\\s+year'?s?'?(?:\\s+day)?|halloween|valentine'?s?'?(?:\\s+day)?|thanksgiving(?:\\s+day)?|easter|(?:4th|fourth)\\s+of\\s+july|july\\s+fourth|independence\\s+day|mother'?s'?\\s+day|father'?s'?\\s+day|labou?r\\s+day|boxing\\s+day|cinco\\s+de\\s+mayo|memorial\\s+day|mlk\\s+day|president'?s'?\\s+day|columbus\\s+day|veteran'?s'?\\s+day|juneteenth|st\\.?\\s+patrick'?s?(?:\\s+day)?)";

// A part ends at the end of a word: not before a letter, "'s" (Friday's notes), or a dash or point
// with more after it (3-5, 12:30, 3-ring).
const END = "(?![\\p{L}\\p{N}%])(?!'s(?![\\p{L}]))(?![-/:.]\\d)(?!-\\p{L})";
const at = (body) => new RegExp(`(?:${body})${END}`, 'iuy');
const START = /[\s([,;~@"'-]/;
const CLOCK_NEXT = new RegExp(`^\\s*(?:at\\s+|@\\s*|,\\s*)?(?:${CLOCK}|\\d{1,2}:\\d{2})(?![\\p{L}\\p{N}%])(?!:\\d)(?!-\\p{L})`, 'iu'); // also the start of 9:30AM-10:45AM
const CLOCK_BESIDE = /^\s+(?:at\s+)?\d{1,2}(?::\d\d)?\s*[ap]\.?m\b/i; // a time that can't be anything else
const HAS_UNIT = /^\s*(-?(h|hrs?|hours?|m|mins?|minutes?|p|[ap]\.?m)(?![\p{L}])|(-|to)\s*\d{1,2}(:\d\d|\s*[ap]\.?m))/iu; // the 1 in "6 Jan 1 hr"
const timeNext = (s) => CLOCK_NEXT.test(s);

export const low = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const dayOf = (s) => DAYS[low(s)] ?? DAYS[low(s).replace(/s$/, '')];
const TEN = { ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const spokenNumber = (t) => {
  const [a, b] = t.replace(/^oh[\s-]+/, '').split(/[\s-]+/);
  return a in TEN ? TEN[a] + (b === 'five' ? 5 : 0) : a === 'five' ? 5 : null;
};
const count = (s) => {
  const t = low(s);
  if (/^\d+$/.test(t)) return Number(t);
  if (/^an?$/.test(t)) return 1;
  if (/couple/.test(t)) return 2;
  if (/few/.test(t)) return 3;
  return NUMBERS[t] ?? spokenNumber(t);
};
const unitOf = (s) => ({ d: 'day', w: 'week', m: 'month', y: 'year' })[s[0].toLowerCase()];
const nthOf = (s) => {
  const t = low(s);
  if (/^\d/.test(t)) return parseInt(t, 10);
  if (t === 'thirtieth') return 30;
  const [a, b] = t.split(/[\s-]/);
  return b ? (a === 'twenty' ? 20 : 30) + ORDINALS.indexOf(b) + 1 : ORDINALS.indexOf(a) + 1;
};

/* ---------- Days ---------- */

export const yearOf = (k) => Number(k.slice(0, 4));
const monthOf = (k) => Number(k.slice(5, 7));
const monthNo = (s) => MONTHS.indexOf(low(s).slice(0, 3)) + 1;
const real = (y, m, d) => {
  const k = `${y}-${pad(m)}-${pad(d)}`;
  return m >= 1 && m <= 12 && d >= 1 && toKey(new Date(y, m - 1, d)) === k ? k : null;
};
const lastOf = (y, m) => new Date(y, m, 0).getDate();

// The next time this month and day come round, today included.
function coming(m, d, today) {
  for (let y = yearOf(today); y < yearOf(today) + 9; y++) {
    const k = real(y, m, d);
    if (k && k >= today) return k;
  }
  return null;
}
const monthStart = (m, y, from) => (m >= 1 && m <= 12 ? (y ? real(Number(y), m, 1) : coming(m, 1, from)) : null);
const MEDICINE = /(?<![\p{L}])(antibiotics?|pills?|meds?|medicines?|medications?|vitamins?|supplements?|tablets?|capsules?|iron|drops|ointment|cream|inhaler|probiotics?|aspirin|tylenol|advil|aleve|creatine|melatonin|mucinex|paxlovid|tamiflu|steroids?|z-?pack|z-?pak|sudafed|naproxen|syrup|spray|claritin|zyrtec|benadryl|allegra|flonase|motrin|nyquil|dayquil|robitussin|miralax|zinc|magnesium|collagen|laxatives?|decongestants?|painkillers?|muscle relaxers?|\p{L}+(?:cillin|mycin|cycline|statin|profen|azole|sone|floxacin|pril))(?![\p{L}])/iu;
const NEAR = 300; // a month and day this far off, with no year, was probably meant for a day just gone
const justGone = (k, today) => diffDays(today, k) > 350; // "Christmas", said on Dec 26

function dated(m, d, y, today) {
  if (y) {
    if (y < 100 && 2000 + y > yearOf(today) + 6) return null; // a locker combo, 12-24-36
    const k = real(y < 100 ? 2000 + y : y, m, d);
    return k && k >= today ? { t: 'date', c: [k] } : null;
  }
  const k = coming(m, d, today);
  return k && { t: 'date', c: [k], onCalendar: true, weak: diffDays(today, k) > NEAR };
}

// The next nth of a month from a day on, that day included.
function nthDay(n, from) {
  for (let i = 0; n >= 1 && n <= 31 && i < 4; i++) {
    const first = addUnits(`${from.slice(0, 7)}-01`, i, 'month');
    const k = real(yearOf(first), monthOf(first), n);
    if (k && k >= from) return k;
  }
  return null;
}

// The days "Friday" could be. Said on a Friday, that's today or next week.
export function weekdays(dow, mod, today) {
  const near = addDays(today, (dow - weekday(today) + 7) % 7);
  if (mod !== 'next' && mod !== 'the following') return near === today ? [today, addDays(today, 7)] : [near];
  const next = addDays(startOfWeek(today), 7 + ((dow + 6) % 7));
  if (near === today) return [next];
  // On a Sunday, "next Monday" is tomorrow to some and a week later to others.
  return near !== next ? [next, near] : weekday(today) === 0 ? [addDays(near, 7), near] : [next];
}

// The first Monday (or last Friday) of a month, from a day on.
function monthWeekday(which, dow, from) {
  const n = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4 }[low(which)] || -1;
  for (let i = 0; i < 3; i++) {
    const first = addUnits(`${from.slice(0, 7)}-01`, i, 'month');
    const k = nthWeekday(yearOf(first), monthOf(first), dow, n);
    if (k >= from) return k;
  }
  return null;
}

const EASTER_DAYS = { 'good friday': -2, 'maundy thursday': -3, 'holy thursday': -3, 'holy saturday': -1, 'palm sunday': -7, 'easter sunday': 0, 'ash wednesday': -46, 'fat tuesday': -47, 'shrove tuesday': -47 };
const AFTER_THANKSGIVING = { 'black friday': 1, 'small business saturday': 2, 'cyber monday': 4, 'giving tuesday': 5 };
const HOLIDAYS = [
  [/^(christmas|xmas) eve$/, (y) => real(y, 12, 24)], [/^(christmas|xmas)( day)?$/, (y) => real(y, 12, 25)],
  [/^(new year'?s?'? eve|nye)$/, (y) => real(y, 12, 31)], [/^new year'?s?'?( day)?$/, (y) => real(y, 1, 1)],
  [/^halloween$/, (y) => real(y, 10, 31)], [/^valentine/, (y) => real(y, 2, 14)], [/^thanksgiving/, (y) => nthWeekday(y, 11, 4, 4)], [/^easter$/, easter],
  [/^((4th|fourth) of july|july fourth|independence day)$/, (y) => real(y, 7, 4)], [/^mother/, (y) => nthWeekday(y, 5, 0, 2)], [/^father/, (y) => nthWeekday(y, 6, 0, 3)],
  [/^labou?r/, (y) => nthWeekday(y, 9, 1, 1)], [/^memorial/, (y) => nthWeekday(y, 5, 1, -1)], [/^mlk/, (y) => nthWeekday(y, 1, 1, 3)], [/^president/, (y) => nthWeekday(y, 2, 1, 3)],
  [/^boxing/, (y) => real(y, 12, 26)], [/^cinco/, (y) => real(y, 5, 5)], [/^columbus/, (y) => nthWeekday(y, 10, 1, 2)], [/^veteran/, (y) => real(y, 11, 11)], [/^juneteenth$/, (y) => real(y, 6, 19)], [/^st/, (y) => real(y, 3, 17)],
];
const MOVES = /thanks|easter|mother|father|labo|memorial|mlk|president|columbus/i; // a different date each year
const nextYearly = (rule, from) => [0, 1].map((n) => rule(yearOf(from) + n)).find((k) => k >= from);
const holiday = (text, from) => nextYearly(HOLIDAYS.find(([re]) => re.test(low(text)))[1], from);

// The day in a name such as "Sunday school" or "Black Friday", or null.
export function dayInName(name, today) {
  if (nameDay(name) != null) return { c: weekdays(nameDay(name), '', today) };
  if (Object.hasOwn(EASTER_DAYS, name)) return { c: [nextYearly((y) => addDays(easter(y), EASTER_DAYS[name]), today)], weak: true };
  if (Object.hasOwn(AFTER_THANKSGIVING, name)) return { c: [nextYearly((y) => addDays(nthWeekday(y, 11, 4, 4), AFTER_THANKSGIVING[name]), today)], weak: true };
  if (/^may (the|day)/.test(name)) return { c: [coming(5, /^may day/.test(name) ? 1 : 4, today)], weak: true };
  if (/^fourth of july/.test(name)) return { c: [holiday('fourth of july', today)] };
  return /sunday|monday|tuesday|wednesday|thursday|friday|saturday|super bowl|hanukkah|ramadan|diwali|passover/.test(name) ? { c: [], weak: true } : null;
}

/* ---------- Times ---------- */

// One clock time: { v } minutes when it's certain, or { am } minutes past 12 when it could be morning
// or evening. how: 'said' (3pm, 15:00), 'midnight', 'colon' (3:30), or 'bare' (3).
function clock(text) {
  let t = low(text).replace(/-?ish$/, '').replace(/\s*o'?clock$/, '').replace(/^(12|high) (?=noon|mid)/, '').trim();
  if (t === 'noon' || t === 'midday') return { v: 720, how: 'said' };
  if (t === 'midnight') return { v: 0, how: 'midnight' };
  const near = t.match(/^(?:a )?(quarter|half|five|ten|twenty(?:[\s-]five)?)(?: minutes?)? (past|after|to|till|til) (\S+)(.*)$/);
  if (near) {
    const hour = clock(near[3] + near[4]);
    if (!hour || (near[1] === 'half' && near[2] !== 'past')) return null;
    const by = (near[1] === 'half' ? 30 : near[1] === 'quarter' ? 15 : spokenNumber(near[1])) * (/past|after/.test(near[2]) ? 1 : -1);
    return hour.v != null ? { v: (hour.v + by + 1440) % 1440, how: 'said' } : { am: (hour.am + by + 720) % 720, how: 'colon' };
  }
  t = t.replace(new RegExp(`^(${WORDNUM})[\\s-]+((?:oh[\\s-]+)?${TENS})`), (m, h, min) => `${NUMBERS[h]}:${pad(spokenNumber(min))}`);
  const m = t.match(/^(\d{1,2}?)[:.]?(\d{2})?\s*([ap])?(?:\.?\s?m\.?)?$/) || t.match(/^([a-z]+?)()\s*(?:([ap])\.?\s?m\.?)?$/);
  if (!m) return null;
  const h = /^\d/.test(m[1]) ? Number(m[1]) : NUMBERS[m[1]];
  const min = Number(m[2] || 0);
  if (h == null || min > 59) return null;
  if (m[3]) return h < 1 || h > 12 ? null : { v: (h % 12) * 60 + min + (m[3] === 'p' ? 720 : 0), how: 'said' };
  // 330, 1159: typed without the colon. Not a year, and not just any number.
  const packed = /^\d{3,4}$/.test(t);
  if (packed && (/^(19|20)/.test(t) || (min % 5 && min !== 59))) return null;
  const colon = /[:.]/.test(t) || packed;
  if (h > 12 || h === 0 || (colon && /^0/.test(t))) return colon && h < 24 ? { v: h * 60 + min, how: 'said' } : null;
  return { am: (h % 12) * 60 + min, how: colon ? 'colon' : 'bare', odd: min % 5 !== 0 && min !== 59 };
}

const HOWS = ['bare', 'colon', 'midnight', 'said'];
function range(a, b, x) {
  // "1900-0700", "0700-1930": on their own, 1900 and 1930 look like years.
  const army = [a, b].every((t) => /^([01]\d|2[0-3])[0-5]\d$/.test(t)) && [a, b].some((t) => !/^(19|20)/.test(t));
  const from = army ? { v: Number(a.slice(0, 2)) * 60 + Number(a.slice(2)), how: 'said' } : clock(a);
  const to = army ? { v: Number(b.slice(0, 2)) * 60 + Number(b.slice(2)), how: 'said' } : clock(b);
  if (!from || !to) return null;
  return { t: 'time', range: true, from, to, how: HOWS[Math.max(HOWS.indexOf(from.how), HOWS.indexOf(to.how))], ...x };
}

function amount(m, x) {
  const [, num, unit] = m;
  const more = m[3] || m[4] || m[5];
  const n = /^\d/.test(num) ? Number(num) : count(num);
  const min = Math.round(unit[0].toLowerCase() === 'h' ? n * 60 + Number(more || 0) : n);
  // More than half a day only makes sense from a start time: "shift Friday 9am 13 hours".
  const started = x.found().some((t) => t.t === 'time') || CLEAR_TIME.test(m.next);
  if (!(min >= 5 && min <= (started ? 1440 : 720)) || (min === 1440 && !/s$|^for/i.test(m[0]))) return null; // "24 hour gym"
  // "Study 45m" is minutes; "swim 100m" and "10 m of rope" are metres.
  const metres = /^m$/i.test(unit) && (/\s/.test(m[0].replace(/^for\s+|\s+of$/gi, '')) || ![5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120].includes(n)
    || /\b(swim|sprints?|dash|relay|dive|climb|throw)\b/i.test(m.input) || (/\b(run|race|row)\b/i.test(m.input) && [50, 60].includes(n)));
  return metres ? null : { t: 'length', min };
}

/* ---------- Repeats ---------- */

const daysIn = (text) => {
  const s = low(text);
  const span = s.match(new RegExp(`^(${DAY})\\s*(?:-|to|thru|through)\\s*(${DAY})$`));
  if (span) return spanOf(dayOf(span[1]), dayOf(span[2]));
  return [...new Set((s.match(new RegExp(`${DAYS_PL}|${DAY}`, 'g')) || []).map(dayOf))];
};
const spanOf = (a, b) => { const out = [a]; while (out[out.length - 1] !== b) out.push((out[out.length - 1] + 1) % 7); return out; };
const inWeek = (days) => [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
const weekly = (days, more = {}, n = 1) => ({ t: 'repeat', rule: { unit: 'week', every: n, days: inWeek(days) }, ...more });
const every = (unit, n = 1, more = {}) => ({ t: 'repeat', rule: { unit, every: n, ...(unit === 'week' ? { days: [] } : {}), ...(unit === 'month' ? { monthBy: 'date' } : {}) }, ...more });
const monthlyOn = (n, more = {}) => (n >= 1 && n <= 31 ? { t: 'repeat', rule: { unit: 'month', every: 1, monthBy: 'date' }, first: (from) => nthDay(n, from), ...more } : null);
const monthlyDay = (which, dow, more = {}) => ({ t: 'repeat', rule: { unit: 'month', every: 1, monthBy: /last/i.test(which) ? 'last' : 'nth' }, first: (from) => monthWeekday(which, dow, from), ...more });

// Days written as letters: MWF, TTh, M-F, m/w/f. Null unless they run in order through the week.
const LETTER = '(?:th|tu|r|m|t|w|f)';
const LETTERS = { m: 1, t: 2, tu: 2, w: 3, th: 4, r: 4, f: 5 };
function letters(text, next, before) {
  const s = low(text);
  const timed = timeNext(next) || /^\s+(?:at\s+)?\d{1,2}(:\d\d)?\s*(-|to\s|$)/.test(next);
  const span = s.match(new RegExp(`^(${LETTER})\\s*-\\s*(${LETTER})$`));
  if (span) {
    const [a, b] = [LETTERS[span[1]], LETTERS[span[2]]];
    return b > a ? { days: spanOf(a, b), weak: !timed && !!next.trim() } : null;
  }
  const days = (s.match(new RegExp(LETTER, 'g')) || []).map((l) => LETTERS[l]);
  if (days.length < 2 || days.some((d, i) => i && d <= days[i - 1])) return null;
  if (/^[a-z]+$/.test(s) && days.length === 2 && !/^(mw|tth|tuth|wf|mth|mr|tr|mf|thf|tf|tw|wth|mt|tuf)$/.test(s)) return null;
  if (/^(mw|mwf|tth|tuth|mtwthf|mtwrf|m\/w\/f|m\/w|t\/th|tu\/th)$/.test(s)) return { days, weak: false };
  // WF, MR and T&F can also be a shop, a man and another shop: only beside a time, and not "with MR at noon".
  if (!timed || /^(mr|w)\s/.test(s) || (VERBS.has(before) && !goesOn(before) && before !== 'study') || /^(at|with|w\/?|to|for|from|and|the|dr|mr)$/.test(before)) return null;
  return { days, weak: !(EVENT_WORDS.has(before) || (SUBJECTS.has(before) && s !== 'mf') || days.length > 2 || /\/|t[hu]/.test(s)) };
}

/* ---------- Every kind of part ---------- */

// A repeat comes later in the line: "PT for 6 weeks every Tuesday".
const REPEATS = new RegExp(`(?<![\\p{L}])(?:every|each|daily|nightly|weekly|weekdays|weekends|${DAYS_PL})(?![\\p{L}])`, 'iu');

// How each is written, and what it makes of it (null: not one after all). Where two could start at
// the same place, the longer one wins. m.before and m.next are the line on either
// side of it.
const PIECES = [
  [new RegExp('#([\\p{L}\\p{N}][\\p{L}\\p{N}_-]*)', 'iuy'), (m, x) => category(m[1], x.categories)],

  // Repeats
  [at(`${EVERY}\\s*(?:single\\s+)?(day|week|wk|month|mo|year|yr|weekday|weekend|${WORKDAY}|${PARTS})s?`), (m) => {
    const u = low(m[1]);
    if (/^school/.test(u)) return weekly([1, 2, 3, 4, 5], { weak: true });
    if (/^(work|business|weekday)/.test(u)) return weekly([1, 2, 3, 4, 5]);
    if (u === 'weekend') return weekly([6, 0]);
    return u in { morning: 1, afternoon: 1, evening: 1, night: 1 } ? every('day', 1, { part: u }) : every(unitOf(u));
  }],
  [at('every\\s+(am|pm)'), (m) => every('day', 1, { part: /am/i.test(m[1]) ? 'morning' : 'afternoon', weak: true })],
  [at('every\\s+school\\s+night'), () => weekly([0, 1, 2, 3, 4], { part: 'night', weak: true })],
  [at('(?:on\\s+)?(?:alternate|alternating)\\s+days'), () => every('day', 2, { weak: true })],
  // "Once a week", "20 min a day"
  [at('once\\s+(?:an?|per)\\s+(day|week|month|year)'), (m) => every(unitOf(m[1]))],
  [at(`(?:a|per)\\s+(day|week|month|year|${PARTS})`), (m, x) => {
    const u = low(m[1]);
    const rule = (more) => (/^[dwmy]/.test(u) && u !== 'morning' ? every(unitOf(u), 1, more) : every('day', 1, { ...more, part: u }));
    if (x.prev()?.t === 'length') return rule();
    // "Read 10 pages a day", "run a mile a day"; not "3 times a day", and not "90 dollars a day"
    const [, n, what] = new RegExp(`(?<![\\p{L}\\p{N}])(\\$?\\d[\\d,.]*k?|an?|${WORDNUM})\\s*(\\p{L}*)(?:\\s+of\\s+\\p{L}+)?\\s*$`, 'iu').exec(m.before.slice(-60)) || [];
    if (!n || /^(times?|x|days?|nights?|mornings?|evenings?|or|to|and)$/i.test(what) || (/^an?$/i.test(n) && !what)) return null;
    if (/\$/.test(n) || /^(dollars?|bucks|usd|euros?|cents)$/i.test(what)) return /^(save|put|set|invest|pay|give|transfer|donate)$/.test(x.first()) ? rule({ weak: true }) : null;
    if (!what || (/^an?$/i.test(n) && !VERBS.has(x.first())) || /^\s+(before|after|early|late|earlier|later|ahead|from|off|trip)(?![\p{L}])/iu.test(m.next)) return null; // "a cake a day before the party"
    return rule({ weak: !/day/.test(u) });
  }],
  [at('every\\s+quarter'), () => every('month', 3)],
  [at('every\\s+fortnight'), () => every('week', 2)],
  [at(`${EVERY}\\s+(couple(?:\\s+of)?|few)\\s+(${UNIT})`), (m) => every(unitOf(m[2]), /few/i.test(m[1]) ? 3 : 2, { weak: /few/i.test(m[1]) })],
  [at(`${EVERY}\\s+(other|${NTH}|${ORDWORD})\\s+(day|week|month|year|${PARTS})`), (m) => {
    const n = /other/i.test(m[1]) ? 2 : nthOf(m[1]);
    const part = new RegExp(`^${PARTS}$`, 'i').test(m[2]) ? { part: low(m[2]) } : {};
    return n > 1 ? every(part.part ? 'day' : unitOf(m[2]), n, part) : null;
  }],
  [at(`(?:${EVERY}\\s+|on\\s+)?week(day|end)\\s+(${PARTS})(s)?`), (m) => (m[3] || /every|each/i.test(m[0]) ? weekly(/day/i.test(m[1]) ? [1, 2, 3, 4, 5] : [6, 0], { part: low(m[2]) }) : null)],
  [at(`(?:(?:${EVERY}|on)\\s+)?weeknights|${EVERY}\\s+weeknight`), () => weekly([1, 2, 3, 4, 5], { part: 'night' })],
  // "Every day 6am except Sunday"
  [at(`(?:except|but\\s+not|excluding)\\s+(?:for\\s+|on\\s+)?(${LIST}|${DAYS_PL}|${DAY}|weekends)`), (m, x) => (x.repeating() ? { t: 'except', days: /weekends/i.test(m[1]) ? [6, 0] : daysIn(m[1]) } : null)],
  [at(`(?:alternate|alternating)\\s+(${LIST}|${DAYS_PL}|${DAY})`), (m) => weekly(daysIn(m[1]), {}, 2)],
  [at(`(?:on\\s+)?(?:the\\s+)?(${WHICH})\\s+(${DAYS_PL})(?:\\s+(?:of|in)\\s+(?:the|each|every)\\s+month)?`), (m) => monthlyDay(m[1], dayOf(m[2]))],
  [at(`${EVERY}\\s+(${MONTH})(?!\\.?\\s*\\d)`), (m, x) => ({ t: 'repeat', rule: { unit: 'year', every: 1 }, first: (from) => coming(monthNo(m[1]), 1, from), weak: true })],
  [at(`(?:every\\s*day|daily)\\s+(?:except|but)\\s+(?:for\\s+|on\\s+)?(${LIST}|${DAYS_PL}|${DAY}|weekends)`), (m) => {
    const off = /weekends/i.test(m[1]) ? [6, 0] : daysIn(m[1]);
    return weekly([1, 2, 3, 4, 5, 6, 0].filter((d) => !off.includes(d)));
  }],
  [at(`every\\s+(${PARTS})\\s*(?:and|&|/)\\s*(?:every\\s+)?(${PARTS})`), (m) => every('day', 1, { part: low(m[1]), also: low(m[2]), weak: true })],
  [at(`every\\s+(other|\\d{1,2}|${WORDNUM})\\s*(${UNIT})`), (m) => (count(m[1]) || /other/i.test(m[1]) ? every(unitOf(m[2]), /other/i.test(m[1]) ? 2 : count(m[1])) : null)],
  [at(`every\\s+(other|2nd|second)\\s+(${LIST}|${DAY})`), (m) => weekly(daysIn(m[2]), { weak: !/other/i.test(m[1]) }, 2)],
  [at(`${EVERY}\\s+(${SPAN}|${LIST}|${DAY})(?:\\s+(${PARTS})s?)?`), (m) => weekly(daysIn(m[1]), m[2] ? { part: low(m[2]) } : {})],
  [at(`(?:every\\s+)?week(?:ly)?\\s+on\\s+(${SPAN}|${LIST}|${DAYS_PL}|${DAY})`), (m) => weekly(daysIn(m[1]))],
  [at(`(?:on\\s+)?(?:${DAYS_PL}|${DAY})(?:${AND}(?:${DAYS_PL}|${DAY}))*${AND}${DAYS_PL}|(?:on\\s+)?${DAYS_PL}(?:${AND}(?:${DAYS_PL}|${DAY}))*`), (m, x) => (x.prev()?.w === 'at' || x.prev()?.w in NUMBERS ? null : weekly(daysIn(m[0].replace(/^on\s+/i, '')), { plural: true }))],
  [at(`(?:on\\s+)?(${DAY})\\s+(mornings|afternoons|evenings|nights)`), (m) => weekly([dayOf(m[1])], { part: low(m[2]).slice(0, -1) })],
  [at('(?:in\\s+the\\s+)?(mornings|afternoons|evenings|nights)'), (m, x) => (/^\d+$/.test(x.prev()?.w) || x.prev()?.w in NUMBERS ? null : every('day', 1, { part: low(m[1]).slice(0, -1), weak: true }))], // not "2 nights"
  [at(`(?:on\\s+)?(?:weekdays|${WORKDAY}s)`), (m, x) => (!/^(on|week)/i.test(m[0]) && (/^\d+$/.test(x.prev()?.w) || x.prev()?.w in NUMBERS) ? null : weekly([1, 2, 3, 4, 5], { weak: /school/i.test(m[0]) }))], // not "3 business days"
  [at('(?:on\\s+)?weekends'), () => weekly([6, 0])],
  [at(`(on\\s+|every\\s+)?(${LETTER}(?:\\s*[-/,&]\\s*${LETTER}|\\s+${LETTER}|${LETTER})+)`), (m, x) => {
    const got = letters(m[2], m.next, x.prev()?.w || '');
    return got && weekly(got.days, { weak: got.weak && !m[1] });
  }],
  // "M-Fri", "Mon/W/F": letters and names together
  [at(`(${DAY}|${LETTER})\\s*-\\s*(${DAY}|${LETTER})|(?:${DAY}|${LETTER})(?:/(?:${DAY}|${LETTER}))+`), (m) => {
    const all = low(m[0]).split(/\s*[-/]\s*/);
    const days = all.map((d) => DAYS[d] ?? LETTERS[d]);
    if (all.every((d) => d in DAYS) || !all.some((d) => d in DAYS)) return null;
    if (m[1]) return weekly(spanOf(...days));
    return days.some((d, i) => i && (d + 6) % 7 <= (days[i - 1] + 6) % 7) ? null : weekly(days);
  }],
  [at(`(?:on\\s+)?(${LIST}|${SPAN})`), (m) => {
    const days = daysIn(m[1]);
    // "Camping Friday to Sunday" and "dinner Fri/Sat" are more likely this week only.
    const inRow = days.every((d, i) => !i || (d - days[i - 1] + 7) % 7 === 1);
    const eitherDay = (days.length === 2 && (inRow || days.includes(6) || days.includes(0))) || (inRow && (days.includes(6) || days.includes(0)));
    return days.length > 1 ? weekly(days, { weak: true, eitherDay, run: inRow && days.length < 5, once: new RegExp(`^${SPAN}$`, 'i').test(m[1]) ? days.slice(0, 1) : days }) : null;
  }],
  [at(`(?:monthly|every\\s+month)\\s+(?:on\\s+)?(?:the\\s+)?(${NTH}|${ORDWORD})|(?:monthly|every\\s+month)\\s+on\\s+(?:the\\s+)?(\\d{1,2})|(?:on\\s+)?(?:the\\s+)?(${NTH}|${ORDWORD})\\s+(?:day\\s+)?(?:of\\s+)?(?:every|each)\\s+month|every\\s+(?:the\\s+)?(${NTH})(?:\\s+of\\s+(?:the\\s+)?month)?(?!\\s+of\\s+${MONTH})`), (m) => monthlyOn(nthOf(m[1] || m[2] || m[3] || m[4]), m[4] && /^\s+(customers?|callers?|visitors?|person|people|guests?|orders?|purchase|time|one|row|page|word|line|rep|set|mile|block|house|car|floor|step)(?!\s+(payment|insurance|loan|bill|wash))(?![\p{L}])/iu.test(m.next) ? { weak: true } : {})], // "every 5th customer"
  [at(`every\\s+(?:the\\s+)?(${NTH}|${ORDWORD})\\s+of\\s+(${MONTH})`), (m, x) => (
    coming(monthNo(m[2]), nthOf(m[1]), x.today) && { t: 'repeat', rule: { unit: 'year', every: 1 }, first: (from) => coming(monthNo(m[2]), nthOf(m[1]), from) })],
  // The last day of the month: a repeat on the 31st, which short months move to their last day.
  [at(`(?:monthly|every\\s+month)\\s+on\\s+the\\s+last\\s+day|(?:on\\s+)?(?:the\\s+)?last\\s+day\\s+of\\s+(?:(?:the|each|every)\\s+)?month`), (m, x) => {
    const [y, mo] = [yearOf(x.today), monthOf(x.today)];
    return monthlyOn(31, { weak: true, onceOn: real(y, mo, lastOf(y, mo)) });
  }],
  // "Rent the 1st of the month": every month, or just the next one?
  [at(`(?:on\\s+)?(?:the\\s+)?(${NTH}|${ORDWORD})\\s+of\\s+(?:the\\s+)?month`), (m, x) => monthlyOn(nthOf(m[1]), { weak: true, onceOn: nthDay(nthOf(m[1]), x.today) })],
  [at(`(?:every\\s+)?(?:on\\s+)?(?:the\\s+)?(${NTH})\\s*(?:and|&)\\s*(?:the\\s+)?(${NTH})(?:\\s+(?:of\\s+)?(?:the|every|each)\\s+month)?`), (m, x) => {
    const [a, b] = [nthOf(m[1]), nthOf(m[2])];
    return /every|each|month/i.test(m[0]) ? monthlyOn(a, { weak: true, other: monthlyOn(b) }) : { t: 'date', c: [nthDay(a, x.today), nthDay(b, x.today)].filter(Boolean), weak: true };
  }],
  [at(`(?:(?:every|on|the)\\s+)*(${WHICH})\\s*(?:and|&)\\s*(?:the\\s+)?(${WHICH})\\s+(${DAYS_PL}|${DAY})(?:\\s+(?:of|in)\\s+(?:the|each|every)\\s+month)?`), (m) => (
    monthlyDay(m[1], dayOf(m[3]), { weak: true, other: monthlyDay(m[2], dayOf(m[3])) }))],
  [at(`every\\s+(${WHICH})\\s+(${DAY})(?:\\s+(?:of|in)\\s+(?:the|each|every)\\s+month)?|(?:on\\s+)?(?:the\\s+)?(${WHICH})\\s+(${DAY})\\s+(?:(?:of|in)\\s+(?:each|every|the)\\s+month|(?:every|each)\\s+month|monthly)|(?:monthly|every\\s+month)\\s+(?:on\\s+)?(?:the\\s+)?(${WHICH})\\s+(${DAY})`), (m, x) => {
    const [which, dow] = [m[1] || m[3] || m[5], dayOf(m[2] || m[4] || m[6])];
    return monthlyDay(which, dow, { weak: !/every|each|monthly/i.test(m[0]) || (/^every\s+(2nd|second)/i.test(m[0]) && !/month/i.test(m[0])), onceOn: monthWeekday(which, dow, x.today) });
  }],
  [at(`every\\s+(?:year\\s+on\\s+)?(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?|(?:yearly|annually)\\s+on\\s+(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?`), (m, x) => (
    coming(monthNo(m[1] || m[3]), Number(m[2] || m[4]), x.today) && { t: 'repeat', rule: { unit: 'year', every: 1 }, first: (from) => coming(monthNo(m[1] || m[3]), Number(m[2] || m[4]), from) })],
  // mild: "weekly" can also describe the thing, as in "weekly report"
  [at('daily|nightly|weekly|bi-?weekly|fortnightly|monthly|quarterly|yearly|annually'), (m) => {
    const w = low(m[0]).replace('-', '');
    return every({ daily: 'day', nightly: 'day', weekly: 'week', biweekly: 'week', fortnightly: 'week', monthly: 'month', quarterly: 'month', yearly: 'year', annually: 'year' }[w], { biweekly: 2, fortnightly: 2, quarterly: 3 }[w] || 1, { mild: true, weak: w === 'biweekly', ...(w === 'nightly' ? { part: 'night' } : {}) });
  }],
  // How long it goes on: "for 6 weeks", "for another 6 weeks", "12 weeks", "for 6 sessions", "x6"
  [at(`for\\s+(?:(?:about|around|another|the\\s+next)\\s+)?(${COUNT}|few|couple(?:\\s+of)?)\\s+(?:more\\s+)?(${UNIT})`), (m, x) => {
    const span = { n: count(m[1]), unit: unitOf(m[2]) };
    if (x.repeating() || REPEATS.test(m.next)) return { t: 'span', ...span, weak: /few/i.test(m[1]) };
    // "Take antibiotics for 7 days" is most likely every one of them.
    const daily = /^(feed|water|walk|apply|wear|ice|avoid|eat|drink|meditate|journal)$/.test(x.first()) || (/^(take|use)$/.test(x.first()) && MEDICINE.test(m.before))
      || (x.first() === 'do' && /(?<![\p{L}])(yoga|pt|physical therapy|exercises?|stretch(es|ing)?|squats|push-?ups|sit-?ups|planks?|cardio|workouts?|rehab|whole ?30|keto|cleanse|no \p{L}+)(?![\p{L}])/iu.test(m.before));
    return daily && /^[dw]/i.test(m[2]) ? every('day', 1, { weak: true, spell: span }) : null;
  }],
  // "For 6 Sundays"
  [at(`for\\s+(\\d{1,2}|${WORDNUM})\\s+(${DAYS_PL})`), (m) => (count(m[1]) > 1 ? weekly([dayOf(m[2])], { weak: true, spell: { times: count(m[1]) } }) : null)],
  [at(`(\\d{1,2}|${WORDNUM})\\s+(weeks|months)`), (m, x) => (x.repeating() && !/[\p{L}\p{N}]/u.test(m.next) ? { t: 'span', n: count(m[1]), unit: unitOf(m[2]), weak: true } : null)],
  [at(`(for\\s+)?(?:x\\s?(\\d{1,2})|(\\d{1,2}|${WORDNUM})\\s+(?:more\\s+)?(?:sessions|times|classes|rounds|lessons|visits|appointments|treatments|practices|meetings))`), (m, x) => (
    x.repeating() && count(m[2] || m[3]) > 1 ? { t: 'span', times: count(m[2] || m[3]), weak: !m[1] } : null)],
  [at('(?:for\\s+)?(?:the\\s+)?rest\\s+of\\s+(?:the\\s+|this\\s+)?(week|month|year)'), (m, x) => {
    if (!x.repeating() && !REPEATS.test(m.next)) return null;
    const u = low(m[1]);
    return { t: 'date', until: true, c: [u === 'week' ? addDays(startOfWeek(x.today), 6) : u === 'year' ? `${yearOf(x.today)}-12-31` : addDays(addUnits(`${x.today.slice(0, 7)}-01`, 1, 'month'), -1)] };
  }],
  // "Soccer Saturdays March-May"
  [at(`(?:from\\s+)?(${MONTH})\\s*(?:-|to|thru|through)\\s*(${MONTH})(?!\\.?\\s*\\d)`), (m, x) => {
    if (!x.repeating()) return null;
    const first = coming(monthNo(m[1]), 1, x.today);
    return { t: 'date', start: true, c: [first], last: addDays(addUnits(coming(monthNo(m[2]), 1, first), 1, 'month'), -1), weak: true };
  }],

  // Days
  [at('(?:later\\s+)?(?:today|tdy)'), (m, x) => ({ t: 'date', c: [x.today], word: true })],
  [at('(?:later?\\s+)?tonight'), (m, x) => (/^late /i.test(m[0]) && /^(be|is|are|am|run|running|work|working|stay|staying|open|up|out|home)$/.test(x.prev()?.w) ? null : { t: 'date', c: [x.today], word: true, part: 'night' })], // "text Sam I'll be late tonight"
  [at(`(?:later\\s+)?this\\s+(${PARTS})`), (m, x) => ({ t: 'date', c: [x.today], word: true, part: low(m[1]) })],
  // Said at half past midnight, "tomorrow" is as often the morning that's coming.
  [at([...TOMORROW].join('|')), (m, x) => ({ t: 'date', c: x.nowMin < 240 ? [x.today, addDays(x.today, 1)] : [addDays(x.today, 1)], word: true })],
  [at('in\\s+a\\s+fortnight|a\\s+fortnight\\s+from\\s+(?:now|today)'), (m, x) => ({ t: 'date', c: [addDays(x.today, 14)], intro: true })],
  [at('(?:the\\s+)?day\\s+after\\s+(?:tomorrow|tmrw|tmr)|overmorrow'), (m, x) => ({ t: 'date', c: [addDays(x.today, 2)], word: true })],
  [at(`(?:(next|this(?:\\s+(?:coming|past))?|upcoming|the\\s+(?:up)?coming|the\\s+following)\\s+)?(${DAY})\\.?`), (m, x) => {
    const mod = low(m[1] || '');
    if (mod === 'this past') return null;
    // Said on a Friday, "Friday" is more likely next week's: today would be "today".
    const c = weekdays(dayOf(m[2]), mod, x.today);
    return { t: 'date', c: c[0] === x.today ? [...c].reverse() : c, wd: dayOf(m[2]), dow: true, byName: !/next|following/.test(mod), weak: mod === 'the following', short: !mod && /^(sun|sat|wed)$/i.test(m[2]) };
  }],
  // "The Friday after Christmas", "Friday after next", "a week on Friday", "Friday week"
  [at(`(?:the\\s+)?(${DAY})\\s+(after|before|following)\\s+(${HOLIDAY})`), (m, x) => {
    const by = /before/i.test(m[2]) ? -1 : 1;
    const day = (from) => { let k = addDays(holiday(m[3], from), by); while (weekday(k) !== dayOf(m[1])) k = addDays(k, by); return k; };
    const k = day(x.today);
    const c = k < x.today ? day(addDays(holiday(m[3], x.today), 1)) : k;
    return { t: 'date', c: [c], weak: justGone(c, x.today) };
  }],
  [at(`(?:the\\s+)?(${DAY}|week)\\s+after\\s+next`), (m, x) => ({ t: 'date', weak: true, c: [/week/i.test(m[1]) ? addDays(startOfWeek(x.today), 14) : addDays(weekdays(dayOf(m[1]), '', x.today)[0], 7)] })],
  [at(`an?\\s+week\\s+(?:on\\s+)?(${DAY}|today|tomorrow|tmrw)|(${DAY})\\s+week(?!\\s*\\d+(?!\\d|:|\\s*[ap]\\.?m))`), (m, x) => {
    const t = low(m[1] || m[2]);
    return { t: 'date', c: [addDays(t === 'today' ? x.today : t[0] === 't' && !(t in DAYS) ? addDays(x.today, 1) : weekdays(dayOf(t), '', x.today)[0], 7)], weak: !!m[2] };
  }],
  // "Thurs 31", when the 31st is a Thursday
  [at(`(${DAY})\\.?,?\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?!\\s*(?:of\\s+)?${MONTH}(?![\\p{L}]))`), (m, x) => {
    const k = nthDay(Number(m[2]), x.today);
    const day = Number(m[2]) > 12 ? !HAS_UNIT.test(m.next) : timeNext(m.next) && !HAS_UNIT.test(m.next);
    return k && day && weekday(k) === dayOf(m[1]) ? { t: 'date', c: [k] } : null;
  }],
  [at(`${DAY}(?:\\s+of)?\\s+next\\s+(?:week|wk)|next\\s+(?:week|wk)\\s+(?:on\\s+)?${DAY}`), (m, x) => {
    const k = addDays(startOfWeek(x.today), 7 + ((daysIn(m[0])[0] + 6) % 7));
    return { t: 'date', c: weekday(x.today) === 0 ? [k, addDays(k, 7)] : [k] };
  }],
  [at(`(an?|one|two|three|2|1|3)\\s+(?:weeks?\\s+from\\s+(${DAY}|today|now|tomorrow|tmrw)|(${DAYS_PL})\\s+from\\s+(?:now|today))`), (m, x) => {
    const n = count(m[1]);
    if (m[3]) return { t: 'date', c: [addDays(weekdays(dayOf(m[3]), '', x.today).pop(), 7 * (n - 1))], intro: true, weak: true };
    const t = low(m[2]);
    const base = /^(today|now)$/.test(t) ? x.today : /^(tom|tmr)/.test(t) ? addDays(x.today, 1) : weekdays(dayOf(t), '', x.today)[0];
    return { t: 'date', c: [addDays(base, 7 * n)], intro: true };
  }],
  [at(`in\\s+(${COUNT})\\s+(weeks?|months?)\\s+and\\s+a\\s+half`), (m, x) => { // a week and a half
    const n = count(m[1]);
    return { t: 'date', c: [/^w/i.test(m[2]) ? addDays(x.today, 7 * n + 4) : addDays(addUnits(x.today, n, 'month'), 15)], intro: true, weak: true };
  }],
  [at(`in\\s+(${COUNT})\\s+(${UNIT})|(${COUNT})\\s+(${UNIT})\\s+from\\s+(?:now|today)`), (m, x) => {
    if (AHEAD_OF.test(m.next)) return null; // "check in 2 days before the flight"
    const n = count(m[1] || m[3]);
    return n >= 1 && n <= 400 ? { t: 'date', c: [addUnits(x.today, n, unitOf(m[2] || m[4]))], intro: true, weak: /few/i.test(m[0]) } : null;
  }],
  [at(`within\\s+(?:the\\s+next\\s+)?(${COUNT})\\s+(${UNIT})|(?:with)?in\\s+the\\s+next\\s+(${COUNT})\\s+(${UNIT})`), (m, x) => {
    const n = count(m[1] || m[3]);
    return n >= 1 && n <= 400 ? { t: 'date', c: [addUnits(x.today, n, unitOf(m[2] || m[4]))], intro: true, due: true } : null;
  }],
  [at('(?:by\\s+)?(?:the\\s+)?end\\s+of\\s+(?:the\\s+|this\\s+)?(next\\s+)?(day|week|month|year)|eod|cob|close\\s+of\\s+business|eow|eom'), (m, x) => {
    const u = low(m[2] || { eow: 'week', eom: 'month' }[low(m[0])] || 'day');
    const n = m[1] ? 1 : 0;
    const first = addUnits(`${x.today.slice(0, 7)}-01`, n, 'month');
    if (u === 'week') return { t: 'date', c: [4, 6].map((d) => addDays(startOfWeek(x.today), d + 7 * n)).filter((k) => k >= x.today), weak: true, intro: true, due: true };
    return { t: 'date', c: [u === 'day' ? addDays(x.today, n) : u === 'month' ? addDays(addUnits(first, 1, 'month'), -1) : `${yearOf(x.today) + n}-12-31`], intro: true, due: true, dayEnd: u === 'day' };
  }],
  // A month on its own: "by end of January", "in March 2027", "mid April"
  [at(`(?:by\\s+)?(?:the\\s+)?(end|beginning|start|middle|last\\s+day)\\s+of\\s+(${MONTH})${YEAR}|(mid|early|late)[\\s-]+(${MONTH})${YEAR}|(in|during|next)\\s+(${MONTH})${YEAR}|(\\d{1,2})/(20\\d\\d)`), (m, x) => {
    const month = m[10] ? Number(m[10]) : monthNo(m[2] || m[5] || m[8]);
    const first = monthStart(month, m[3] || m[6] || m[9] || m[11], `${x.today.slice(0, 7)}-01`);
    if (!first) return null;
    const last = addDays(addUnits(first, 1, 'month'), -1);
    const which = low(m[1] || m[4] || m[7] || 'in');
    const k = /^(end|last|late|in|during|next)/.test(which) ? last : /^mid/.test(which) ? addDays(first, 14) : first;
    return k < x.today ? null : { t: 'date', c: [k], intro: true, due: true, weak: which !== 'end' };
  }],
  [at(`(${MONTH})${YEAR}`), (m, x) => {
    const w = x.prev()?.w;
    if (!/^(by|before|until|till|til|through|thru|due|from|starting|beginning)$/.test(w)) return null;
    const first = monthStart(monthNo(m[1]), m[2], x.today);
    return first && { t: 'date', c: [/^thr/.test(w) ? addDays(addUnits(first, 1, 'month'), -1) : first], weak: true };
  }],
  [at('weekend'), (m, x) => (/^(by|before)$/.test(x.prev()?.w) ? { t: 'date', c: [5, 6].map((n) => addDays(startOfWeek(x.today), n)).filter((k) => k >= x.today), weak: true } : null)],
  [at('(?:(early|mid|late)[\\s-]+)?(next|this)\\s+(week|wk|weekend|month|mo)|(?:on\\s+|over\\s+)?the\\s+weekend'), (m, x) => {
    const next = /next/i.test(m[2] || '');
    const u = { wk: 'week', mo: 'month' }[low(m[3] || '')] || low(m[3] || 'weekend');
    const first = `${x.today.slice(0, 7)}-01`;
    if (/^(starting|beginning)$/.test(x.prev()?.w) && u !== 'weekend') { // the first day of it
      const k = u === 'month' ? addUnits(first, next ? 1 : 0, 'month') : addDays(startOfWeek(x.today), next ? 7 : 0);
      return { t: 'date', c: [k < x.today ? x.today : k] };
    }
    if (m[1] && u === 'week') {
      const k = addDays(startOfWeek(x.today), { early: 0, mid: 2, late: 4 }[low(m[1])] + (next ? 7 : 0));
      return { t: 'date', c: [k < x.today ? x.today : k], weak: true };
    }
    const c = u === 'month' ? (next ? [addDays(addUnits(first, 2, 'month'), -1), addUnits(first, 1, 'month')] : [addDays(addUnits(first, 1, 'month'), -1)])
      : (u === 'weekend' ? [5, 6] : next ? [4, 0] : [4, 6]).map((n) => addDays(startOfWeek(x.today), n + (next ? 7 : 0))).filter((k) => k >= x.today);
    return c.length ? { t: 'date', c, weak: true } : null;
  }],
  [at(`(?:the\\s+)?(${WHICH})\\s+(${DAY})\\s+(?:of|in)\\s+(?:(${MONTH})|(next|this)\\s+month)`), (m, x) => {
    const month = m[3] ? monthNo(m[3]) : monthOf(addUnits(`${x.today.slice(0, 7)}-01`, /next/i.test(m[4]) ? 1 : 0, 'month'));
    const start = month === monthOf(x.today) ? x.today : coming(month, 1, x.today);
    const k = monthWeekday(m[1], dayOf(m[2]), start);
    return k && monthOf(k) === month ? { t: 'date', c: [k] } : null;
  }],
  [at(`(?:the\\s+)?(first|second|third|fourth|1st|2nd|3rd|4th)\\s+(${DAY})`), (m, x) => ({ t: 'date', c: [monthWeekday(m[1], dayOf(m[2]), x.today)], weak: true, monthly: monthlyDay(m[1], dayOf(m[2])) })],
  [at(`(${MONTH})\\s*(\\d{1,2})/(\\d{1,2})`), (m, x) => { // Jan 5/6: either day
    const both = [dated(monthNo(m[1]), Number(m[2]), 0, x.today), dated(monthNo(m[1]), Number(m[3]), 0, x.today)];
    return both.every(Boolean) ? { t: 'date', c: both.flatMap((d) => d.c), weak: true } : null;
  }],
  [at(`(${MONTH})\\.?[\\s-]*(?:the\\s+)?(?:(\\d{1,2})(?:st|nd|rd|th)?|(${ORDWORD}))(?:,?\\s+(20\\d\\d))?`), (m, x) => !(m[2] && !m[4] && HAS_UNIT.test(m.next)) && dated(monthNo(m[1]), m[3] ? nthOf(m[3]) : Number(m[2]), Number(m[4] || 0), x.today)],
  [at(`(?:the\\s+)?(?:(\\d{1,2})(?:st|nd|rd|th)?|(${ORDWORD}))[\\s/-]*(?:of\\s+)?(${MONTH})\\.?(?:(?:,?\\s+|[-/])(20\\d\\d))?`), (m, x) => {
    // "Quiz 3 Jan 12" and "at 3 Jan 6" are about Jan 12 and Jan 6.
    if (!m[4] && /^\d+\s/.test(m[0]) && /^\s+\d{1,2}(st|nd|rd|th)?(?![\d:.])/i.test(m.next) && !HAS_UNIT.test(m.next.replace(/^\s+\d+/, ''))) return null;
    const d = dated(monthNo(m[3]), m[2] ? nthOf(m[2]) : Number(m[1]), Number(m[4] || 0), x.today);
    return d && /^(the\s+)?(4th|fourth)\s+of\s+july/i.test(m[0]) ? { ...d, july: true, soft: true, exact: true } : d;
  }],
  // Several days in a row, "Jan 2-9" or "Dec 28 to 30": the first of them, offered.
  [at(`(${MONTH})\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(-|to|thru|through|and|&|or)\\s*(?:(${MONTH})\\.?\\s*)?(\\d{1,2})(?:st|nd|rd|th)?(?!\\s*(?:[ap]\\.?m|:))`), (m, x) => {
    const a = dated(monthNo(m[1]), Number(m[2]), 0, x.today);
    const b = dated(monthNo(m[4] || m[1]), Number(m[5]), 0, x.today);
    return a && b ? { t: 'date', c: /and|&|or/i.test(m[3]) ? [...a.c, ...b.c] : a.c, weak: true, last: /and|&|or/i.test(m[3]) ? null : b.c[0] } : null;
  }],
  [at(`(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|to|thru|through)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})`), (m, x) => { // 28-30 Dec
    if (COUNTED.has(x.prev()?.w) || /^\s+\d{1,2}(?![\d:]|\s*[ap]\.?m)/i.test(m.next)) return null; // "chapters 3-5 Jan 6"
    const [a, b] = [m[1], m[2]].map((n) => dated(monthNo(m[3]), Number(n), 0, x.today));
    return a && b && Number(m[1]) < Number(m[2]) ? { t: 'date', c: a.c, weak: true, last: b.c[0] } : null;
  }],
  [at('(\\d{1,2})/(\\d{1,2})-(\\d{1,2})(?!\\s*[ap]\\.?m)'), (m, x) => { // 1/5-7
    const [a, b] = [m[2], m[3]].map((n) => dated(Number(m[1]), Number(n), 0, x.today));
    return a && b && Number(m[2]) < Number(m[3]) ? { t: 'date', c: a.c, weak: true, last: b.c[0] } : null;
  }],
  [at('(\\d{1,2})/(\\d{1,2})\\s*(?:-|to|thru|through)\\s*(\\d{1,2})/(\\d{1,2})'), (m, x) => { const a = dated(Number(m[1]), Number(m[2]), 0, x.today); return a && { ...a, weak: true }; }],
  [at('(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?'), (m, x) => {
    const dayFirst = Number(m[1]) > 12; // 28/12
    const r = dated(Number(m[dayFirst ? 2 : 1]), Number(m[dayFirst ? 1 : 2]), Number(m[3] || 0), x.today);
    if (dayFirst) return r && { ...r, weak: !m[3] };
    // Halves, scores, drill bits and 7/11 are written the same way as dates.
    if (!r || m[3] || !/^(1\/2|[12]\/3|[13]\/4|[1-5]\/5|[1357]\/8|\d\/10|10\/10|([13579]|11)\/16|7\/11|9\/11)$/.test(m[0])) return r;
    return { ...r, fraction: true, near: diffDays(x.today, r.c[0]) < 22 };
  }],
  [at('(\\d{1,2})-(\\d{1,2})(?:-(20\\d\\d|\\d\\d))?'), (m, x) => {
    if (!m[3] && Number(m[2]) < 13 && !CLOCK_BESIDE.test(m.next)) return null; // 9-5
    const r = dated(Number(m[1]), Number(m[2]), Number(m[3] || 0), x.today);
    return r && { ...r, dashed: !m[3], weak: r.weak || (!m[3] && (Number(m[2]) < 13 || !timeNext(m.next))) };
  }],
  [at('(20\\d\\d)[-/](\\d{1,2})[-/](\\d{1,2})'), (m, x) => dated(Number(m[2]), Number(m[3]), Number(m[1]), x.today)],
  [at('(\\d{1,2})\\.(\\d{1,2})\\.(20\\d\\d|\\d\\d)|(\\d{1,2})\\.(\\d{2})'), (m, x) => { // 1.5.27, and 1.28 beside a time
    if (m[4]) { const r = CLOCK_BESIDE.test(m.next) && dated(Number(m[4]), Number(m[5]), 0, x.today); return r && { ...r, weak: true }; }
    const r = dated(Number(m[1]), Number(m[2]), Number(m[3]), x.today);
    return r && { ...r, weak: !timeNext(m.next) };
  }],
  [at(`(the\\s+)?(${NTH})(?:\\s+of\\s+(this|next)\\s+month)?|the\\s+(${ORDWORD})`), (m, x) => {
    const n = nthOf(m[2] || m[4]);
    if (m[3]) {
      const first = addUnits(`${x.today.slice(0, 7)}-01`, /next/i.test(m[3]) ? 1 : 0, 'month');
      const k = real(yearOf(first), monthOf(first), n);
      return k && k >= x.today ? { t: 'date', c: [k] } : null;
    }
    const k = nthDay(n, x.today);
    // Today's own number could be today or next month.
    return k && { t: 'date', c: k === x.today ? [k, nthDay(n, addDays(k, 1))].filter(Boolean) : [k], nth: true, bare: !m[1] && !m[4], spelled: !!m[4] };
  }],
  // "Bio lab M 2pm"
  [at('m|tu|th|t|w|r|f'), (m, x) => {
    const p = x.prev();
    if (p?.t !== 'w' || !(timeNext(m.next) || /^\s+\d{1,2}(:\d\d)?\s*-\s*\d/.test(m.next))) return null;
    const label = VERBS.has(p.w) || /^(with|w\/?|mr|mrs|ms|dr|to|and|the|vitamin|plan|size|grade|grp|group|section|sec|part|exhibit|model|type|i|i'm|can't|don't)$/.test(p.w);
    return !label && (/^[A-Z]/.test(m[0]) || EVENT_WORDS.has(p.w) || p.w === 'hours') ? { t: 'date', c: weekdays(LETTERS[low(m[0])], '', x.today), weak: true, byName: true } : null;
  }],
  // soft: a holiday is just as often part of the name, as in "Christmas shopping"
  [at(HOLIDAY), (m, x) => { const k = holiday(m[0], x.today); return { t: 'date', c: [k], soft: true, exact: /eve|nye|day$/i.test(m[0]), moves: MOVES.test(m[0]), weak: justGone(k, x.today) }; }],
  // "The day after Christmas", "2 weeks before Jan 5"
  [at(`(?:(${COUNT})\\s+(${UNIT})|(?:the\\s+)?(day|night|week))\\s+(after|before)\\s+(?:(${HOLIDAY}|${DAY})|(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?)`), (m, x) => {
    const n = (m[1] ? count(m[1]) : 1) * (/after/i.test(m[4]) ? 1 : -1);
    const by = (k) => (m[1] || /week/i.test(m[3]) ? addUnits(k, n, unitOf(m[2] || m[3])) : addDays(k, n));
    const base = (from) => (m[6] ? coming(monthNo(m[6]), Number(m[7]), from) : low(m[5]) in DAYS ? weekdays(dayOf(m[5]), '', from)[0] : holiday(m[5], from));
    let k = by(base(x.today));
    if (k < x.today || (n > 0 && by(addDays(x.today, 0)) > k)) k = by(base(addDays(x.today, 1)));
    return { t: 'date', c: [k], weak: justGone(k, x.today) || /few/i.test(m[1] || '') };
  }],

  // Times and lengths
  [at(`(?:(from|between|at)\\s+)?(${SIDE})\\s*(-|to|until|till|til|thru|through|and)\\s*(${SIDE})`), (m, x) => {
    const lead = low(m[1] || '');
    if (low(m[3]) === 'and' && lead !== 'between') return null;
    if ((lead === 'at' || x.prev()?.w === 'at') && /^(five|ten|twenty)$/i.test(m[2]) && low(m[3]) === 'to') return null; // "at ten to four" is 3:50
    // "Two to three people", "one to one": number words need a "from", or minutes, or am or pm, or a day beside them.
    if (!lead && [m[2], m[4]].every((t) => low(t) in NUMBERS)) {
      if (low(m[2]) === low(m[4]) || !(AHEAD.test(m.next) || (x.prev()?.t === 'date' && !m.next.trim()))) return null;
      return range(m[2], m[4], { weak: !(goesOn(x.prev()?.w) || /^(work|house|nap|study)$/.test(x.prev()?.w)) });
    }
    if (/^\d{1,2}$/.test(m[4]) && !/^\d{1,2}$/.test(m[2]) && (MEASURE.test(m.next) || HOW_MANY.test(m.next))) return null; // "7pm - 4 people"
    // 9.30-10.30 could be a price, so it needs a day beside it.
    if (/^\d+\.\d\d$/.test(m[2]) && !/[ap]\.?m/i.test(m[4]) && !(AHEAD.test(m.next) || ['date', 'repeat'].includes(x.prev()?.t))) return null;
    return range(m[2], m[4], { between: lead === 'between', led: !!lead });
  }],
  // "4-close", "8pm til late", "4pm onwards": it starts then, and there's no telling when it ends
  [at(`(?:from\\s+)?(?:(${CLOCK}|\\d{1,2}(?::\\d{2})?)\\s*(?:-|to|until|till|til)\\s*(?:close|closing|cl|late|whenever|done)|(${CLOCK})(?:\\s*(?:onwards?|\\+|-\\s*\\?)|\\s+on$))`), (m) => {
    const c = clock(m[1] || m[2]);
    return c && { t: 'time', from: c.v != null ? c : { v: c.am + 720 }, how: 'said', weak: true };
  }],
  // "1500 hrs", "14h30", "19h"
  [at('([01]\\d|2[0-3])([0-5]\\d)\\s*(?:hrs|hours|h)|(1[3-9]|2[0-3])h([0-5]\\d)?'), (m, x) => (m[3] && !m[4] && !/^(at|@|by|from|until|till)$/.test(x.prev()?.w) && !(EVENT_WORDS.has(x.prev()?.w) && !/^(flight|shift|fast|race)$/.test(x.prev().w)) ? null : { t: 'time', from: { v: Number(m[1] || m[3]) * 60 + Number(m[2] || m[4] || 0) }, how: 'said' })],
  // "Within 2 hours": done by then. Not "within 15 min of home" or "run 5k within 30 min".
  [at(`within\\s+(?:the\\s+next\\s+)?(${COUNT})\\s*(hours?|hrs?|minutes?|mins?)|within\\s+(?:the\\s+)?(?:next\\s+)?half\\s+an\\s+hour`), (m, x) => {
    if (/^\s+(of|drive|walk|away|from)(?![\p{L}])/iu.test(m.next) || (/^(run|swim|bike|row|walk|solve|beat|lose)$/.test(x.first()) && /\d/.test(m.before))) return null;
    const n = m[1] ? count(m[1]) * (/^h/i.test(m[2]) ? 60 : 1) : 30;
    if (n % 1440 === 0 && n) return { t: 'date', c: [addDays(x.today, n / 1440)], intro: true, due: true };
    return n >= 1 && n < 1440 ? { ...fromNow(n, x, /few/i.test(m[1])), due: true, after: false } : null;
  }],
  [at(`${CLOCK}|(?:${PAST}|${SPOKEN}|\\d{1,2}:\\d{2})(?:-?ish)?`), (m) => { const c = clock(m[0]); return c && { t: 'time', from: c, how: c.how }; }],
  [at(`(\\d{1,2}\\.\\d{2}|\\d{1,4}|${WORDNUM})(\\s*o'?clock)?(?:-?ish)?`), (m, x) => {
    const c = clock(m[0]);
    if (!c) return null;
    const hour = m[2] ? 'yes' : x.hourHere(/^\d/.test(m[0]), m, c);
    return hour ? { t: 'time', from: c, how: /ish$/i.test(m[0]) && c.how === 'bare' ? 'colon' : c.how, weak: hour !== 'yes', near: hour === 'near' } : null;
  }],
  [at('(in\\s+the\\s+)?([ap])\\.?m\\.?'), (m, x) => (m[1] || x.prev()?.t === 'date' ? { t: 'part', part: low(m[2]) === 'a' ? 'morning' : 'afternoon' } : null)], // "tomorrow am"
  [at(`(?:early\\s+|late\\s+|mid[\\s-]+)?(in\\s+(?:the\\s+)?(?:early\\s+|late\\s+|mid[\\s-]+)?)?(${PARTS})|at\\s+(night)`), (m, x) => {
    const [p, part] = [x.prev(), low(m[2] || m[3])];
    // "Gym morning tomorrow", but not "date night Friday" or "parents evening Friday"
    const ahead = part !== 'night' && AHEAD.test(m.next) && p?.t === 'w' && !/^(parents?|family|open|good)$|s'$|'s$/.test(p.w);
    if (/^(early|late|mid)/i.test(m[0]) && part !== 'night' && !m.next.trim() && p?.t === 'w') return { t: 'part', part, weak: !(m[1] || ahead) }; // "call mom late afternoon"
    return m[1] || m[3] || ahead || ['date', 'time'].includes(p?.t) ? { t: 'part', part } : null;
  }],
  [at('morn|aft|eve'), (m, x) => (x.prev()?.t === 'date' ? { t: 'part', part: { morn: 'morning', aft: 'afternoon', eve: 'evening' }[low(m[0])] } : null)],
  [at('first\\s+thing(?:\\s+in\\s+the\\s+(?:morning|am))?'), () => ({ t: 'part', part: 'morning' })],
  // "In 20 minutes", "2 hours from now": a time counted from now
  [at(`(${COUNT})\\s*(minutes?|mins?|hours?|hrs?)\\s+from\\s+now|in\\s+(5|10|15|20|25|30|40|45|60|90)$`), (m, x) => (m[1] ? fromNow(count(m[1]) * (/^h/i.test(m[2]) ? 60 : 1), x) : { ...fromNow(Number(m[3]), x), weak: true })],
  [at(`in\\s+(?:(${COUNT}|\\d\\.\\d+)\\s*(minutes?|mins?|hours?|hrs?|hr|h|m)(?:(\\s+and\\s+a\\s+half)|\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:minutes?|mins?|m))?|half\\s+an\\s+hour|(${COUNT})\\s+and\\s+a\\s+half\\s+hours)`), (m, x) => {
    const hours = m[2] && low(m[2])[0] === 'h';
    const n = m[5] ? count(m[5]) * 60 + 30 : !m[1] ? 30
      : Math.round((/\./.test(m[1]) ? Number(m[1]) : count(m[1])) * (hours ? 60 : 1)) + (m[3] ? 30 : 0) + Number(m[4] || 0);
    if (/^\s+(before|after)\s+(?!\d|noon|midnight)/iu.test(m.next)) return null; // "check in 1 hour before the flight"
    return n >= 1 && n <= 72 * 60 ? fromNow(n, x, /few/i.test(m[0])) : null;
  }],
  // "Study 2-3 hours": either could be meant, and the longer one is the safer plan
  [at('(?:for\\s+)?(?:about\\s+)?(\\d{1,2})\\s*(?:-|to|or)\\s*(\\d{1,3})\\s*(hours?|hrs?|h|minutes?|mins?)'), (m) => {
    const [a, b] = [m[1], m[2]].map((n) => Number(n) * (/^h/i.test(m[3]) ? 60 : 1));
    return a >= 5 && b > a && b <= 720 ? { t: 'length', min: b, or: a, weak: true } : null;
  }],
  [at(`${FOR}(?:about\\s+|around\\s+)?(\\d{1,2}(?:\\.\\d+)?|${WORDNUM})[\\s-]*(hours?|hrs?|h)(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:minutes?|mins?|m)|(\\d{2})|\\s(15|30|45))?${LONG}`), amount],
  [at(`${FOR}(?:about\\s+|around\\s+)?(\\d{1,3}|sixty|ninety|${TENS})[\\s-]*(minutes?|mins?|m)${LONG}`), amount],
  [at(`${FOR}(?:about\\s+)?(?:(\\d{1,2}|one|two|three|four)\\s+and\\s+a\\s+half\\s+(?:hours|hrs)|(?:an?\\s+)?(couple|few)\\s+(?:of\\s+)?(?:hours|hrs)|(?:a\\s+)?(quarter)\\s+(?:of\\s+an\\s+)?hour)${LONG}`), (m) => (
    m[1] ? { t: 'length', min: count(m[1]) * 60 + 30 } : m[3] ? { t: 'length', min: 15 } : { t: 'length', min: /few/i.test(m[2]) ? 180 : 120, weak: /few/i.test(m[2]) })],
  [at(`(${FOR})(?:about\\s+)?(?:(an?|one|half|half\\s+an?)[\\s-]+)?(?:hour|hr)(?:(\\s+and\\s+a\\s+half)|\\s+and\\s+(?:a\\s+(quarter)|(\\d{1,2}|${TENS})\\s*(?:minutes?|mins?|m)))?(${LONG})`), (m) => {
    if (!m[2] && !m[3] && !m[6]) return null; // "hour" alone, but "hour and a half", "hour long walk", "hour of reading"
    const more = m[3] ? 30 : m[4] ? 15 : m[5] ? count(m[5]) : 0;
    return { t: 'length', min: /half/i.test(m[2] || '') ? 30 : 60 + more, article: /^an?$/i.test(m[2] || '') && !m[1] && !/of$/i.test(m[6] || '') };
  }],
];

// By the clock on the wall, so it's right on the two nights a year the clocks change.
function fromNow(n, x, weak = false) {
  const then = new Date(fromKey(x.today).setHours(0, x.nowMin, 0, 0) + n * 60000);
  return { t: 'time', from: { v: then.getHours() * 60 + then.getMinutes() }, how: 'said', onDay: toKey(then), after: true, weak: weak || n > 1440 };
}

function category(word, categories) {
  const key = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const w = key(word);
  const live = categories.filter((c) => !c.deleted);
  const same = live.filter((c) => key(c.name) === w);
  const hits = same.length ? same : live.filter((c) => key(c.name).startsWith(w));
  return hits.length ? { t: 'cat', ids: hits.map((c) => c.id) } : null;
}

/* ---------- Tidying the line ---------- */

const DAYWORD = `(?:${DAYS_PL}|${DAY}|today|tomorrow|tonight|${[...TOMORROW].join('|')})`;
// A day comes next: "dinner 7 Friday".
const AHEAD = new RegExp(`^\\s+(?:on\\s+|this\\s+|next\\s+|every\\s+|each\\s+)?(?:(?:${DAYWORD}|weekdays?|weekends?|daily)(?![\\p{L}])|${MONTH}\\.?\\s*\\d|\\d{1,2}/\\d|every\\s)`, 'iu');
const LONG_MONTHS = ['january', 'february', 'april', 'august', 'september', 'october', 'november', 'december'];
const closeMonth = (w) => (w.length > 5 && !LONG_MONTHS.includes(w) ? LONG_MONTHS.find((m) => m[0] === w[0] && slips(w, m) <= (m.length > 6 ? 2 : 1)) : null);

// "Bus 7 in the morning" is a bus at 7, but nobody has "exam 2" at 2 in the morning.
const ALSO_AT = /(?<![\p{L}])(bus|train|lab|class|exam|quiz|test|midterm|final|court|field|lecture|session|game|match)\s+$/iu;
const doingIt = (before) => { const w = low(before).split(' ')[0]; return VERBS.has(w) && !/^(play|swim)$/.test(w); }; // "submit lab 3"
const onlyWhich = (before, h, part) => isLabel(before) && !(ALSO_AT.test(before) && (h >= 6 || (/afternoon|evening/.test(part) && /(bus|train|class)\s+$/i.test(before))) && !doingIt(before));
// "Exam 2 in the afternoon": exam 2, or an exam at 2?
const eitherOne = (before, next) => ALSO_AT.test(before) && /^\s+in the (afternoon|evening)/i.test(next) && !doingIt(before);
// Whether a number after this would only say which one: "chapter 5", "pages 1-10", "Jan 5", "take 2", "watch Toy Story 3".
const isLabel = (before) => {
  const [, w] = /(\p{L}+)\.?\s+(?:\d+\s*-\s*)?$/u.exec(before.toLowerCase()) || [];
  return !!w && (COUNTED.has(w) || NUMBERED.test(w) || w === 'take' || new RegExp(`^${MONTH}$`).test(w) || (/^\s*(watch|play|read)\s+\S+\s/i.test(before) && !goesOn(w) && !/^(at|by|around|from|until|till|kids?|baby|tv|games?|it)$/.test(w)));
};

// Straightens quotes and dashes, and puts misspelled days right ("wensday", "tommorow"), so
// everything after this knows them. was() turns a place in the tidied line into the same place in the
// line as typed: names are always cut from what was typed.
export function tidy(line) {
  let src = line;
  let place = Array.from({ length: line.length + 1 }, (_, i) => i);
  const swap = (re, fn) => {
    let out = '';
    const next = [];
    let from = 0;
    for (const m of src.matchAll(re)) {
      const to = fn(m);
      if (to == null || to === m[0]) continue;
      out += src.slice(from, m.index) + to;
      next.push(...place.slice(from, m.index));
      for (let i = 0; i < to.length; i++) next.push(place[m.index + Math.min(i, m[0].length)]);
      from = m.index + m[0].length;
    }
    if (!out) return;
    src = out + src.slice(from);
    place = [...next, ...place.slice(from)];
  };
  swap(/[\u2018\u2019\u02bc]/g, () => "'");
  swap(/[\u00a0\u202f\u2009\t\r\n\u200b\u200e\u200f\ufeff]/g, () => ' ');
  swap(/[\u2010-\u2015\u2212]/g, () => '-');
  swap(/[\uff10-\uff19]/g, (m) => String.fromCharCode(m[0].charCodeAt(0) - 0xfee0)); // \uff13pm
  swap(/(?<=\s)[\u00b7\u2022|\u2192\u00bb\u22c5](?=\s)/g, () => ','); // copied from a calendar: "Team sync \u00b7 Friday"
  swap(/(?<=\d)[\u00b7\u2022\u22c5](?=\d)/g, () => ', '); // "December 25\u22c53:00"
  swap(/(?<=\d{4}-\d\d-\d\d)T(?=\d\d:\d\d)/g, () => ' ');
  swap(/(?<=\d\s?[ap]\.?m)\/(?=\d)/gi, () => ', '); // "8am/8pm"
  swap(/(?<=(?<![\p{L}\p{N}])(?:\d+x?|x|times?|hrs?|hours?|mins?|minutes?|pages?|miles?))\/(?=(?:day|wk|week|mo|month|night|yr|year)(?![\p{L}]))/giu, () => ' a '); // "2 hrs/day"
  // Halves: "1\u00bd hours", "1 1/2 hours", "1/2 hour"
  swap(/(?<=\d)\s?\u00bd|(?<=\d)\s1\/2(?=[\s-]*(?:hours?|hrs?)(?![\p{L}]))/giu, () => '.5');
  swap(/(?<![\p{L}\p{N}./])(?:\u00bd|1\/2)(?=[\s-]*(?:an?\s+)?(?:hours?|hrs?)(?![\p{L}]))/giu, () => 'half');
  // The exam, not Saturday: "every Friday SAT prep", "sat test Jan 9". In small letters only with another day there.
  swap(/(?<![\p{L}\p{N}])SAT(?=\s+(?:class|course|practice|study|math|reading|review|book|words|prep|test(?!\s+(?:drive|run))|exam|tutor|tutoring|scores?|registration|vocab)(?![\p{L}]))/gu, (m) => `${m[0]}s`);
  swap(/(?<![\p{L}\p{N}])[Ss]at(?=\s+(?:prep|test(?!\s+(?:drive|run))|exam|tutor|tutoring|scores?|registration|vocab)(?![\p{L}]))/gu, (m) => (
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${DAYWORD}|${MONTH}\\.?\\s*\\d|\\d{1,2}/\\d)`, 'iu').test(src.slice(0, m.index) + src.slice(m.index + 3)) ? `${m[0]}s` : null));
  swap(new RegExp(`(?<=\\s)/(?=\\s+(?:${DAYWORD}|\\d{1,2}(?::\\d\\d)?\\s*[ap]m))(?<!${DAYWORD}\\s+/(?=\\s+${DAYWORD}))`, 'giu'), () => ',');
  // "Ten at night", "8:30 in the morning"
  swap(new RegExp(`(?<![\\p{L}\\p{N}:./]|(?:past|after|to|till|til)\\s)(\\d{1,2}(?::\\d{2})?|${WORDNUM})(?:\\s*o'?clock)?\\s+(?:in\\s+the\\s+(morning|afternoon|evening)|at\\s+(night))(?![\\p{L}'])`, 'giu'), (m) => {
    const [h, min = '00'] = String(NUMBERS[m[1].toLowerCase()] ?? m[1]).split(':');
    const part = (m[2] || m[3]).toLowerCase();
    if (onlyWhich(src.slice(0, m.index), h, part)) return null; // "read chapter 5 in the morning"
    if (h < 1 || h > 12 || (part === 'evening' && (h < 4 || h > 11)) || (part === 'afternoon' && h > 6 && h < 12)) return null;
    return `${Number(h)}:${min}${part === 'morning' || (part === 'night' && (h < 5 || Number(h) === 12)) ? 'am' : 'pm'}`;
  });
  swap(/[\p{L}\p{N}]+/gu, (m) => {
    const w = m[0].toLowerCase();
    const rest = src.slice(m.index + m[0].length);
    if (/^('s|-\p{L})/u.test(rest)) return null;
    if (w in TYPOS) return TYPOS[w];
    if (w in SHORTHAND) return SHORTHAND[w];
    if (!/^\p{L}+$/u.test(w)) return null;
    const near = closeDays(w);
    if (near.length === 1) return near[0];
    return /^\s*\d/.test(rest) || /\d\s*$/.test(src.slice(0, m.index)) ? closeMonth(w) : null;
  });
  // "fri3pm", "friday-3pm", "dentist-friday 3pm", "gym@6pm"
  swap(new RegExp(`(?<![\\p{L}\\p{N}])${DAYWORD}(?=\\d)`, 'giu'), (m) => `${m[0]} `);
  swap(new RegExp(`(?<=(?<![\\p{L}\\p{N}])${DAYWORD})[-/:](?=(?:${CLOCK}|\\d{1,2}:\\d{2})${END})`, 'giu'), () => ' ');
  swap(new RegExp(`(?<=(?<![\\p{L}\\p{N}])${DAYWORD})-(?=${PARTS}(?![\\p{L}]))`, 'giu'), () => ' '); // "saturday-night"
  swap(new RegExp(`(?<=\\p{L}{4})(?<!${DAYWORD})[-:/](?=${DAYWORD}${END})`, 'giu'), () => ' ');
  swap(new RegExp(`(?<=\\p{L}{2})(?<!${DAYWORD})[-:/](?=(?:${DAY}\\s+(?:at\\s+)?\\d|\\p{L}{3,6}day${END}))(?=${DAYWORD})`, 'giu'), () => ' ');
  swap(/(?<=(?<![\p{L}\p{N}])\d{1,2}(?::\d{2})?[ap]m)-(?!ish|noon|mid|late|close)(?=\p{L})/giu, () => ' '); // "3pm-call mom"
  swap(/(?<=[\p{L}\p{N}])@(?=\d)/gu, () => '@ ');
  return { src, was: (i) => place[i] };
}

// "Saturday 6pm to Sunday 10am": from one day into another.
const ACROSS = new RegExp(`(?<![\\p{L}])(${DAY})\\s+(?:at\\s+)?(?:${CLOCK}|\\d{1,2}(?::\\d\\d)?)\\s*(?:-|to|until|till|til|thru|through)\\s*(${DAY})\\s+(?:at\\s+)?(?:${CLOCK}|\\d{1,2}(?::\\d\\d)?)(?![\\p{L}\\p{N}])`, 'iu');
export const across = (src) => { const m = ACROSS.exec(src); return !!m && dayOf(m[1]) !== dayOf(m[2]); };

/* ---------- Walking the line ---------- */

const GLUE = new Set(['at', 'on', 'by', 'due', 'for', 'from', 'is', 'are', 'until', 'till', 'til', 'through', 'thru', 'starting', 'beginning', 'before', 'after', 'around', 'about', 're', 'regarding', 'abt', 'and', 'or', '&', '/', 'deadline', 'since', 'exactly']);
// Several words that do one job. '~' trails the part before it.
const PHRASES = [
  [/^(?:due\s+)?(?:(?:on|by) or before|no later than|not later than)(?![\p{L}])/iu, 'by', true], [/^due (?:by|at)(?![\p{L}])/iu, 'by', true], [/^due on(?![\p{L}])/iu, 'due', true], [/^deadline(?: is|:)?(?![\p{L}])/iu, 'due', true, (x) => !x.acting()],
  // Where a repeat starts and ends: "every Saturday 9am starts Jan 9"
  [/^(?:starts?|starting|begins?|beginning|commencing)(?: on| in)?(?= )/iu, 'starting', false, (x, rest) => x.repeating() && DATE_NEXT.test(rest)],
  [/^(?:ends?|ending|finish(?:es|ing)|stops?|stopping|done|over|expires?|runs? (?:until|through|till?)|(?:final|last) (?:class|day|session|game|one|practice))(?: on| is)?(?= )/iu, 'until', false, (x, rest) => x.repeating() && DATE_NEXT.test(rest)],
  // "Early Friday morning", "sometime Friday", "repeats daily"
  [/^(?:early|late)(?= )/iu, 'exactly', false, (x, rest) => new RegExp(`^\\s+(?:on\\s+)?${DAYWORD}\\s+${PARTS}(?![\\p{L}])`, 'iu').test(rest)],
  [/^sometime(?= )/iu, 'exactly', false, (x, rest) => AHEAD.test(rest)],
  [/^sometime(?![\p{L}])/iu, '~', false, (x) => x.prev()?.t === 'date'],
  [/^(?:repeats?|repeating|recurring)(?= )/iu, 'exactly', false, (x, rest) => /^\s+(every|each|daily|nightly|weekly|biweekly|monthly|yearly|annually)(?![\p{L}])/iu.test(rest)],
  [/^at (?:about|around|like)(?= )/iu, 'at'], [/^by (?:about|around)(?= )/iu, 'by'],
  [/^(?:at the latest|sharp|or so|on the dot)(?![\p{L}])/iu, '~'], [/^exactly(?![\p{L}])/iu, '~', false, (x) => ['date', 'time'].includes(x.prev()?.t)],
  // "Meeting is now Thursday 2pm"
  [/^(?:is |are )?now(?= )/iu, 'is', false, (x, rest) => !!x.prev() && (AHEAD.test(rest) || timeNext(rest) || /^\s+at\s+\d/i.test(rest))],
];
const DATE_NEXT = { test: (rest) => AHEAD.test(rest) || new RegExp(`^\\s+(?:in\\s+${COUNT}\\s+${UNIT}|${MONTH})(?![\\p{L}])`, 'iu').test(rest) };
const HOUR_AFTER = new Set(['at', '@', '~', 'around', 'by', 'from', 'until', 'till', 'til', 'before', 'after', 'due', 'exactly']);
// Words before "last Friday" or the like, which is a day that's gone.
const GONE = new Set(['last', 'past', 'previous', 'yesterday']);
const TITLE = /(?<![\p{L}])(dr|mr|mrs|ms|miss|prof|professor|coach|aunt|uncle)\.?\s*$/iu;
const STREET = /^\s+(?:(?!(?:at|and|to|in|on|with|for)\s)[\p{L}\d.]+\s+){0,2}(street|st|ave|avenue|road|rd|blvd|boulevard)(?![\p{L}])/iu;
const LANE = /^\s+(?!(?:at|and|to|in|on|with|for|town|city|study|team|mess)\s)[\p{L}.]+\s+(drive|lane|ln|hall|building)(?![\p{L}])/iu;
const NO_LENGTH_BEFORE = new Set(['every', 'each', 'in', 'within', 'under', 'over', 'per', 'than', 'the', 'last', 'next', 'a', 'to', 'sub', 'at', 'least', 'most']);
const NO_LENGTH_AFTER = /^\s*(before|after|from|away|late|early|earlier|later|ago|old|left|per week|notice|a week|each(?! (?:day|night|morning|afternoon|evening|week)))(?![\p{L}])/iu;
// "Read 20 min before bed" is 20 minutes of reading; "leave 30 min before class" isn't.
const SPENT = /^(read|study|walk|run|practice|stretch|meditate|nap|journal|clean|tidy|write|draw|swim|bike|play|exercise|pray|piano|guitar|workout|homework|yoga|cardio|reading|studying|treadmill)$/;
const CHANGED = /(?<![\p{L}])(extend|extended|shorten|shortened|delay|delayed|postpone|postponed|(push|pushed|move|moved|set)\s.{0,60}back)(?![\p{L}])/iu; // "push meeting back 30 min"
// A phone number, unless both halves could be times (700-1500).
const PHONE = /(?:\d{3}[-.\s])?\d{3}[-.]\d{4}(?![\p{L}\p{N}])/uy;
const isPhone = (t) => t.length > 8 || t.split(/[-.]/).some((n) => Number(n.slice(-2)) % 15 || Number(n.slice(0, -2)) > 23);
// Numbers beside these are degrees, weights and prices: "bake chicken at 350", "bench at 155".
const AMOUNTS = /(?<![\p{L}])(bake|roast|broil|preheat|oven|heat|grill|cook|smoke|fry|air ?fry|squats?|bench|deadlifts?|press|curls?|lift|weigh|sell|sold|buy|list|stock|rate|score|budget|bid|offer|save|balance|rent|speed|temp|thermostat)(?![\p{L}])/iu;
// "Pay Sam Friday 100" is a hundred dollars. A bill is, and Bill isn't.
const MONEY = /(?<![\p{L}])(pay|paid|payment|venmo|zelle|cash ?app|insurance|tuition|deposit|donat(?:e|ion)|withdraw|owes?|savings|transfer|visa|mastercard|amex|electric|mortgage|loan|fare|price|cost|refund|rent (?:due|check|payment))(?![\p{L}])/iu;
const A_BILL = /(?<![\p{L}])(?<!(?:with|call|text|email|meet|see|and|tell|ask)\s)bills?(?![\p{L}])/u;
// The same for what's bought, taken or come to: "9am - 3 days", "5pm - 8 tickets".
const HOW_MANY = /^\s+(days|weeks|months|tickets?|orders?|guests?|students?|tablets?|pills?|sessions?|seats?|spots?|copies|items?|players?|questions?)(?![\p{L}])/iu;
export const MEASURE = /^\s+(pages?|pg|miles?|mi|km|k|dozens?|coats?|lbs?|pounds?|ounces?|oz|kg|grams?|cups?|gallons?|quarts?|packs?|boxes|box|bags?|loads?|inch|ft|foot|feet|yards?|rounds?|sets?|reps?|laps?|parts?|person|people|piece|ring|star|day|week|month|year|hours?|minutes?|mins?|hrs?|glass|bottles?|cans?|rolls?|scoops?|slices?|nights?|kids|adults|guests|more|or|percent|dollars?|bucks|of|x|push|pull|sit|jumping)(?![\p{L}])/iu;
const CLEAR_TIME = new RegExp(`(?<![\\p{L}\\p{N}:-])(?:\\d{1,2}(?::\\d{2})?\\s*(?:-|to)\\s*\\d{1,2}(?::\\d{2})?(?:\\s*[ap]\\.?m)?(?!-)|\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m|\\d{1,2}:\\d{2}|(?:at|@)\\s*\\d{1,2}(?=\\s*$|\\s+(?:${DAYWORD}|on|for|with|in|and)(?![\\p{L}]))|noon|midnight)(?![\\p{L}\\p{N}])`, 'iu');
// Often numbered, but also things that happen at an hour: "exam 2", "game 3".
export const NUMBERED = /^(exams?|midterms?|tests?|finals?|games?|modules?|weeks?|sessions?|ones?|interviews?|shots?|flights?|class|classes|route|iphone|ps|xbox|windows|part|season|episode|sale|round|lectures?)$/;
const ALARM = /(?<![\p{L}])(alarm|wake|wake me up|scheduled|(?:alarm|timer|meeting|call|appointment|appt|interview|lunch|dinner)\s+(?:is\s+)?set)\s+(?:me\s+)?(?:up\s+)?for\s*$/iu;
// "Movers set for 9", but not "gift set for 3"
const setFor = (before) => { const w = /(\p{L}+)\s+(?:is\s+|are\s+)?set\s+for\s*$/iu.exec(before)?.[1].toLowerCase(); return !!w && (goesOn(w) || CLUES.office.test(w) || w === 'surgery'); };
const FOR_AN_HOUR = /(?<![\p{L}])(appointment|appt)\s+for\s*$/iu;
const FOR_WHOM = /(?<![\p{L}])(tee time|(couples?|group|family|nails?|spa|massage|facial)\s(?:\p{L}+\s)?(appointment|appt))\s+for\s*$/iu; // at 4, or for 4 people?
const TIMED_THING = /(?<![\p{L}])(plank|hold|goal|pace|splits?|timer|video|clip|5k|10k|marathon|sprints?|under|sub|pr)(?![\p{L}])/iu;
export const MOVED = /^(moved|pushed|bumped|rescheduled|changed|switched|delayed|postponed)$/;
const PEOPLE = /^(john|mark|luke|james|peter|ruth|samuel|timothy|tim|daniel|dan|joel|amos|matt|matthew|esther|joshua|titus|jude|gal|phil|jonah|micah|job|ezra|jeremiah|isaiah|gen|jer)$/;

export const solid = (t) => t.t !== 'w' && t.t !== 'g' && t.t !== 'p';

const nextWord = (s) => low(s).split(' ')[0].replace(/[^\p{L}\p{N}/&:'-]/gu, '');
const joins = (s) => CONNECTORS.has(nextWord(s)) || /^(and|or|&|to|every|each|sharp|or so|weekly|daily)$/.test(nextWord(s));
// Whether what comes next is something that happens or gets done, so the number before it is its hour.
const happens = (s) => { const w = nextWord(s); return (goesOn(w) && (!/[^s]s$/.test(w) || /^(drinks|pilates|groceries|errands|fireworks|finals)$/.test(w))) || VERBS.has(w) || ACTIVITIES.has(w) || w === 'work'; }; // not "3 meetings"
// "5 practice problems", "2 interview questions": so many of something, whatever the first word is.
const several = (s) => {
  const list = [];
  for (const w of low(s).split(' ')) { if (!/^\p{L}+$/u.test(w) || CONNECTORS.has(w) || /^(and|or|to|due)$/.test(w) || w in DAYS || list.length > 3) break; list.push(w); }
  const last = list[list.length - 1];
  if (list.length < 2 || !/[^s]s$/.test(last) || /^(drinks|groceries|errands|fireworks|finals|plans|lessons)$/.test(last)) return false; // "7 dinner plans"
  if (/^\p{Lu}/u.test(s.trim().split(/\s+/)[list.length - 1])) return false; // "7 dinner Joe's"
  return !VERBS.has(list[0]) || /^(practice|thank|test|wash|call)$/.test(list[0]); // "5 thank you cards", but "5 pick up kids"
};
// "Pick up Leo 3", "dinner Kim 7", "client call 2", "flight 7": the hour it's at, or part of the name?
function atTheEnd(out, w) {
  const all = out.filter((t) => t.t === 'w').map((t) => t.w);
  if (NUMBERED.test(w) && all.length > 1 && !(w === 'interview' || w === 'flight')) return false;
  if (all.length === 1) return /^(flight|interview|practice|work|piano|guitar|run|swim|nap)$/.test(w);
  if (/^(size|sizes|version|type|plan|option|people|times|of|the)$/.test(w) || all.length > 6) return false;
  if (w === 'call' || (w === 'hands' && all.includes('all')) || /^(interview|flight)$/.test(w)) return true;
  return /^(call|meet|drop|facetime)$/.test(all[0]) || (all[0] === 'pick' && all[1] === 'up') || (goesOn(all[0]) && !NUMBERED.test(all[0]) && !VERBS.has(all[0]) && all.length < 5);
}
const DAY_LATER = new RegExp(`\\s${DAYWORD}(?![\\p{L}])`, 'iu');

// off(s, e): whether that stretch of the line was put back into the name and isn't to be read.
export function scan(src, ctx, off = () => false) {
  const out = [];
  let i = 0;
  const prev = () => out[out.length - 1];
  const [amounts, money, changed] = [AMOUNTS.test(src), MONEY.test(src) || A_BILL.test(src), CHANGED.test(src)];
  const x = {
    ...ctx,
    prev,
    changed,
    repeating: () => out.some((t) => t.t === 'repeat'),
    found: () => out,
    first: () => (out.find((t) => t.t === 'w') || out[0])?.w || '',
    // "Confirm deadline", "check scholarship deadline", "the deadline is Friday": the deadline is what it's about.
    acting: () => VERBS.has(prev()?.w) || /^(extend|meet|miss|confirm|check|look|email|call|ask|find|move|push|remind|note|review|see|set|add|text|know|update|change)$/.test(x.first()) || (/^(the|my|our)$/.test(prev()?.w) && (out.length === 1 || VERBS.has(out[out.length - 2]?.w))),
    // Whether a number on its own is an hour: 'yes' after "at", "by" and the like, a day or a repeat;
    // 'near' after something people go to, with the day later ("trivia 8 at the pub Thursday");
    // 'maybe' just before a day ("dinner 7 Friday", but also "Toy Story 3 tonight") or at the very end
    // of a line that started with one ("tmrw dentist 3").
    hourHere: (digit, m, c) => {
      const p = prev();
      const w = p?.w || '';
      const n = m[1];
      const packed = /^\d{3,4}$/.test(n);
      const onHalf = packed && /(15|30|45)$/.test(n);
      const beside = p && ['date', 'part', 'repeat'].includes(p.t);
      const end = !m.next.trim();
      const noun = /^\s+\p{L}/u.test(m.next) && !AHEAD.test(m.next) && !joins(m.next);
      if (/ish$/i.test(m[0]) || (/^0\d{3}$/.test(n) && c.v != null)) return 'yes'; // 5ish, 0800
      if (packed || /\./.test(m[0])) {
        if (money && w !== 'at') return ''; // "pay Sam Friday 100"
        // "Cook dinner at 530", but "bake chicken at 350"
        if (amounts) return packed && ((beside && /(00|15|30|45)$/.test(n)) || (HOUR_AFTER.has(w) && onHalf && !(c.am >= 60 && c.am < 300))) ? 'maybe' : '';
        if (w === 'due' && !/^(1159|2359)$/.test(n) && !p.at) return ''; // "rent due 1200"
        if (noun && !beside) return ''; // "1245 Broadway"
      }
      // "Set an alarm for 7", "meeting set for 3 tomorrow"; not "table for 4"
      if (w === 'for' && digit && (ALARM.test(m.before) || setFor(m.before) || (FOR_AN_HOUR.test(m.before) && !FOR_WHOM.test(m.before) && !CLEAR_TIME.test(m.next))) && (end || AHEAD.test(m.next) || joins(m.next)) && !MEASURE.test(m.next)) return 'yes';
      if (w === 'for' && digit && FOR_WHOM.test(m.before) && !CLEAR_TIME.test(m.next) && (end || AHEAD.test(m.next))) return 'maybe';
      if (HOUR_AFTER.has(w) && !(/^\s+(due|by)(?![\p{L}])/iu.test(m.next) && w !== 'at')) return 'yes';
      if (/^\s+(in the (morning|afternoon|evening)|at night)(?![\p{L}])/iu.test(m.next) && digit && isLabel(m.before)) return eitherOne(m.before, m.next) ? 'maybe' : ''; // "read chapter 5 in the morning"
      if (/^\s+(in the (morning|afternoon|evening)|at night)(?![\p{L}])/iu.test(m.next)) return 'yes';
      if (!p) return '';
      if (digit && w === 'to' && MOVED.test(out[out.length - 2]?.w) && !MEASURE.test(m.next) && (end || AHEAD.test(m.next) || joins(m.next))) return 'maybe'; // "meeting moved to 4 tomorrow"
      if (digit && w === ',' && /^\d{1,2}\.\d\d$/.test(n) && end && !money && out[out.length - 2]?.t === 'date') return 'yes'; // "lunch Thursday, 12.30"
      if (!digit) return p.t === 'date' && (end || joins(m.next)) ? 'yes' : ''; // "dinner Friday seven"
      const clear = out.some((t) => t.t === 'time' && t.how !== 'bare') || CLEAR_TIME.test(m.next)
        || (NUMBERED.test(w) && AHEAD.test(m.next) && /\s\d{1,2}\s*$/.test(m.next) && !new RegExp(`${MONTH}\\.?\\s*\\d{1,2}\\s*$`, 'i').test(m.next)); // "exam 2 Friday 9"
      if (c.v != null) { // 1415, 14.30
        if (clear || noun || !/^(\d{4}|\d\d\.\d\d)$/.test(n) || (COUNTED.has(w) && w !== 'bus')) return '';
        if (beside || AHEAD.test(m.next)) return w === 'bus' || /\./.test(n) ? 'maybe' : 'yes';
        return end && goesOn(w) ? 'maybe' : '';
      }
      if (/^\s+(due|by)(?![\p{L}])/iu.test(m.next) || clear) return ''; // "essay 2 due Friday", "exam 2 Friday 9am"
      if (beside && happens(m.next)) return MEASURE.test(m.next) || several(m.next) ? 'maybe' : 'yes'; // "tomorrow 6 drinks with Ana", "tomorrow 9 pack"
      if (/^\s+\p{L}{2,}[^s\s]s(?![\p{L}])/iu.test(m.next) && !/^\s+\p{L}+ics\s/iu.test(m.next) && !AHEAD.test(m.next)) return beside && onHalf ? 'maybe' : ''; // "due Friday 5 pages"
      if (MEASURE.test(m.next)) return '';
      if (beside) return money || (noun && !happens(m.next)) ? 'maybe' : 'yes';
      if (w === 'bus' && onHalf && AHEAD.test(m.next)) return 'maybe'; // the 730, or the bus at 7:30?
      if (w === ',' && !money && AHEAD.test(m.next) && !/\d\s*$|(?<![\p{L}])(and|or)\s*$/u.test(m.before.replace(/\s*,\s*$/, ''))) return 'maybe'; // "dinner at Lola's, 8 tonight"
      if (COUNTED.has(w) || /^(for|of|to|the|a|an|than|and|&|\$)$/.test(w) || p.t === 'time' || p.t === 'p') return '';
      if (AHEAD.test(m.next)) return 'maybe';
      if (out.some((t) => t.t === 'date')) return end ? 'maybe' : '';
      if (out.some((t) => solid(t))) return '';
      // "Dinner 7", "trivia 8 at the pub Thursday", "call mom 530", "meds 8"
      if (goesOn(w) && !NUMBERED.test(w) && !VERBS.has(out[0].w) && (end || /^\s+(with|w\/|at|in|for)(?![\p{L}])/iu.test(m.next) || DAY_LATER.test(m.next))) return DAY_LATER.test(m.next) ? 'near' : 'maybe';
      if (end && !packed && n <= 12 && atTheEnd(out, w)) return 'maybe';
      return end && ((onHalf && !NUMBERED.test(w)) || (!packed && /^(up|bed|bedtime|meds|there|leave|alarm)$/.test(w))) ? 'maybe' : '';
    },
  };
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    const rest = src.slice(i, i + 40).toLowerCase();
    const free = i === 0 || START.test(src[i - 1]);
    const fixed = free && NAMES.find((n) => rest.startsWith(n) && !/^([\p{L}\p{N}]|:\d)/u.test(rest.slice(n.length))
      && !(TITLES.has(n) && (n.endsWith('tomorrow') || /^\s+[\p{L}\p{N}]/u.test(rest.slice(n.length))) && !/^(watch|see|play|to|stream|rent)$/.test(prev()?.w)));
    if (fixed) { out.push({ t: 'w', w: fixed, name: fixed, s: i, e: i + fixed.length }); i += fixed.length; continue; }
    PHONE.lastIndex = i;
    const phone = free && PHONE.exec(src)?.[0];
    if (phone && isPhone(phone)) { out.push({ t: 'w', w: phone, phone: true, s: i, e: i + phone.length }); i += phone.length; continue; }
    let best = null;
    if (free) {
      for (const [re, make] of PIECES) {
        re.lastIndex = i;
        const m = re.exec(src);
        if (!m || (best && m[0].length <= best.e - best.s) || off(i, i + m[0].length)) continue;
        m.next = src.slice(i + m[0].length);
        m.before = src.slice(0, i);
        const made = make(m, x);
        if (!made) continue;
        const part = { ...made, s: i, e: i + m[0].length, raw: m[0] };
        if (fits(part, out, src, changed)) best = part;
      }
      if (!best) best = eitherDay(src, i, ctx, off);
    }
    if (best) { out.push(best); i = best.e; continue; }
    const phrase = free && PHRASES.map(([re, w, due, when]) => {
      const m = re.exec(src.slice(i, i + 40));
      return [m && (!when || when(x, src.slice(i + m[0].length))) ? m : null, w, due];
    }).find(([m]) => m);
    if (phrase) { out.push({ t: 'g', w: phrase[1], due: phrase[2], at: / at$/i.test(phrase[0][0]), s: i, e: i + phrase[0][0].length }); i += phrase[0][0].length; continue; }
    const smile = free && /^[:;]-?[)(DP](?![\p{L}\p{N}])/u.exec(src.slice(i, i + 4));
    if (smile) { out.push({ t: 'p', w: smile[0], face: true, s: i, e: i + smile[0].length }); i += smile[0].length; continue; }
    if (/[,;:()[\]!?~@/]/.test(src[i]) || (/[-.]/.test(src[i]) && !/[\p{L}\p{N}]/u.test(src[i + 1] || '')) || (src[i] === '-' && prev()?.e === i)) {
      out.push({ t: src[i] === '/' ? 'g' : 'p', w: src[i], s: i, e: i + 1 });
      i++;
      continue;
    }
    const word = src.slice(i).match(/^[^\s,;()[\]!?]+/)[0].replace(/(?<=.)[:.@]+$/, '');
    const w = word.toLowerCase();
    // An emoji on its own stands nowhere and joins nothing. Neither does a #tag that isn't a category.
    const letters = /[\p{L}\p{N}$]/u.test(w);
    out.push({ t: GLUE.has(w) && !(w === 'deadline' && x.acting()) ? 'g' : letters ? 'w' : 'p', w, tag: /^#\p{L}/u.test(w), face: !letters && /\p{Extended_Pictographic}/u.test(w), kept: off(i, i + word.length), s: i, e: i + word.length });
    i += word.length;
  }
  return out;
}

// "Thuesday" could be two days, so both are offered.
function eitherDay(src, i, { today }, off) {
  const m = /^[\p{L}]+/u.exec(src.slice(i));
  if (!m || /^('s|-\p{L})/u.test(src.slice(i + m[0].length)) || off(i, i + m[0].length)) return null;
  const near = closeDays(m[0]);
  if (near.length < 2) return null;
  const c = near.flatMap((d) => (d === 'tomorrow' ? [addDays(today, 1)] : d === 'tonight' ? [today] : weekdays(dayOf(d), '', today)));
  return { t: 'date', c, weak: true, dow: true, byName: true, s: i, e: i + m[0].length, raw: m[0] };
}

// Whether a part can be what it looks like, given the words around it. May mark it weak.
function fits(a, out, src, changed) {
  const last = out[out.length - 1];
  const p = last?.t === 'p' && last.w === '.' ? out[out.length - 2] : last; // "ch. 4-6"
  const w = p?.t === 'w' || p?.t === 'g' ? p.w : '';
  const next = src.slice(a.e);
  if (['cat', 'except'].includes(a.t)) return true;
  if (GONE.has(w) && a.t !== 'repeat') return false;
  if (w === 'but' && a.t === 'date' && /(day|days|time|anytime)\s+but\s+(on\s+)?$/i.test(src.slice(0, a.s))) return false; // "any day but Friday"
  if (/noon$/i.test(a.raw) && (TITLE.test(src.slice(0, a.s)) || (/^Noon$/.test(a.raw) && p && /^\s+\p{Lu}\p{Ll}/u.test(next)))) return false; // "Dr. Noon", "call Noon Patel"
  // SAT in capitals could be the exam or the day, and MON and SUN stand out too. ("SAT prep" is settled in tidy.)
  if (a.dow && /^(SAT|MON|SUN)$/.test(a.raw) && src !== src.toUpperCase()) {
    if (a.raw === 'SAT' && (/^(study|studying|for|the|take|taking|retake|practice|prep|register|digital|psat|my|her|his|about)$/.test(w) || (!w && !p && !CLEAR_TIME.test(next)) || out.some((t) => t.t === 'date') || AHEAD.test(next))) return false;
    a.weak = true;
  }
  if (a.t === 'length') {
    if (/^\s*[ap]\.?m(?![\p{L}])/iu.test(next)) return false; // "1 hour 5 pm"
    if (/\sMinutes$/.test(a.raw) || (w === 'watch' && /^60 min/i.test(a.raw))) return false; // the show
    const doing = /^an?$/.test(w) && (ACTIVITIES.has(nextWord(next)) || /^(meeting|appointment|class|lesson|interview|rehearsal|massage|shift|training|seminar|webinar|sync|standup|consultation)$/.test(nextWord(next))); // "a thirty minute run"
    if (changed || /4H$/.test(a.raw)) return false; // 4H, the club
    if (out.length === 1 && /^(invoice|log|bill|submit|record|enter|report|claim|clock)$/.test(w)) return false; // "log 2.5 hours"
    if (/^for\s.*(hour|hr|min|minute)$/i.test(a.raw) && /^(drive|flight|trip|ride|train|bus|shift|layover|wait|delay|car|plane|road|hike)$/.test(nextWord(next)) && !/^(go|going|gone)$/.test(w)) return false; // "snacks for 3 hour drive"
    if (NO_LENGTH_AFTER.test(next) && !(/^\s*(before|after)\s/i.test(next) && (SPENT.test(w) || SPENT.test(out.find((t) => t.t === 'w')?.w)))) return false;
    if (/^\s*(before|after)\s/i.test(next) && !SPENT.test(w)) a.weak = true; // "walk the dog 30 min after dinner": for 30 minutes, or half an hour after?
    return !(!/^for\s/i.test(a.raw) && NO_LENGTH_BEFORE.has(w) && !doing) && !(a.article && /^[$\d]/.test(w));
  }
  if (a.t === 'time') {
    if (/^\s*(am|pm)(?![\p{L}])/iu.test(next)) return false;
    // "Problem 5a", "gate 12a"
    if (/^\d{1,3}a$/i.test(a.raw) && SUBJECTS.has(w)) return false; // "math 1a"
    if (/^\d{1,2}[ap]$/i.test(a.raw)) {
      if (COUNTED.has(w) && !/s$/.test(w)) return false;
      if (!(HOUR_AFTER.has(w) || EVENT_WORDS.has(w) || (p && solid(p)) || (/p$/i.test(a.raw) && (p || AHEAD.test(next))))) a.weak = true;
    }
    if (/^\d+$/.test(a.raw) && (STREET.test(next) || ((a.raw.length > 2 || out.some((t) => t.t === 'time')) && LANE.test(next)))) return false; // "at 340 June Street"
    if (a.range && (MOVED.test(w) || (w === 'from' && MOVED.test(out[out.length - 2]?.w)))) { // "moved from 2pm to 3pm"
      Object.assign(a, { from: a.from.v == null && a.to.v != null && a.to.how === 'bare' ? a.from : a.to, to: undefined, range: false, weak: true, how: a.to.how });
    }
    if (!a.range && /^\d{1,2}:\d\d$/.test(a.raw) && TIMED_THING.test(src) && !out.some((t) => t.t === 'date') && !AHEAD.test(next)) a.weak = true; // "hold plank 1:30"
    if (a.range && /^\d{3,4}\s*-\s*\d{3,4}$/.test(a.raw) && /^(read|do|finish|review)$/.test(w)) return false; // "read 100-120"
    if (a.how !== 'said' && a.how !== 'midnight') {
      if (VERSES.has(w)) {
        // Exodus 3:16, and "call Phil 3:30"
        if (a.how === 'bare' || !PEOPLE.test(w) || a.from.odd) return false;
        a.weak = true;
      } else if (!a.range && a.how === 'bare' && eitherOne(src.slice(0, a.s), next)) {
        a.weak = true;
      } else if (COUNTED.has(w) && (a.how === 'bare' || /^\d{3,4}\s*-\s*\d{3,4}$/.test(a.raw)) && !a.led) {
        // "Lab 2-5", but "chem lab 2-5"; and "court 9-11 Friday" is an hour or two there
        const doer = VERBS.has(out.find((t) => t.t === 'w')?.w) && !NOT_DOING.test(src);
        const place = (/^(field|court|studio|room|screen|rounds|kart)$/.test(w) || (/^(table|set|homework|hw)$/.test(w) && !doer && !/problem\s+set\s*$/i.test(src.slice(0, a.s)))) && (AHEAD.test(next) || out.some((t) => t.t === 'date'));
        const team = w === 'team' && !MEASURE.test(next);
        if (!(place || team || /^(lab|day|lesson)$/.test(w)) || !a.range) return false;
        a.weak = place || out.length < 2;
      }
      if (a.from.odd || a.to?.odd) a.weak = true;
      if (a.range && a.how === 'bare' && /^[a-z]{1,3}\d+$/.test(w)) return false; // "p45 1-10"
      if (!a.range) a.prevWord = w;
      a.moved = w === 'to' && MOVED.test(out[out.length - 2]?.w);
      // "2-4 people", "problems 2-10": numbers in a row are hours only in the right company (see quick.js).
      if (a.range && !a.led && /^\d/.test(a.raw) && a.how === 'bare') {
        a.numbers = true;
        a.quantity = MEASURE.test(next) || (!/^\s+(rm|room|bldg|building|hall|online|field|court)(?![\p{L}])/iu.test(next) && /^\s+[\p{L}]/u.test(next) && !AHEAD.test(next) && !joins(next) && !happens(next) && !happens(next.replace(/^\s+\S+/, '')));
        a.prevWord = w;
      }
    }
  }
  if (a.t === 'date' && a.dashed && !timeNext(next) && (AHEAD.test(next) || /\d$/.test(w) || out.some((t) => t.t === 'date'))) return false; // "vocab 1-20 Friday"
  if (a.t === 'date' && a.dashed && (COUNTED.has(w) || /[^s]s$/.test(w) || /^\s+(people|even|odd|min)/iu.test(next) || (/^\s+\p{L}/u.test(next) && !joins(next) && !AHEAD.test(next)))) return false; // "pages 5-25"
  // "Mass at St Patrick's", "watch Halloween", "watch Bill Nye"
  if (a.soft && !/eve$|day$/i.test(a.raw) && ((/^st/i.test(a.raw) && w === 'at') || w === 'watch' || (/^nye$/i.test(a.raw) && w === 'bill'))) return false;
  if (a.soft && /^(lunar|chinese|jewish|persian|islamic|orthodox|fiscal|greek|tamil)$/.test(w)) return false; // another day entirely
  if (a.fraction) {
    if (w === 'by' && /^\s*(cut|reduce|increase|raise|lower|scale|multiply|divide|shrink)\s/i.test(src)) return false; // "cut recipe by 1/2"
    if (/^\s+(of|cup|cups|gallon|inch|in(?!\s+the\s)|mile|lb|pound|pounder|off|price|day|marathon|tsp|tbsp|full|empty|done|way)(?![\p{L}])/iu.test(next)) return false;
    if (/^(7\/11|9\/11)$/.test(a.raw) && (!a.near || w === 'at') && !/^(on|by|due)$/.test(w) && !timeNext(next) && p?.t !== 'time') return false;
    if (/\/16$/.test(a.raw) && /(?<![\p{L}])(drill|bit|wrench|socket|bolt|screw|nut)(?![\p{L}])/iu.test(src)) return false;
    if (/\/(5|10)$/.test(a.raw) && !/^(by|due|on|before)$/.test(w) && !timeNext(next)) {
      if (/(?<![\p{L}])(rate|rated|score|scored)(?![\p{L}])/iu.test(src)) return false; // "rate movie 4/5"
      if (/^(got|grade|review|paid)$/.test(w)) a.weak = a.unclear = true; // "Q3 review 1/5"
    }
  }
  if (a.nth && (ORDINAL_OF.test(next) || /^\s+(?:and|&)\s+\p{Lu}/u.test(next))) return false; // "due 4th period", "4th and Main"
  if (a.t === 'date' && /^\.(com|net|org|io|co)(?![\p{L}])/iu.test(next)) return false; // Monday.com
  if (a.t === 'time' && a.from?.v == null && /^(under|sub)$/.test(w)) return false; // "run a mile under 7:30"
  if (a.nth && !/^(on|by|due|before|after|until|starting)$/.test(w)) {
    // "1st draft", "the 4th season", and "pay rent the 1st"
    const noun = /^\s+[\p{L}]/u.test(next) && !CONNECTORS.has(low(next).split(' ')[0]) && !timeNext(next);
    if (noun && !(p?.t === 'time' && !a.bare) && (out.length || a.bare)) return false; // but "7pm the 28th dinner"
    a.weak = noun || (a.bare || a.spelled) && !timeNext(next) && !/^\s*at\s/i.test(next);
  }
  return true;
}
