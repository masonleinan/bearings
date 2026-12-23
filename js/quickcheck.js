// The second look at quick add. The reader (quick.js) takes the days and times out of a line; this
// looks at the name that's left, in its own way, for anything that still looks like one. "Brunch sat"
// with 11am already read means the reader missed the day, so what it read can't be trusted.
//
// It only ever says "not sure". It never sets anything.

import { DAYS, MONTHS, NAMES, VERBS, VERSES, COUNTED, SUBJECTS, TOMORROW, TYPOS, NUMBERS, WITH_IN, ORDINAL_OF, ANOTHER, closeDays } from './quickwords.js';
import { fromKey } from './dates.js';

const SHORT = new Set(['sun', 'mon', 'tue', 'tues', 'wed', 'weds', 'thu', 'thur', 'thurs', 'fri', 'sat']);
const isMonth = (w) => /^[a-z]{3,9}$/.test(w) && MONTHS.includes(w.slice(0, 3)) && /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/.test(w);
const ZONES = new Set(['pt', 'pst', 'pdt', 'mt', 'mst', 'mdt', 'ct', 'cst', 'cdt', 'et', 'est', 'edt', 'gmt', 'utc']);
// A name doesn't end in one of these unless something was cut off it.
const CUT = new Set(['at', 'until', 'till', 'til', 'every', 'each', 'from', 'the', 'next', 'due', 'between', 'starting', 'and', 'or', 'of', 'to', '@', 're', 'regarding', 'abt', 'following', 'upcoming', 'exactly', 'latest', '&', 'is']);
const CUT_MAYBE = new Set(['in', 'on', 'by', 'for', 'before', 'after', 'around', 'this', 'about']);
// ...or belongs with the verb before it: "sign in", "stop by", "look for".
const PAIRS = new Set([...WITH_IN.split('|'), 'stop', 'stops', 'stopping', 'swings', 'swinging', 'drops', 'dropping', 'passes', 'passing', 'going', 'swing', 'try', 'fill', 'pay', 'wait', 'look', 'search', 'ask', 'care', 'carry', 'work', 'opt', 'plug', 'key', 'bid', 'logging', 'signing', 'checking', 'go', 'break', 'tune', 'buzz', 'run', 'pass', 'hang', 'stick', 'leave', 'keep', 'goes', "what's", 'whats']);
const NTH = /^(\d{1,2}(st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|fifteenth|twentieth)$/;

// Who comes after these is a person, so "call Tom" and "lunch with April" aren't days.
const WHO = /^(with|w\/|w|mr|mrs|ms|dr|and|for|from|tell|ask|see|meet|visit|to|up|call|text|email|pay|message|remind|thank|drive|take|feed|help)$/;
const UNITS = /^(day|week|month|year|daily|weekly|monthly)$/;
const words = (s) => (s.toLowerCase().replace(/[\u2018\u2019]/g, "'").match(/[\p{L}\p{N}@#&:\/.'$\u00a3\u20ac-]+/gu) || [])
  .map((w) => w.replace(/^[.'-]+|[.':-]+$/g, '')).filter(Boolean);

// The words in a name that look like a day or time the reader missed.
//   edges   where parts were cut out: { before, before2, after, tail } hold the words and text around each,
//           time whether a time was in it
//   dated   whether a day was given. When only a time was, today is a guess, so anything that could be a
//           day in a form the reader doesn't know ("Labor day", "the fifth", "thurz") counts.
//   timed   whether a time was read. When it wasn't, a number right beside the day counts ("dinner 7").
export function leftovers(name, edges = [], { dated = false, timed = false, repeats = false, r = null } = {}) {
  let s = ` ${name.toLowerCase()} `;
  for (const n of NAMES) s = s.replaceAll(` ${n} `, ' xx ');
  s = s.replace(/(?<=\d|x|times?|hrs?|hours?|mins?)\/(?=(?:day|wk|week|mo|month|yr|year)\b)/g, ' a '); // "3x/week"
  const w = words(s);
  const found = [];
  // Only a time was given, so the day is a guess: "first day of school 8am", "yom kippur service 10am".
  if (timed && !dated) {
    const some = / (?:yom kippur|rosh hashanah|eid|(?:lunar|chinese) new year|(?:first|last|opening|closing|earth|groundhog|flag|pi|election|tax|boss's|inauguration|patriots?|patriot's|field|snow|sports|picture|move-?in|wedding|game|race|demo|launch|graduation|parents?|family|veterans?|leap|turkey|arbor|bastille|canada|australia) day(?! (?:care|trip|camp|pass|bag|spa))) /.exec(s);
    if (some) found.push(some[0].trim());
  }
  w.forEach((x, i) => {
    const prev = w[i - 1] || '';
    const next = w[i + 1] || '';
    if (/^(sun|mon|tues|wednes|thurs|fri|satur)days$/.test(x)) found.push(x);
    if (/'s$/.test(x) || /^\d{3}-\d{4}$/.test(x)) return; // "Friday's notes" is about Friday, not on it
    if (prev === 'last' && /^(from|since|of)$/.test(w[i - 2]) && x in DAYS && !/^(of|in)$/.test(next)) return; // "notes from last Tuesday"
    if (x.length > 4 && x in DAYS) found.push(x);
    else if (x in TYPOS || TOMORROW.has(x) || /^(today|tonight|yesterday)$/.test(x)) found.push(x);
    else if (closeDays(x).length) found.push(x);
    else if (/^\d{1,2}([:.]?\d{2})?(am|pm|a\.m|p\.m)$/.test(x) || /^(noon|midnight|midday)$/.test(x)) found.push(x);
    else if (/^\d{1,2}[:.]?\d{0,2}[ap]$/.test(x) && !COUNTED.has(prev) && !(/a$/.test(x) && SUBJECTS.has(prev))) found.push(x);
    else if (/\d[ap]m(?!\p{L})/u.test(x) || /@\d/.test(x) || /^(sun|mon|tue|wed|thu|fri|sat|today|tomorrow)[a-z]*[-/]?\d/.test(x)) found.push(x);
    else if (/^[ap]\.?m$/.test(x) && (/^\d/.test(prev) || !prev)) found.push(x);
    else if (/^\d{1,2}:\d{2}$/.test(x) && !VERSES.has(prev)) found.push(x);
    else if (/^([01]?\d|2[0-3])([:.]?[0-5]\d)?-([01]?\d|2[0-3])([:.]?[0-5]\d)?$/.test(x) && !/^(19|20)\d\d-(19|20)\d\d$/.test(x) && /[:.]|\d{3}/.test(x) && !COUNTED.has(prev) && !/^(read|do|finish|review)$/.test(prev)) found.push(x);
    else if (/^open-\d/.test(x)) found.push(x); // a shift, "open-3"
    else if (timed && /^\d{1,2}$/.test(x) && /^(and|&)$/.test(next) && prev && !/^\d/.test(prev) && !COUNTED.has(prev) && !VERBS.has(prev) && w.length > i + 2) found.push(x); // "pick up Sam 3 and Ella 4:30"
    else if (/^o'?clock$/.test(x)) found.push(x);
    else if (x === 'day' && prev === 'last' && w[i - 2] === 'the') found.push('last day');
    else if (isMonth(x) && (/^\d{1,2}(st|nd|rd|th)?(-\d+)?$/.test(next) || (/^\d{1,2}(st|nd|rd|th)?$/.test(prev) && !COUNTED.has(w[i - 2])))) found.push(/^\d/.test(next) ? `${x} ${next}` : `${prev} ${x}`);
    else if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(x) || /^\d{1,2}([-/.])\d{1,2}\1(\d\d|20\d\d)$/.test(x)) found.push(x);
    // How often, in a way it can't read or Bearings can't do: "3x a week", "twice daily"
    else if (/^(\d+x?|once|twice|thrice|times?|x|hours?|hrs?|h|min|mins|minutes?|days|nights|mornings|evenings|afternoons)$/.test(x) && ((/x$/.test(x) && UNITS.test(next)) || UNITS.test(next) && /ly$/.test(next) || (/^(an?|per|each|every)$/.test(next) && UNITS.test(w[i + 2] || '')))) found.push([x, next, /ly$/.test(next) ? '' : w[i + 2]].join(' ').trim());
    else if (/^(except|excluding|bi-?weekly|semi-?weekly|bi-?monthly|hourly|workdays?|onwards?)$/.test(x)) found.push(x);
    else if (/^(every|each)$/.test(x) && (/^(hours?|hrs?|am|pm|workday|few|couple)$/.test(next) || (next in NUMBERS && !/^one$/.test(next)) || (/^(school|business|work)$/.test(next) && /^(day|night)s?$/.test(w[i + 2] || '')))) found.push(`${x} ${next}`);
    else if (/^(morning|am)$/.test(x) && /^(and|&)$/.test(next) && /^(night|evening|pm)$/.test(w[i + 2] || '')) found.push(`${x} ${next} ${w[i + 2]}`);
    // A repeat with a limit it couldn't read: "for 6 sessions", "for the semester", "10 times"
    else if (repeats && (/^\d/.test(x) ? false : (/^(sessions|times|classes|rounds|lessons|visits|weeks|months)$/.test(x) && (/^\d+$/.test(prev) || prev in NUMBERS || /^(few|more|of)$/.test(prev)) && (w[i - 2] === 'for' || /^(sessions|times|weeks|months)$/.test(x) || i === 1)) || (/^(semester|quarter|trimester|term|rest|season)$/.test(x) && /^(for|the|this|next|all|until|through|thru|whole|entire)$/.test(prev)) || /^(finishes|ends|stops)$/.test(x) || (/^half$/.test(x) && prev === 'for') || (isMonth(x) && /^(for|in|until|till|til|thru|through|to|from|starting|this|next|all|and|of)$/.test(prev)) || /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*-[a-z]{3,}$/.test(x))) found.push(/^\d|few/.test(prev) ? `${prev} ${x}` : x);
    // The day of something else: "order cake 3 days before party Saturday"
    else if (dated && x === 'before' && /^(days?|weeks?|night|months?)$/.test(prev)) found.push(`${prev} before`);
    else if (/^(spring|summer|fall|autumn|winter|payday|paycheck|half)$/.test(x) && /^(every|each)$/.test(prev)) found.push(`${prev} ${x}`);
    else if (repeats && /^(spring|summer|fall|autumn|winter)$/.test(x) && (/^(semester|quarter|trimester|term|season)$/.test(next) || w[i - 2] === 'in')) found.push(x);
    else if (repeats && x === 'rest' && next === 'of' && w.slice(i + 2, i + 5).some((y) => /^(semester|term|quarter|trimester|season|year|month|week|summer|spring|winter|fall)$/.test(y))) found.push('rest of');
    else if (x === 'half' && next in NUMBERS && !/^(hours?|hrs?|dozen|price|days?|off)$/.test(w[i + 2] || '')) found.push(`half ${next}`); // half seven
    else if (i === 0 && timed && !dated && x === '4th' && /^(bbq|cookout|fireworks|party|parade|picnic|barbecue)$/.test(next)) found.push(x);
    else if (x === 'week' && (NTH.test(prev) || prev === 'last') && next === 'of') found.push(`${prev} week`);
    else if (/^(at|by|until|till|til|around)$/.test(prev) && (/^\d{1,2}$/.test(x) || x in NUMBERS) && (i === w.length - 1 || (!timed && prev === 'at') || (timed && /^\d/.test(x) && (VERBS.has(next) || /^(off|out|up|down|home|back|leaves?|finish(es)?|ends?|closes?|starts?|then|and)$/.test(next))))) found.push(`${prev} ${x}`); // "drop kids at 8 pick up at 3"
    else if (/^(at|around)$/.test(prev) && /^([01]?\d|2[0-3])[0-5][05]$/.test(x) && !w.slice(i + 1, i + 4).some((y) => /^(street|st|ave|avenue|road|rd|blvd|drive|lane|ln|hall|building)$/.test(y))) found.push(`${prev} ${x}`);
    else if (/^(week|month|weekend|year)$/.test(x) && /^(next|this)$/.test(prev)) found.push(`${prev} ${x}`);
    else if (/^(eod|eow|eom)$/.test(x)) found.push(x);
    else if (/^(days?|weeks?|months?|hours?|hrs?|mins?|minutes?)$/.test(x) && w[i - 2] === 'in') found.push(`in ${prev} ${x}`);
    else if (x === 'every' && (next in DAYS || /^(day|week|wk|month|year|morning|night|evening|other|\d.*)$/.test(next))) found.push(`every ${next}`);
    else if (/^(everyday|everynight)$/.test(x) && i === w.length - 1) found.push(x);
  });
  const last = w[w.length - 1];
  const cutEnd = !edges.length || edges.some((e) => !(e.after || '').trim()); // only a name cut at its end can be missing one there
  if (w.length > 1 && cutEnd && (CUT.has(last) || (CUT_MAYBE.has(last) && !PAIRS.has(w[w.length - 2]) && !PAIRS.has(w[0])))) found.push(last);
  if (edges.length && w.length > 1 && /^(now|then)$/.test(last)) found.push(last);
  if (w.length === 1 && /'s$/.test(last) && edges.some((e) => e.due)) found.push(last); // "rent's due Friday"
  if (w.length && /^(at|until|till|every|due|and|or|is|&)$/.test(w[0])) found.push(w[0]);
  for (const e of edges) {
    const clean = (t) => words(t || '')[0] || '';
    const [before, before2, after] = [clean(e.before), clean(e.before2), clean(e.after)];
    const gone = before2 === 'last' && new RegExp(`(from|since|of) last ${before}(?![\\p{L}])`, 'iu').test(name); // "slides from last Thurs before 3pm"
    for (const x of gone ? [after] : [before, after]) {
      if (/^SAT\b/.test(x === before ? e.before : e.after) && dated) continue; // the test, not the day
      if (SHORT.has(x) || /^20\d\d$/.test(x) || /^\d{1,2}\/\d{1,2}/.test(x) || /^(next|last|this|every|each|until|till|between)$/.test(x)) found.push(x);
      if (x === after && dated && ORDINAL_OF.test((e.tail || '').replace(/^\s*,?\s*\S+/, ''))) continue; // "Friday 2nd period"
      if (/^\d{1,2}(st|nd|rd|th)$/.test(x) || (NTH.test(x) && (!dated || x === after))) found.push(x);
      const who = x === before && (WHO.test(before2) || VERBS.has(before2));
      if (!dated && !who && (isMonth(x) || /^([mtwrf]|th|tu|mw|mf|tf|tr|tw|wf|thf|mth|wth|tth|m\/?t\/?w|m\/w|w\/f|t\/th|tom|week|weekend|month)$/.test(x) || (/^\d{1,2}[-/]\d{1,2}$/.test(x) && !COUNTED.has(before2)))) found.push(x);
      if (!dated && x === 'day' && /^(earth|groundhog|flag|pi|election|tax|boss's|election|inauguration|patriots?|family|opening)$/.test(before2)) found.push(`${before2} day`);
      if (/^(19|20)[0-5]\d$/.test(x) && dated && !timed) found.push(x);
      if (repeats && /^(most|some|certain|few|alternate|alternating|odd|even|no|not|skip|once|twice|thrice|times|\d+x)$/.test(x)) found.push(x);
      // "dinner 7", but not "hw 3"
      if (!timed && !e.due && /^\d{1,2}([:.]?[0-5][05])?$/.test(x) && Number(x.slice(0, x.length > 2 ? -2 : 2).replace(/[:.]/, '')) <= 12 && x === before && !COUNTED.has(before2) && !(r?.window && /^(exam|midterm|test|final|quiz|game|session|lecture|match)$/.test(before2)) && !/^(for|of|to|\$)$/.test(before2)) found.push(x);
    }
    if (timed && /^\s*(eastern|pacific|central|mountain)(\s+(time|standard|daylight).*)?$/i.test(e.tail || '')) found.push(after);
    if (before2 in DAYS && /^(1[3-9]|2\d|3[01])$/.test(before)) found.push(before); // "Thurs 25", when that's a Friday
    if (e.time && ZONES.has(after) && !/^[(,]/.test((e.tail || '').trim())) found.push(after);
    if (/^[-\u2013/][\p{L}\p{N}]|^\s*[-\u2013/]\s*\d(?!\d*\s+\p{L}{3})/u.test(e.tail || '')) found.push(e.tail.trim().split(/\s/)[0]);
    const pair = (e.tail || '').match(/^\s*(?:and|&|\/|or|to|thru|through|,)\s*(?:the\s+)?([\p{L}\p{N}:]+)/iu);
    if (pair && (ANOTHER.test(e.tail) || pair[1].toLowerCase() in DAYS)) found.push(pair[0].trim());
    const during = (e.tail || '').match(/^\s*(?:for|in)\s+(?:the\s+)?(?:next\s+)?([\p{L}\p{N}]+)\s*([\p{L}]*)/iu);
    if (during && (isMonth(during[1].toLowerCase()) || ((/^\d/.test(during[1]) || during[1].toLowerCase() in NUMBERS || /^an?$/i.test(during[1])) && /^(day|week|month|year)s?$/i.test(during[2])))) found.push(during[0].trim());
  }
  return [...new Set(found.map((x) => x.trim()))];
}

const isDay = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k || '') && !Number.isNaN(fromKey(k).getTime()) && fromKey(k).getDate() === Number(k.slice(8));

// Whether a reading makes sense at all: real days, none past, times inside one day, and every word
// that was typed either in the name or in a part that was read. Returns what's wrong, or ''.
export function nonsense(r, { today, nowMin, text, used }) {
  if (!r.name || !/[\p{L}\p{N}]/u.test(r.name)) return 'no name';
  if (r.start != null) {
    if (!isDay(r.date) || r.date < today) return 'day';
    if (!Number.isInteger(r.start) || r.start < 0 || r.start > 1439) return 'time';
    if (r.date === today && r.start < nowMin) return 'past';
    if (!(r.minutes > 0) || r.start + r.minutes > 1440) return 'length';
  }
  if (r.due && (!isDay(r.due.date) || r.due.date < today || (r.due.min != null && (r.due.min < 1 || r.due.min > 1439)))) return 'due';
  if (r.window && !(r.window.start < r.window.end)) return 'window';
  if (r.repeat && (!isDay(r.on) || r.on < today || !(r.repeat.every >= 1) || (r.repeat.until && r.repeat.until < r.on))) return 'repeat';
  const count = (list) => list.flatMap((s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).sort().join(' ');
  if (used && count([text]) !== count([...used.map((u) => ` ${u} `), ...r.pieces])) return 'words';
  return '';
}
