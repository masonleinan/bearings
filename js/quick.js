// Quick add: reads a line such as "dentist Friday 3pm" into a task or event. No screen code here.
//
// Every line ends one of three ways:
//   sure      it's set, and shown before you add it
//   offered   nothing is set; the words stay in the name, and its guesses are there to tap
//   a name    nothing in it looks like a day or time
//
// How it works: quickscan.js finds the parts that could be a day, time, length, repeat or category.
// Parts next to each other make a group, and where a group stands decides whether it counts: at the end
// of the line, a day beside a time, or after a word like "on" or "by" it does; inside a name ("the
// Friday report") it's only offered. Anything doubtful is only offered too: two days, an hour that could
// be morning or evening, a time that sounds like someone else's ("study for exam Friday 9am"). Last,
// quickcheck.js looks at the words that are left, in its own way, and anything it finds there turns sure
// into offered. If something breaks, the whole line is a plain task: nothing typed is ever lost.

import { addDays, diffDays, weekday, fmtDay, fmtTime, fmtRange, fmtShortDate, fmtSpan } from './dates.js';
import { describeRule, addUnits, nextOn } from './repeat.js';
import { checkPlacement } from './timing.js';
import { scan, tidy, solid, low, weekdays, dayInName, yearOf, across, NUMBERED, MEASURE, MOVED } from './quickscan.js';
import { DAYS, EVENT_WORDS, VERBS, ACTIVITIES, ABOUT_EVENT, DESCRIBED, GOALS, CONNECTORS, COUNTED, CLUES, NOT_CLUES, NOT_DOING, SUBJECTS, WITH_IN, ANOTHER, goesOn } from './quickwords.js';
import { leftovers, nonsense } from './quickcheck.js';

const WINDOWS = { morning: [360, 720], afternoon: [720, 1020], evening: [1020, 1260], night: [1080, 1440] };
const IN_PART = { morning: (t) => t < 720, afternoon: (t) => t >= 720 && t < 1080, evening: (t) => t >= 960, night: (t) => t >= 1020 };
const uniq = (list) => [...new Set(list)];

/* ---------- What the line is about ---------- */

// "I need to call the dentist" is about calling the dentist.
const CHATTY = /^(?:(?:ok|okay|i think|so|hey|please|pls|also|and|then|todo|remind me to|remember to|don't forget to|do not forget to|make sure to|make sure i|i|we|need to|have to|has to|got to|gotta|want to|should|must|need|really|just|try to|let's|lets|i'll|i've|i'm|we're|going to|gonna|have|attend|got|there's|my|our|the|an?)\s+)+/i;
const TAUGHT = /(?<![\p{L}])(class|lectures?|lab|seminar|recitation|section|discussion|practice|rehearsal|office hours|lessons?|spin|yoga|pilates|zumba|crossfit|bootcamp)(?![\p{L}])/iu;
const TERMLY = /(?<![\p{L}])(class|lectures?|lab|seminar|recitation|section|discussion|practice|office hours|lessons?)(?![\p{L}])/iu;
// Not all term: "no class Mon/Wed", "makeup class Mon/Wed", "dress rehearsal Mon/Wed".
const THIS_WEEK = /(?<![\p{L}])(no|cancel(led|ed|s)?|skip(ping)?|resched\p{L}*|make-?up|making up|trial|try|trying|tech|dress|trip|tests?|exams?|midterms?|finals?|either|sub|subbing|sign(ing)? up|register|enroll|book|schedule|moved?|cover(ing)?|miss(ing)?|extra)(?![\p{L}])/iu;
// The words of a line past that, with `verb` when the first is something to do ("water the plants", but
// not "the water bill").
function wordsIn(say) {
  const lead = say.match(CHATTY)?.[0] || '';
  const w = (say.slice(lead.length).match(/[\p{L}\p{N}:'./-]+/gu) || []).map((x) => x.replace(/[.:]+$/, ''));
  w.verb = VERBS.has(w[0]) && !NOT_DOING.test(w.slice(0, 2).join(' ')) && !/(^|\s)(my|our|the|an?)\s+$/i.test(lead);
  return w;
}
const isEvent = (w) => EVENT_WORDS.has(w);
// The event after "for" or "before" isn't the thing itself: "study for exam", "gift for the party".
const eventAfterFor = (w) => { const i = w.findIndex((x) => x === 'for' || x === 'before'); return i > 0 && !w.slice(0, i).some(isEvent) && w.slice(i + 1, i + 5).some(isEvent); };

// Things at a set time whose first word can also be something to do, or that take two words to say.
const HAPPENS = /^zoom(?! (link|room|account|in|out|background|password|invite))|(^|\s)(\p{L}+ club|(flu|covid|allergy|tetanus|booster) shots?|oil change|dmv|taping|inspection|\p{L}+ lab)$/iu;
// "Dentist" happens at a time; "call the dentist" is something to do.
function looksLikeEvent(say) {
  const w = wordsIn(say);
  if (!w.length || eventAfterFor(w) || w[0] === 'no') return false;
  if (/(office|happy) hours?/i.test(say) && !w.verb) return true;
  if (/^(play|show)$/.test(w[0]) && w.length > 1 && !CONNECTORS.has(w[1])) return w.slice(1).some(isEvent); // "play golf", "show the house"
  if (/^zoom$/.test(w[0]) ? HAPPENS.test(w.join(' ')) : !w.verb && HAPPENS.test(w.join(' '))) return true;
  if (w[0] === 'work') return !/^(on|out|through|with|up|off)$/.test(w[1] || '');
  // "Study group", "swim meet", but not "book flight"
  if (/^(phone|study|swim|run|watch|lift|dance|walk|book)$/.test(w[0]) && (isEvent(w[1]) || /^(group|session|club|team|meet)$/.test(w[1]))) return !/^(flight|trip|tour|appointment|appt)$/.test(w[1]) && !(w[0] === 'watch' && w[1] !== 'party');
  return !w.verb && (w.some(isEvent) || /\p{L} (night|call)($| (at|with|w|in|for|and|re|about|on) )/iu.test(w.join(' '))); // "poker night at Sam's", "client call"
}

const MESSAGE = /^(tell|text|ring|phone|email|message|msg|dm|remind|ask|let|call|warn|notify|inform|slack)$/;
const POSTING = /^(send|write|post|announce|say)$/;
// What someone is told, not when to tell them: "email teacher that Ava will be absent Friday".
const NEWS = /^(that|has|have|had|will|won't|wont|is|are|isn't|can't|cant|cannot|absent|sick|closed|open|coming|leaving|gone|away)$/;
const BOOKING = /^(schedule|book|reserve|hire|request|arrange|propose|suggest|offer|promote|advertise|pitch)$/;
const GETTING = /^(make|get|buy|order|find|ask|need)$/;
const BOOKED = /^(reservations?|appointments?|appt|tickets?|table|hotel|uber|lyft|taxi|cab|ride|sitter|babysitter|dogsitter|court|cleaners?|dj|photographer|caterer|catering|airbnb|off|pto|flight|flights)$/;
// Whether the day or time given may be another thing's: "cancel dentist Friday 3pm" is done before then.
// Returns 'by' (likely done by then), 'then' (the other thing is then), or ''.
//   lead   the words before the day or time: what comes after it is only a note
//   timed  a time was given; ranged: a start and an end, long: three hours or more; dayWord: the day is "today"; asks: "if" or "is" comes before the day
function aboutAnother(say, lead, { timed, ranged, long, dayWord, asks }) {
  const w = wordsIn(say);
  const l = wordsIn(lead);
  const event = w.slice(1).some(isEvent);
  if (/^(ask|see|check|tell|find|know|confirm|text|email|let|remind|figure|decide|wonder)$/.test(w[0]) && asks) return 'by'; // "ask Sam if he's free Friday"
  if (/^(find|get|ask|need|hire|pay)$/.test(w[0]) && /^(someone|somebody|anyone)$/.test(w[1])) return 'then'; // "find someone to cover Friday"
  if (w[0] === 'apply' && w.some((x) => /^(pto|leave|vacation|off)$/.test(x))) return 'then';
  if (/^(order|buy|ship|send|get)$/.test(w[0]) && /(?<![\p{L}])(to (arrive|come|be delivered)|(for|with) (delivery|pickup)|delivered)$/iu.test(l.join(' '))) return 'then'; // "order flowers to arrive Friday"
  if (w.length > 2 && VERBS.has(w[0]) && /^(closes?|expires?|expiring)$/.test(l[l.length - 1]) && (timed || !l.includes('before'))) return 'by'; // "return books they close at 8pm"
  if (POSTING.test(w[0]) && l.slice(1).some((x) => NEWS.test(x))) return 'then';
  if (MESSAGE.test(w[0])) {
    // "Text Dad I land at 6", "remind team about meeting Friday", but not "call the dentist Friday"
    const rest = l.slice(1).filter((x) => !/^(the|my|our|a|an|dr|mr|mrs|ms)$/.test(x)).slice(1);
    const aside = rest.findIndex((x) => /^(when|if|after|before|once|because|since|so|for|re)$/.test(x));
    const told = aside < 0 ? rest : rest.slice(0, aside);
    if (w[1] !== 'off' && told.some((x, i) => NEWS.test(x) || (/^(out|off)$/.test(x) && (i || told.length === 1) && !VERBS.has(told[i - 1]) && w[0] !== 'let')) && !/^(i'm )?(call|calling) (in|out) sick/.test(w.join(' '))) return 'then';
    if (ranged && w[0] === 'remind') return 'then';
    if (ranged && (long || told.some((x) => goesOn(x) || /^(about|works?|working|cover|covering|shift|free|off|needs?|can|available|watch|watching|babysit|busy|moving)$/.test(x)) || BOOKED.test(l[1]))) return 'then'; // "ask boss about working 9-5 Friday"
    if (told.some((x) => /^(i|i'm|i'll|i've|we|we're|we'll|he|he's|she|she's|they|they're)$/.test(x))) return 'then';
    // "Call vet to make appointment tomorrow": the call is tomorrow.
    const toBook = !timed && /^(call|phone|ring)$/.test(w[0]) && l.some((x, i) => x === 'to' && /^(make|schedule|book|cancel|confirm|set|reschedule|order|reserve)$/.test(l[i + 1]));
    if (timed && l.some((x, i) => x === 'to' && /^(book|reserve)$/.test(l[i + 1]))) return 'then'; // "call restaurant to book table for 7pm"
    if (!dayWord && !toBook && told.some((x, i) => isEvent(x) && told[i - 1] !== 'at' && !/^(results?|fees?|bill|form|notes|slides|money|questions?|schedule|details|info|photos|invites?|list|link)$/.test(told[i + 1]) && !(/^(office|birthday|doctor|dentist|vet|church)$/.test(x) && !/^(about|of)$/.test(told[i - 1])))) return 'then';
    if (timed && told.some((x) => VERBS.has(x) && !/^(back|thank|email|text|call|order|check|need|note|record)$/.test(x)) && !told.some((x) => /^(about|to)$/.test(x))) return 'then'; // "text Mike pick me up at 5"
  }
  if (/^(see|check|find)$/.test(w[0]) && w.slice(1).some((x) => /^(what's|when|whats|who's)$/.test(x))) return 'by';
  if (!dayWord || timed) {
    if (BOOKING.test(w[0]) && w.length > 1 && !(w[0] === 'book' && /^(club|report|fair|signing|group|launch|swap|sale)$/.test(w[1]))) return 'then';
    if (GETTING.test(w[0]) && !(w[1] === 'off' && w[2] === 'work') && w.slice(1).some((x) => BOOKED.test(x)) && (timed || ranged || w[0] === 'ask')) return 'then';
    if (/^(set up|organi[sz]e)$/.test(w[0] === 'set' ? w.slice(0, 2).join(' ') : w[0]) && event) return 'then'; // "set up meeting Friday 2pm"
    if (ABOUT_EVENT.has(w[0]) && (event || w.length === 1 || (w[0] === 'confirm' && l.length < 2))) return 'by';
    if (/^(figure|sort) out$/.test(w.join(' '))) return 'by';
    if (/^(plan|prep|prepare|review|check|request|think|drop|finalize|book|schedule)$/.test(w[0]) && w.length === 1) return 'by'; // "plan Saturday"
  }
  if ((timed || ranged) && w[0] === 'no' && event) return 'then'; // "no class Monday 9am"
  if (!timed) return '';
  if (/^(study|prep|prepare|review|cram)$/.test(l[0]) && l.slice(1).some(isEvent) && !/^(group|session|club|hall)$/.test(l[1])) return 'by'; // "study bio exam Friday 9am"
  if (/(?<![\p{L}])before (?:(?:[\p{L}']+ ){1,3}(?:leaves?|closes?|arrives?|gets?|comes?|boards?|opens?|starts?|goes|ends?|lands?|wakes?|is|are)|(?:leaving|closing|boarding|checkout|kickoff|call)(?![\p{L}]))/iu.test(l.join(' '))) return 'by'; // "before she leaves at 4"
  if (l.some((x, i) => x === 'before' && i > 0 && l.slice(i + 1, i + 4).some(isEvent))) return 'by'; // "haircut before interview Friday 10am"
  return eventAfterFor(l) && !/^(meet|join|go|leave|head|register|sign)$/.test(w[0]) ? 'by' : ''; // "study for exam Friday 9am"
}

/* ---------- Which hour ---------- */

// The hours "at 7" could be, likeliest first. One means there's no real question: nobody has dinner at
// 7 in the morning. am: minutes past 12. shift: 1 is after midnight, so the next day.
export function hoursFor(am, about, part = null, due = false) {
  const say = about.replace(NOT_CLUES, 'x');
  const h = Math.floor(am / 60) || 12;
  const A = { v: am };
  const P = { v: am + 720 };
  const small = { v: am, shift: 1 };
  if (part === 'morning') return h === 12 ? [P, A] : [A];
  if (part === 'afternoon') return h === 12 || h <= 6 ? [P] : [P, A];
  if (part === 'evening') return h >= 4 && h !== 12 ? [P] : [P, A];
  if (part === 'night') return h >= 5 && h !== 12 ? [P] : [small];
  if (am === 719) return [P]; // 11:59 is a deadline
  const is = (clue) => CLUES[clue].test(say);
  if (h === 12) return is('asleep') ? [small] : is('late') ? [small, P] : [P];
  if (is('rise') && !due && h >= 4 && h <= 8) return [A];
  if (is('dark') && h >= 4 && h <= 5 && !is('night')) return is('early') ? [A] : [A, P];
  if (h <= 4) return is('asleep') || (is('late') && h <= 3) ? [small, P] : is('dark') ? [A, P] : [P];
  const out = is('sociable') || is('either') || is('evening') || is('night') || is('fetch');
  if (is('trip') && !out && !(due && h <= 6)) return h >= 7 && h <= 9 ? [A] : h === 5 ? [P, A] : [A, P];
  if (!due && !is('night') && (is('forenoon') || (h >= 10 && is('midday')))) return [A]; // "fundraiser breakfast", "pizza lunch"
  if (is('early') && !is('night') && !is('either') && !(due && h === 5)) return (h <= 8 && h !== 5 && !(due && h <= 6)) || is('forenoon') ? [A] : [A, P];
  if (due && h <= 6) return is('up') || is('dark') ? [A, P] : [P];
  if (h === 5) return is('active') ? [P, A] : [P];
  // One word can point to the evening and another to the daytime: "be home for plumber at 9".
  const day = is('early') || is('office') || (h >= 8 && is('mostly'));
  if (is('evenings')) return is('early') || (h >= 10 && !is('asleep')) ? [P, A] : [P];
  if (is('fornight')) return [A, P];
  if (is('night') && day && !is('nightly')) return [A, P];
  if (is('night')) return (h >= 9 && is('hobby')) || (h >= 10 && !is('asleep')) ? [P, A] : [P];
  if (is('after')) return [P];
  if (is('fetch')) return h <= 6 ? [P] : h === 7 ? [P, A] : [A, P];
  if (h <= 7 && is('sociable')) return (is('sunup') && !is('feast')) || is('booked') || is('early') ? [P, A] : [P];
  if (h <= 9 && is('evening')) return day || is('camp') || (is('kids') && h === 9) ? [A, P] : is('kids') && h === 8 ? [P, A] : [P];
  if (is('off') && h >= 6 && h <= 8 && !is('either')) return h === 6 ? [P, A] : [A, P];
  if (is('either') && h >= 8) return is('kids') && h >= 9 ? [A, P] : [P, A];
  if (is('dawn') || is('evening')) return [A, P];
  if (h === 7 && is('office') && !is('hobby')) return [A, P];
  if (h <= 7 || is('eve')) return [P, A];
  if (is('office') && !is('hobby')) return is('sociable') ? [A, P] : [A];
  if (is('mostly')) return is('hobby') && h >= 9 && /(?<![\p{L}])(class|classes|workshop|training)(?![\p{L}])/iu.test(say) ? [A, P] : is('hobby') || is('sociable') ? [P, A] : [A]; // "dance class at 9"
  if (h >= 10 && is('daytime')) return [A];
  return [A, P];
}

// The stretches "9-5" could be on one day. One without an end would run past midnight.
function stretches(a, say, part) {
  const could = (c) => (c.v != null ? [c.v] : [c.am, c.am + 720]);
  const ends = could(a.to).map((e) => e || 1440).sort((x, y) => x - y);
  const fit = (s) => ({ v: s, end: ends.find((e) => e > s && e - s <= 960) });
  if (a.from.v != null || a.to.v != null) {
    // With am or pm on one side, the shortest stretch is the one meant: 3-4pm, 11-1pm.
    const ways = could(a.from).map(fit).filter((w) => w.end).sort((p, q) => (p.end - p.v) - (q.end - q.v));
    return ways.length ? ways.slice(0, 1) : [{ v: a.from.v ?? 0 }];
  }
  const pm = fit(a.from.am + 720);
  if (part === 'night' && a.from.am >= 60 && a.from.am < 300 && !pm.end) return [{ v: pm.v }]; // "work 4-1 tonight"
  if (part === 'night' && a.from.am >= 60 && a.from.am < 300 && pm.end < 1080) return [pm, { ...fit(a.from.am), shift: 1 }]; // "gym 4-5 tonight"
  if (part === 'night' && a.from.am >= 60 && a.from.am < 300 && pm.end >= 1080) return a.from.am >= 180 ? [pm] : [pm, { ...fit(a.from.am), shift: 1 }]; // "work 4-9:30 tonight"
  return hoursFor(a.from.am, say, part).map((w) => ({ ...fit(w.v), shift: w.shift }));
}

// Every time a part could be, likeliest first: { ways, doubt, late }. late: it would run past midnight.
function timesFor(a, { say, part, date, due, anyDay, again, today, nowMin }) {
  let doubt = false;
  let ways;
  if (a.range) {
    const all = stretches(a, say, part);
    ways = all.filter((w) => w.end);
    if (!ways.length) return { ways, doubt: true, late: true };
    if (!all[0].end) { // its likeliest reading runs past midnight: "party 9-1", "work 5-1"
      if (part === 'night' || CLUES.night.test(say) || (CLUES.either.test(say) && !CLUES.kids.test(say))) return { ways: [], doubt: true, late: true };
      doubt = (a.from.am > 0 && a.from.am <= 360) || CLUES.either.test(say);
    }
  } else if (a.from.v != null) {
    const { v } = a.from;
    if (v === 0 && due) ways = a.how === 'midnight' ? [{ v }] : [{ v, shift: -1 }, { v }]; // which end of the day?
    else if ((v === 0 && (date || part)) || (part === 'night' && v < 300)) ways = [{ v, shift: 1 }, { v }];
    else ways = [{ v }];
    if (part && v && !IN_PART[part](v)) doubt = true; // "tomorrow morning 7pm"
  } else {
    if (due && part === 'night' && a.from.am === 0) ways = [{ v: 0 }]; // due tonight at 12: by the end of today
    else ways = due && a.from.am === 719 ? [{ v: 1439 }] : hoursFor(a.from.am, say, part, due); // due 11:59 is just before midnight
    // With no day given it's the next 8 o'clock, unless the thing itself says which.
    if (!anyDay && !part && !ways[0].shift) {
      const am = ways.find((w) => w.v < 720 && !w.shift);
      if (ways[0].v >= 720) { // at 6:30am, "bus at 7:15" is this morning; at 9:30pm, "gym at 6" is tomorrow's
        if (am && !due && (ways[0].v <= nowMin || (am.v > nowMin && am.v - nowMin <= 180))) ways = [am, ...ways.filter((w) => w !== am)];
      } else if (am.v <= nowMin && am.v + 720 > nowMin && !['early', 'trip', 'rise', 'dark'].some((c) => CLUES[c].test(say.replace(NOT_CLUES, 'x')))) {
        doubt = true;
        const pm = { v: am.v + 720 };
        const sure = ways.length === 1 && CLUES.office.test(say);
        // Typed at 10am, "work at 9" is tomorrow morning's more often than tonight's.
        if (!sure) ways = /^work$/.test(say) || (CLUES.mostly.test(say) && !CLUES.hobby.test(say) && pm.v - nowMin > 180) ? [am, pm] : [pm, am];
      }
    }
  }
  // "Study 8-10", typed at 7 in the evening
  if (a.range && !anyDay && !part && ways.length > 1 && ways[0].v < 720 && ways[0].v <= nowMin) {
    const pm = ways.find((w) => w.v > nowMin);
    if (pm) ways = [pm, ...ways.filter((w) => w !== pm)];
  }
  if (date === today && ways.length > 1 && !again) { // a repeat can start next week
    const left = ways.filter((w) => w.shift === 1 || w.v > nowMin);
    if (left.length) ways = left;
  }
  return { ways, doubt: doubt || ways.length > 1 || ways.some((w) => w.shift), late: false };
}

/* ---------- Groups ---------- */

const DUE = new Set(['by', 'due', 'before', 'deadline']);
const LEAD = new Set(['at', 'on', 'by', 'due', 'for', 'from', 'is', 'are', 'until', 'till', 'til', 'through', 'thru', 'starting', 'beginning', 'before', 'after', 'around', 'about', 're', 'regarding', 'abt', 'deadline', 'since', 'exactly']);
const SHAKY = new Set(['for', 'from', 'after', 'about', 're', 'regarding', 'abt', 'since']); // "notes from Monday"
const BESIDE = new Set(['of', 'to', 'and', 'or', 'vs', 'than', 'like', 'the', 'in', 'if', 'not', 'no', 'per', 'my', 'some', 'a', 'every', 'each', 'next', 'this', '&', 'with', 'is', 'are']);
const SITTERS = new Set(['i', 'we', 'he', 'she', 'they', 'it', 'you', 'who', 'where', 'that', 'everyone', 'someone', 'cat', 'dog', 'to', 'be', 'newly', 'just', 'the', 'some', 'in']); // "where we sat"
const INTO = new RegExp(`(?<![\\p{L}])(?:${WITH_IN})\\s(?:[\\p{L}']+\\s){0,3}in$`, 'iu');
const BY_HOW_MUCH = /^(cut|reduce|increase|raise|lower|lose|win|beat|improve|grow|multiply|divide|lead|drop(?! off)|gain|save|trim)(?![\p{L}])/iu;
const PHRASAL = /^(stop(s|ping)?|swing(s|ing)?|drop(s|ping)?|com(e|es|ing)|pass(es|ing)?|go(es|ing)?) by$|^(log|sign|try|put|turn|move|leave|hold) on$|^(look|wait|ask|search|care) for$|^(hang|stick|look|turn) around$/;
// "Camping over the 4th of July", but "have people over Christmas Eve".
const COMES_OVER = /(?<![\p{L}])((com(e|es|ing)|stop(ping)?|sleep(ing)?|stay(ing)?|head(ing)?|swing(ing)?|mov(e|ing)|is|are|fly|walk|run|turn|hand|start|think|read|look)|(have|has|having|invite|inviting|bring|bringing) (\S+ ){1,3})\s*$/iu;
// "Homework for Monday" has to be done by then.
const FOR_THEN = /^(?:(?:do|finish|start|complete|read|write|study|prepare|prep|print)\s.*|(?:\S+\s){0,2}(?:homework|hw|essay|reading|assignment|worksheet|paper|presentation|slides|speech|problems))$/iu;
const SWITCHED = /(?<![\p{L}])(turn|switch|put|leave|flip|keep)\s(\S+\s){0,2}(heat|heater|ac|a\/c|oven|lights?|tv|fan|alarm|sprinklers?|stove|dishwasher|dryer|washer|water|gas|music|kettle|coffee|furnace|humidifier|notifications|wifi)\s*$/iu;
function groups(tokens, src) {
  const list = tokens.filter((t) => t.t !== 'cat' && !t.tag);
  const doing = VERBS.has(list.find((t) => t.t === 'w')?.w);
  // A holiday, "end of year" or "weekly" with a noun after it goes with that noun: "Saturday Christmas party 7pm".
  const names = (j) => (list[j].soft || (list[j].due && list[j].intro) || (list[j].t === 'repeat' && list[j].mild)) && list[j + 1]?.t === 'w' && !CONNECTORS.has(list[j + 1].w)
    && (!VERBS.has(list[j + 1].w) || NOTED.test(list[j + 1].w)) && !/^(w\/|\$)/.test(list[j + 1].w);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (!solid(list[i])) continue;
    let first = i;
    let last = i;
    for (let j = i + 1; j < list.length; j++) {
      if (solid(list[j])) {
        if (j === last + 1 && names(j)) break;
        // "Family Thanksgiving 2pm" keeps its name, and only the time goes. "Dinner Christmas Eve 6pm" is a dinner.
        if (j === i + 1 && list[i].soft && list[j].t === 'time' && !doing && list[i - 1]?.t === 'w' && !list.slice(0, i).some((t) => goesOn(t.w))) break;
        last = j;
        continue;
      }
      if (list[j].t === 'w' || list[j].face || j - last > 3) break;
      // "on Sunday about Christmas", "from Monday on Thursday": two different things.
      if (list[j].w === 'from' && list[j + 1]?.t === 'date' && list.slice(i, j).some((t) => t.t === 'repeat') && !list.slice(i, j).some((t) => t.t === 'date')) continue; // "class Mon/Wed from Jan 4"
      if (list[j + 1]?.t === 'date' && (SHAKY.has(list[j].w) || (/^(on|by|due)$/.test(list[j].w) && SHAKY.has(list[i - 1]?.w)))) break;
    }
    // The words leading into it: "by", "at", "- (".
    let to = false;
    while (first > 0) {
      const b = list[first - 1];
      const a = list[first];
      if (b.w === 'to' && !MOVED.test(list[first - 2]?.w) && /^(move|reschedule|push|change|switch|bump|shift)$/.test(list.find((t) => t.t === 'w' && !/^(please|need|i|to)$/.test(t.w))?.w)) to = true;
      if (b.w === 'to' && MOVED.test(list[first - 2]?.w)) { list[last].weak = true; first--; continue; }
      if (b.w === 'over' && a.t === 'date' && a.soft && list[first - 2]?.t === 'w' && !COMES_OVER.test(src.slice(0, b.s))) { first--; break; }
      if (!(b.t === 'p' ? /[,\-(:;~@[]/.test(b.w) : b.t === 'g' && LEAD.has(b.w))) break;
      if (b.w === 'on' && SWITCHED.test(src.slice(0, b.s))) break; // "turn heat on Friday"
      if (b.w === 'on' ? !(a.t === 'date' && !a.word) && PHRASAL.test(`${list[first - 2]?.w} on`) : b.t === 'g' && PHRASAL.test(`${list[first - 2]?.w} ${b.w}`)
        && !(b.w === 'by' && /^(pass|stop|drop|swing)$/.test(list[first - 2].w) && list[first - 3]?.t === 'w' && !/^(to|and|will|then|please|i|we|i'll|gonna|should|can)$/.test(list[first - 3].w))) break; // "log on", but "leave on Friday"
      if (b.w === 'are' && a.w !== 'due' && a.t !== 'repeat') break;
      if (b.w === 'on' && (a.word || a.t === 'g')) break; // "turn the heat on tonight", "put chicken on at 5pm"
      if (b.w === 'around' && a.t !== 'time') break; // "hang around Friday"
      first--;
    }
    if (list[last + 1]?.w === '~') last++;
    // At the start, a joining word after it goes too: "due Friday for bio", "tomorrow is trash day".
    let says = false;
    if (list[last + 2] && !list.slice(0, first).some((t) => t.t !== 'p')) {
      const said = list.slice(first, last + 1);
      if (list[last + 1].w === 'for' && said.some((t) => t.due || DUE.has(t.w))) last++;
      else if (/^(is|are)$/.test(list[last + 1].w) && list[last + 2].t === 'w' && said.some((t) => t.t === 'date')) { last++; says = true; }
    }
    let k = last + 1;
    let close = null;
    while (list[k]?.t === 'p') { if (/[)\]]/.test(list[k].w)) close = list[k]; k++; }
    // Brackets around only a day or time go with it, "dentist (3pm) Friday". "Meeting (Fri 3pm, Zoom)" keeps its own.
    let open = -1;
    list.slice(first, last + 1).forEach((t, j) => { if (/^[([]$/.test(t.w || '')) open = j; else if (/^[)\]]$/.test(t.w || '')) open = -1; });
    if (open >= 0 && !close) first += open + 1;
    const inside = list.slice(first, last + 1);
    const before = list.slice(0, first);
    const g = {
      atoms: inside.filter(solid), inside, s: list[first].s, e: close && open >= 0 ? close.e : list[last].e, open: open >= 0 && !close,
      prev: before[before.length - 1] || null, atStart: !before.some((t) => t.t !== 'p'), next: list[k] || null, atEnd: !list[k],
      stop: list[last + 1]?.t === 'p' && /^[:,\-;.@([]$/.test(list[last + 1].w), to, says,
    };
    g.rest = src.slice(g.e);
    g.words = src.slice(0, g.s).trim().toLowerCase();
    roles(g);
    out.push(g);
    i = last;
  }
  // "Friday 5pm report due": the "due" at the end is about the day at the start.
  const end = list[list.length - 1];
  if (end?.w === 'due' && list[list.length - 2]?.t === 'w' && out[0]?.atStart && !out.some((g) => g.due) && out[0].atoms.some((a) => a.t === 'date' || a.t === 'time')) {
    for (const a of out[0].atoms) if (a.t === 'date' || a.t === 'time') a.role = 'due';
    Object.assign(out[0], { due: true, led: true, tail: { atoms: [], inside: [end], s: end.s, e: end.e, prev: list[list.length - 2], next: null, atEnd: true, ok: true } });
  }
  return out;
}

// What each day and time in a group is for: when it happens, when it's due, when a repeat ends or starts.
function roles(g) {
  let role = 'when';
  let shaky = null;
  g.led = false;
  g.inside.forEach((t) => {
    if (!solid(t)) {
      if (DUE.has(t.w)) { role = 'due'; g.led = true; g.before = t.w === 'before'; if (t.w === 'due' || t.due) g.due = true; }
      else if (/^(until|till|til|through|thru)$/.test(t.w)) { role = 'until'; g.led = true; }
      else if (/^(starting|beginning)$/.test(t.w)) { role = 'start'; g.led = true; }
      else if (SHAKY.has(t.w)) { shaky = t.w; if (role !== 'due') role = 'when'; }
      else if (/^(at|on|@)$/.test(t.w)) { g.led = true; if (role === 'until' || role === 'start') role = 'when'; }
      return;
    }
    t.role = t.due ? 'due' : role;
    if (t.t === 'date' && shaky) { t.shaky = shaky; if (shaky === 'from') t.role = 'from'; }
    if (t.t === 'date' && shaky === 'after') { t.c = [addDays(t.c[t.c.length - 1], 1)]; t.wd = null; t.byName = false; } // "after the weekend" is Monday
    if (t.t === 'time' && shaky === 'after') t.weak = true;
    if (t.t === 'time' && shaky === 'for') t.forIt = true;
    if (t.t === 'date' && role === 'until') role = 'when';
    if (t.until || t.start) t.role = t.until ? 'until' : 'start';
    if (t.intro || (t.t === 'repeat' && !t.mild && !t.weak)) g.led = true;
    shaky = null;
  });
}

// Done ahead of what comes after the comma: "buy snacks, party Friday 6pm", but not "visit Grandma, lunch Sunday 12pm".
const READYING = /^(buy|get|grab|bring|make|bake|cook|finish|pack|order|print|prep|prepare|wrap|clean|iron|submit|write|study|charge|wash|read)$/;

const FETCHED = /^pick up (\S+ )?(cakes?|cupcakes|pizzas?|food|drinks|snacks|gifts?|presents?|flowers|balloons|ice|decorations|suit|dress|tux|dry cleaning|rental|keys|meds|prescription|groceries|wine|beer|cards?|costume|uniform)(?![\p{L}])/iu;
// Whether a group stands where a day or time would, rather than inside a name.
const NOTED = /^(review|check|plan|log|test|track|call|report|record|change|update|build|clean|walk|run|read|practice|stretch|design|shop)$/; // "weekly review", "daily log"
const PREPS = /^(prep|prepare|plan|pack|print|review|check|lay|make|iron|cancel|move|confirm)$/;
function stands(g, { first, verb, eventful, timed, booked }) {
  const has = (t, ok = () => true) => g.atoms.some((a) => a.t === t && ok(a));
  const date = has('date');
  const clock = has('time', (a) => a.how !== 'bare' || (a.range && a.led));
  const every = has('repeat', (a) => !a.mild);
  const next = g.next?.w || '';
  const every0 = has('repeat');
  const into = g.prev?.w === 'in' && (((date || clock) && INTO.test(g.words)) || ((g.atEnd || CONNECTORS.has(next) || next === 'to') && /(?<![\p{L}])(check|sign|log|clock|call|weigh|dial)[- ]in$/iu.test(g.words))); // "turn it in Friday", "check in weekly"
  if (g.prev && g.prev.t !== 'p' && BESIDE.has(g.prev.w) && !g.led && !(date && clock) && !into) return false;
  if (g.atEnd || (into && every0)) return true;
  // "Chem lab Thurs 1-4 rm 12", "yoga 5-6 Friday studio B"
  if (has('time') && date && (/^(rm|room|bldg|building|hall)$/.test(next) || (eventful && !g.atStart && has('time', (a) => a.range)))) return true;
  if (!g.atStart && verb && /^(is|was|will|won't|wont|works?|doesn't|doesnt|isn't|isnt|can't|cant)$/.test(next)) return false; // "text Sam tomorrow works"
  if (g.next?.phone || ((g.next?.kept || g.prev?.kept) && (date || clock || every))) return true;
  if (ANOTHER.test(g.rest)) return false; // "every 1st and 15th"
  if (every && !date && !clock && !g.atStart && /^(read|watch|see|buy|get|rent|finish)$/.test(first) && /^\s+by\s+\p{Lu}/u.test(g.rest)) return false; // "read Every Day by David Levithan"
  if ((date || every) && clock) return true;
  if (g.stop) return true;
  if (g.atStart) {
    if (g.says) return true; // "tomorrow is trash day"
    if (/^(is|was|are|will|to|with|about|from)$/.test(next)) return false;
    if (g.atoms.every((a) => a.mild)) return VERBS.has(next) && !NOTED.test(next);
    if (VERBS.has(next) || /^(i|we|i'm|we're|i'll|my|please|remember|don't)$/.test(next)) return true;
    if (clock || (has('time') && (g.led || (next && has('time', (a) => a.range && !a.quantity))))) return true; // "3pm call Bob", "9-5 work"
    if (every) return /^(every|each)\s/i.test(g.atoms[0].raw) || g.atoms[0].plural || timed;
    if (g.atoms[0].word || (date && g.inside[0].t === 'g')) return true; // "today", "on Friday"
    if (has('date', (a) => (a.onCalendar && !a.weak && !a.fraction) || (a.intro && !a.due))) return true; // "Jan 5 dentist", "in 2 weeks the lease ends"
    if (date && /(?<![\p{L}])due(?:\s+(?:at\s+|by\s+)?\d[\d:]*\s*(?:[ap]\.?m)?)?\s*$/iu.test(g.rest)) return true; // "Monday homework due"
    return date && timed && (eventful || booked || goesOn(next) || ACTIVITIES.has(next)) && !g.atoms[0].intro; // "Monday dentist 2pm"
  }
  const [num] = /^\s*\$?\d[\d.,]*k?(?![\p{L}\d])/iu.exec(g.rest) || [];
  if ((date || every) && num && (num === g.rest.trimEnd() || MEASURE.test(g.rest.slice(num.length)))) return true; // "pay Sam Friday 100", "cabin Friday 2 nights"
  if (date && g.due) return true;
  if (date && g.atoms.some((a) => a.word) && !(PREPS.test(first) && g.next?.t === 'w' && !CONNECTORS.has(next))) return true; // "call bank tomorrow ask about fees"
  if ((date || clock) && goesOn(g.prev?.w) && !verb) return true; // "dinner Friday Olive Garden"
  if (date && solid(g.inside[0]) && (goesOn(g.words) || /^(work|walk|jog|homework|hw|laundry|cleaning|chores|nap)$/.test(g.words) || (/^(read|study)$/.test(g.words) && COUNTED.has(next)))) return true; // "run Saturday 5 miles"
  // "Take vitamins daily with food", "pay sitter weekly $50"
  if (g.atoms.every((a) => a.mild) && g.prev?.t === 'w' && (CONNECTORS.has(next) || /^\$/.test(next)) && !/^(about|for|from|re)$/.test(next)) return true;
  return (CONNECTORS.has(next) || /^(w\/|\$)/.test(next)) && (g.led || date || clock || g.atoms.every((a) => a.t === 'length'));
}

/* ---------- One reading ---------- */

const EMPTY = { kind: 'task', name: '', date: null, start: null, minutes: null, window: null, due: null, repeat: null, on: null, categoryId: null };
export const readingKey = (r) => [r.kind, r.name, r.date, r.start, r.minutes, r.window && `${r.window.start}-${r.window.end}`, r.due && `${r.due.date}@${r.due.min}`, r.repeat && JSON.stringify(r.repeat), r.on].join('|');
const isSet = (r) => r.start != null || r.due || r.repeat || r.window || r.minutes != null;

// One reading from one choice of each part. Null when the parts don't fit together or are past, and
// 'late' when it would run past midnight, which Bearings can't keep.
//   pick: { date, time: { v, end, shift, atom }, part, length, repeat, until, from, span, due: { date, min, shift }, asked }
function build(pick, name, eventful, { today, nowMin }) {
  const r = { ...EMPTY, name, ...(pick.asked ? { asked: true } : {}) };
  const t = pick.time;
  const between = t?.atom.between;
  const start = t && !between ? t.v : null;
  const window = between ? { start: t.v, end: t.end } : pick.part && !pick.due && start == null ? { start: WINDOWS[pick.part][0], end: WINDOWS[pick.part][1] } : null;
  const dueMin = pick.due ? pick.due.min || null : null; // due at midnight: any time that day
  const over = (start != null && start <= nowMin) || (window && window.end <= nowMin) || (dueMin != null && dueMin <= nowMin);
  const tomorrow = addDays(today, 1);

  if (pick.repeat) {
    const { rule, first } = pick.repeat;
    const from = pick.from || pick.date || pick.due?.date || today;
    // "Trash Tuesday 7am every week", said on a Tuesday at 10, starts next Tuesday.
    const said = pick.from || pick.date || pick.due?.date;
    let on = !(from === today && over) ? from : said && !first && !rule.days?.length && rule.unit !== 'day' ? addUnits(today, 1, rule.unit) : tomorrow;
    if (first) on = first(on);
    else if (rule.days?.length) while (!rule.days.includes(weekday(on))) on = addDays(on, 1);
    if (!on || (pick.due?.date && on !== pick.due.date)) return null;
    r.repeat = { until: null, after: 'schedule', ...rule, ...(rule.unit === 'week' ? { days: rule.days.length ? [...rule.days] : [weekday(on)] } : {}) };
    const span = pick.span || pick.repeat.spell;
    r.repeat.until = span?.times ? Array.from({ length: span.times - 1 }).reduce((k) => nextOn(r.repeat, on, k), on)
      : span ? addDays(addUnits(on, span.n, span.unit), -1) : pick.until || null;
    if (r.repeat.until && r.repeat.until < on) return null;
    r.on = on;
    if (said && pick.asked) r.from = said; // a first day that was asked for: the full form doesn't go before it
  } else if (pick.until || pick.from) return null;

  if (start != null) {
    const wanted = t.end ? t.end - start : pick.length;
    let date = r.on || pick.date;
    if (date && t.shift && !r.repeat) date = addDays(date, t.shift);
    if (!date) date = t.atom.onDay || (over ? tomorrow : today);
    if (date < today || (date === today && over)) return null;
    if (wanted && start + wanted > 1440) return 'late';
    r.date = date;
    r.start = start;
    r.kind = (t.end || eventful) && !pick.due ? 'event' : 'task';
    r.minutes = wanted || Math.min(r.kind === 'event' ? 60 : 30, 1440 - start);
    r.said = !!wanted;
  } else {
    if (pick.length) { r.minutes = pick.length; r.said = true; }
    r.window = window;
    if (!r.repeat) {
      // "In the morning", said once the morning has begun, is tomorrow's.
      const date = pick.date || (window ? (window.end > nowMin + 30 && !(pick.part === 'morning' && nowMin >= 300) ? today : tomorrow) : null);
      if (window && date === today && over) return null;
      if (date) r.due = { date, min: null };
    }
  }

  if (pick.due) {
    let date = pick.due.date || r.on || (start == null ? pick.date : null) || (over && start == null ? tomorrow : today);
    if (pick.due.shift) date = addDays(date, pick.due.shift);
    if (date < today || (date === today && dueMin != null && dueMin <= nowMin)) return null;
    if (r.date && !r.repeat && date < r.date) return null;
    // Two days that say different things: "start essay tomorrow due Friday".
    if (!r.repeat && start == null && pick.date && pick.date !== date && !pick.due.shift) return null;
    r.due = r.repeat && dueMin == null ? null : { date, min: dueMin };
    if (pick.part && !(dueMin != null && IN_PART[pick.part](dueMin)) && !pick.partOfDay) r.vague = true; // "due Friday morning"
  }
  // Longer than the time there is for it, or two lengths that differ: "drive 5 hours Friday evening", "work 9-5 30 min".
  if ((window && !between && pick.length > window.end - window.start) || (t?.end && pick.length && pick.length !== t.end - t.v)) r.vague = true;
  return r;
}

/* ---------- The whole line ---------- */

function readLine(text, ctx, keep) {
  const { src, was } = tidy(text);
  // The words to leave alone: where they were read, or their last place in the line.
  const kept = keep.flatMap(({ text: k, at }) => {
    const is = (i) => i != null && low(text.slice(i, i + k.length)) === low(k);
    const spots = is(at) ? [at] : [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${k.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu'))].map((m) => m.index).slice(-1);
    return spots.map((i) => [i, i + k.length]);
  });
  if (!keep.length && across(src)) return { sure: false, reading: { ...EMPTY, name: text.trim() }, offers: [], note: 'overnight', left: [], parts: [] };
  const tokens = scan(src, ctx, (s, e) => kept.some(([a, b]) => was(s) < b && was(e) > a));
  const cats = tokens.filter((t) => t.t === 'cat');
  const cat = cats.length === 1 && cats[0].ids.length === 1 ? cats[0] : null;
  const categoryId = cat ? cat.ids[0] : null;
  const found = groups(tokens, src);
  const said = tokens.filter((t) => !solid(t) && t.t !== 'p' && !t.tag && !found.some((g) => t.s >= g.s && t.e <= g.e));
  const say = said.slice(Math.max(0, said.findIndex((t) => t.t === 'w'))).map((t) => t.w).join(' ');
  // What's in brackets is a note, and says nothing about the hour: "call mom at 5 (she's off work)".
  let depth = 0;
  const asides = new Set(tokens.filter((t) => { if (/^[([]$/.test(t.w || '')) depth++; else if (/^[)\]]$/.test(t.w || '')) depth = Math.max(0, depth - 1); return depth; }));
  const hint = said.filter((t) => !asides.has(t)).map((t) => t.w).join(' ');
  const words = wordsIn(say);
  const eventful = looksLikeEvent(say);
  const all = found.flatMap((g) => g.atoms);
  const timed = all.some((a) => a.t === 'time' && !a.numbers);
  const about = { verb: words.verb, first: words[0] || '', eventful, timed, booked: CLUES.office.test(hint) };

  const catCut = cat && { s: was(cat.s), e: was(cat.e) };
  if (cat && /\(\s*$/.test(text.slice(0, catCut.s)) && /^\s*\)/.test(text.slice(catCut.e))) { // "(#work)"
    catCut.s = text.slice(0, catCut.s).lastIndexOf('(');
    catCut.e = text.indexOf(')', catCut.e) + 1;
  }
  // The line without some parts, in the words as they were typed.
  const without = (gone) => {
    const cuts = [...gone.map((g) => ({ s: was(g.s), e: was(g.e), open: g.open })), ...(cat ? [catCut] : [])]
      .sort((a, b) => a.s - b.s).filter((c, i, list) => !list.some((d, j) => j < i && d.e >= c.e));
    let name = '';
    let from = 0;
    for (let i = 0; i <= cuts.length; i++) {
      let part = text.slice(from, i < cuts.length ? cuts[i].s : text.length).replace(/\s+/g, ' ');
      const cut = cuts[i - 1];
      if (cut && !/^\s*[:;]-?[)(DP]/.test(part)) { // a :) stays
        if (!name || cut.open) part = part.replace(/^[\s,;:.\-\u2010-\u2015)\]|\u00b7\u2022\u2192\u00bb/]+/, '');
        else if (/^\s*\.?\s*$/.test(part)) part = '';
      }
      if (i < cuts.length) part = cuts[i].open ? part.trimEnd() : part.replace(/[-/]$/, '').replace(/(?:\s[-\u2010-\u2015/]+|[\s,;:([@|\u00b7\u2022\u2192\u00bb])+$/, '');
      name += name && part && !cut.open && !/^\s*([,;.!?]|:(?![-)(DP]))/.test(part) ? ` ${part.trimStart()}` : part.replace(/^\s+/, '');
      from = cuts[i]?.e;
    }
    name = name.trim();
    return cuts.length && gone.length && !/(?<![\p{L}])(\p{L}|jr|sr|st|ave|rd|blvd|dr|inc|co|etc)\.$/iu.test(name) ? name.replace(/([^.\s])\.$/, '$1') : name; // "J.R." keeps its last point
  };
  const plain = { ...EMPTY, name: without([]) || text.trim(), categoryId };

  /* What each group is worth */
  const extras = []; // a length or "weekly" inside the name: offered on top, and holds nothing up
  const spare = []; // words that look like a day but are part of the name for good reason
  let used = [];
  for (const g of found) {
    g.ok = stands(g, about);
    if (g.atoms.every((a) => a.t === 'length')) {
      // "30 min walk" is a walk of 30 minutes; "30 minute meals" only says which meals.
      const next = g.next?.w || '';
      const doing = isEvent(next) || ACTIVITIES.has(next);
      const described = DESCRIBED.has(next) || DESCRIBED.has((g.rest.trim().toLowerCase().match(/[\p{L}]+/gu) || [])[1]);
      if (described && !doing) g.ok = false;
      else if (!g.ok) g.ok = (doing && (g.atStart || !g.atoms[0].article)) || (g.atStart && !g.atoms[0].article);
      if (!g.ok) { extras.push(g); continue; }
    } else if (g.atoms.every((a) => a.t === 'repeat' && a.mild) && !g.ok) { extras.push(g); continue; }
    weigh(g);
    if (!g.drop && changes(g)) {
      if (g.atoms.length > 1) for (const a of g.atoms) { a.weak = true; if (a.t === 'time' && a.range) Object.assign(a, { from: a.to, to: undefined, range: false, numbers: false, moved: true, how: a.to.how }); }
      else { g.drop = true; spare.push(low(src.slice(g.s, g.e))); }
    }
    if (g.to && !g.drop) { g.drop = true; spare.push(low(src.slice(g.s, g.e))); } // "move dentist to Friday 3pm" isn't done on Friday
    if (!g.drop) used.push(g, ...(g.tail ? [g.tail] : []));
  }

  // "Ask if the meeting can move from 2 to 3", "raise rent from 900 to 950": what it changes from and to.
  function changes(g) {
    const MOVABLE = /^(calls?|alarm|wake-?up|wake|timer|delivery|bedtime|curfew|time|start|deadline|reminder|slot|hours|naptime|sync|price|rent|rate|thermostat|temp|limit|budget)$/;
    if (!g.atoms.some((a) => a.t === 'time' && a.range && /\sto\s/i.test(a.raw)) || !/^from\s/i.test(src.slice(g.s, g.e))) return false;
    const by = hint.split(' ');
    return by.some((w, i) => MOVED.test(w)
      || ((i === by.indexOf(words[0]) || /^(can|could|to|should|will|would|must|please|and|might|may|we|i|you|they|he|she|let's|lets)$/.test(by[i - 1]))
        && (/^(reschedule|delay|postpone)$/.test(w) || (/^(raise|increase|decrease|reduce|lower)$/.test(w) && !by.some((x) => goesOn(x) || ACTIVITIES.has(x))) || (/^(move|push|change|switch|bump|update|drop|cut|shorten|extend)$/.test(w) && by.some((x) => goesOn(x) || MOVABLE.test(x))))));
  }

  function weigh(g) {
    const last = g.atoms[g.atoms.length - 1];
    const alone = g.atoms.length === 1;
    const beside = (a, ...kinds) => g.atoms.some((b) => b !== a && kinds.includes(b.t));
    const starts = VERBS.has(g.next?.w) || /^(i|we|i'm|i'll|my)$/.test(g.next?.w); // "at five I should..."
    const noun = g.next?.t === 'w' && !g.next.kept && !g.next.phone && !CONNECTORS.has(g.next.w) && !/^(w\/|\$)/.test(g.next.w) && !g.stop;
    for (const a of g.atoms) {
      if (a.t === 'date' && alone && (!eventful || /^\s+(bucks|dollars?|percent|\p{L}+\s*$)/iu.test(g.rest)) && /\p{L}\.?\s*\d{1,2}$/u.test(a.raw) && /^\s+(bucks|dollars?|percent|miles?|pages?|people|times|points|reps)(?![\p{L}])/iu.test(g.rest)) { if (eventful && !/bucks|dollar|percent/i.test(g.rest)) a.weak = true; else { g.drop = true; spare.push(low(src.slice(g.s, g.e))); } } // "venmo May 20 bucks"
      if (a.t === 'time' && a.numbers) {
        // "Work 9-5", "study 3-5 tomorrow"; but not "do problems 2-10" or "2-4 people".
        const things = (/[^s]s$/.test(a.prevWord) && !isEvent(a.prevWord)) || /\d/.test(a.prevWord);
        const counting = /^(read|do|finish|review|memorize|solve|answer|complete|print|watch|run|walk|bike|swim|buy|get|write|grade)$/.test(words[0]);
        const where = a.quantity && !MEASURE.test(g.rest) && beside(a, 'date') && eventful; // "work tomorrow 9-5 downtown"
        if (things || (a.quantity && !(g.atStart && g.ok) && !where) || !(eventful || ((beside(a, 'date', 'part', 'repeat') || (g.atStart && !a.quantity && all.some((b) => b.t === 'date' || b.t === 'repeat'))) && !counting))) { a.weak = true; if (alone && a.quantity) g.drop = !eventful; }
      } else if (a.t === 'time' && a.how === 'bare' && !a.range) {
        if (a.role === 'due' && BY_HOW_MUCH.test(say)) a.weak = true; // "cut spending by 10"
        if (noun && a === last && !(g.atStart && (!alone || starts))) { a.weak = true; if (alone) g.drop = !eventful; } // "look at 3 houses"
      }
      if (a.after && !eventful && (GOALS.has(words[0]) || /\d|\b(miles?|laps?|marathon)\b/.test(say))) a.weak = true; // "run 5k in 30 min"
      if (a.forIt && words.verb && (BOOKING.test(words[0]) || GETTING.test(words[0]) || /^(write|print|prep|prepare|finish|make|bake|cook|iron|pack)$/.test(words[0]))) a.weak = true; // "order pizza for 6pm"
      if (a.due && a.intro && solid(g.inside[0]) && !g.atEnd && all.some((b) => b.t === 'date' && !g.atoms.includes(b))) { g.drop = true; spare.push(low(src.slice(g.s, g.e))); } // "end of year party Friday"
      else if (a.due && !g.atEnd && !g.ok) g.stay = true; // "end of year party"
      if (a.t === 'date' && /^(morning|afternoon|evening|night)'s$/.test(g.next?.w)) { a.weak = true; g.stay = true; } // "tomorrow night's game"
      if (a.short && !g.led && !beside(a, 'time', 'part', 'length') && ((/^sun$/i.test(a.raw) && !eventful) || SITTERS.has(g.prev?.w))) a.weak = true;
      if (a.shaky === 'for' && a.t === 'date' && g.atEnd && alone && (FOR_THEN.test(say) || (a.word && words[0] === 'order'))) { a.role = 'due'; a.shaky = null; } // "homework for Monday"
      if (a.shaky && !(a.role === 'from' && all.some((b) => b.t === 'repeat'))) a.weak = true;
      if (alone && a.t === 'date' && /^(about|re|regarding|abt)$/.test(a.shaky) && g.atEnd) { g.drop = true; spare.push(low(src.slice(g.s, g.e))); } // "text Priya about Saturday"
      if (a.fraction && !beside(a, 'time', 'date') && !g.led) { if (g.atEnd) a.weak = a.unclear || (!a.near && !eventful); else if (a.near) a.weak = true; else g.drop = true; }
      // "Christmas Eve dinner 6pm" and "Christmas dinner at 5" are that day. A Christmas party may not be.
      const theDay = a.soft && timed && (g.atStart || !words.verb) && !all.some((b) => b !== a && b.t === 'date') && (a.exact || g.next?.t === 'time' || /^(dinner|lunch|brunch|breakfast|mass|service|church|morning|at)$/.test(g.next?.w));
      if (theDay && !g.led) g.stay = !beside(a, 'time');
      if (theDay) g.ok = true;
      else if ((a.july || (a.soft && /day|easter/i.test(a.raw) && goesOn(g.next?.w) && !all.some((b) => b !== a && b.t === 'date'))) && g.atStart && noun) { g.stay = true; if (!timed) a.weak = true; } // "4th of July bbq"
      else if (a.soft && !g.led && !(g.atEnd && (a.exact || beside(a, 'time')))) {
        // "Christmas dinner at 5" keeps its name; "buy Christmas tree" has nothing to do with the day.
        const other = all.some((b) => b !== a && b.t === 'date' && !b.soft);
        const yearly = all.some((b) => b.t === 'repeat' && b.rule.unit === 'year');
        if (other || !(g.atEnd || yearly || (timed && !words.verb) || (g.atStart && (timed || !noun)))) g.drop = true;
        a.weak = true;
        g.stay = !g.atEnd;
      }
    }
  }
  // "Throw out leftovers from Monday on Thursday": the clear day counts, the other is part of the name.
  const clear = used.filter((g) => g.ok && g.atoms.some((a) => a.t === 'date' && !a.weak));
  if (clear.length === 1 && !all.some((a) => a.t === 'repeat')) {
    used = used.filter((g) => {
      const other = g !== clear[0] && g.s < clear[0].s && g.atoms.every((a) => a.t === 'date' && a.shaky && a.shaky !== 'after');
      if (other) spare.push(low(src.slice(g.s, g.e)));
      return !other;
    });
  }
  // "End of day tomorrow" is tomorrow.
  for (const g of used) if (g.atoms.some((b) => b.t === 'date' && !b.dayEnd)) g.atoms = g.atoms.filter((b) => !b.dayEnd);

  /* What they add up to */
  const atoms = used.flatMap((g) => g.atoms.map((a) => ({ a, g })));
  // "Sunday school 9am" is on Sunday, and still called Sunday school. So is "Friday's game 7pm".
  const called = tokens.find((t) => t.name && dayInName(t.name, ctx.today));
  const whose = words.verb && !/^(go|attend|watch|join|host|play|catch|see)$/.test(words[0]) ? null : tokens.map((t) => [t, /^(.+)'s$/.exec(t.w || '')?.[1]]).find(([, d]) => d in DAYS || d === 'tomorrow')?.[1];
  const timely = atoms.some(({ a }) => ['time', 'part'].includes(a.t));
  if ((called || whose) && timely && !atoms.some(({ a }) => a.t === 'date' || (a.t === 'repeat' && (a.first || a.rule.days?.length || a.rule.unit !== 'week')))) {
    const day = called ? dayInName(called.name, ctx.today) : { c: whose === 'tomorrow' ? [addDays(ctx.today, 1)] : weekdays(DAYS[whose], '', ctx.today) };
    if (day.c.length) atoms.push({ a: { t: 'date', role: 'when', ...day }, g: { ok: true, stay: true, atoms: [] } });
    else atoms.push({ a: { t: 'unknown', weak: true }, g: { ok: true, stay: true, atoms: [] } }); // "Super Bowl Sunday": some day, but not today
  }
  const unknown = atoms.some(({ a }) => a.t === 'unknown');
  const of = (t, ...role) => atoms.filter(({ a }) => a.t === t && (!role.length || role.includes(a.role)));
  const parts = uniq(atoms.map(({ a }) => a.part).filter(Boolean));
  // "Class MWF Jan 4 to Apr 30": with an end, a list of days repeats.
  const lastDay = atoms.find(({ a }) => a.last);
  // "Family reunion every year July 3-5" goes on for three days; it doesn't stop on the 5th.
  const step = Math.min(...of('repeat').map(({ a }) => (a.rule.unit === 'day' || a.rule.days?.length ? 1 : { week: 7, month: 28, year: 365 }[a.rule.unit]) * a.rule.every));
  const short = !!lastDay && of('repeat').length > 0 && diffDays(lastDay.a.c[0], lastDay.a.last) < step;
  const dayList = of('repeat').length === 1 && of('repeat')[0].a;
  if (dayList.once && (lastDay || of('span').length || of('date', 'until').length || of('date', 'from').length || of('date', 'start').length)) Object.assign(dayList, { once: null, weak: false });
  // "Stats Tues/Thurs 12:30-1:45", "spin class Mon Wed Fri 6am": a class goes on all term.
  else if (dayList.once && all.some((a) => a.t === 'time') && !dayList.eitherDay && !dayList.run && dayList.once.length === dayList.rule.days.length && !THIS_WEEK.test(hint) && (!words.verb || eventful || words[0] === 'practice' || (/^(take|drive|drop|pick|bring)$/.test(words[0]) && words.length > 3 && dayList.raw.includes('/')))
    && (dayList.rule.days.length > 2 || /\//.test(dayList.raw) || TERMLY.test(hint) || SUBJECTS.has(words[0])) && (TAUGHT.test(hint) || SUBJECTS.has(words[0]))) Object.assign(dayList, { once: null, weak: false });
  if (lastDay && dayList && !short) lastDay.a.weak = false;
  const repeating = of('repeat').length > 0;
  const when = atoms.filter(({ a }) => (a.t === 'date' || (a.t === 'time' && !a.between)) && !/^(due|until)$/.test(a.role));
  // A length given too ("study for exam 2 hours tomorrow at 1pm") makes the time this one's own.
  const lastWhen = Math.max(...when.map(({ g }) => g.s ?? -1));
  const lead = said.filter((t) => !asides.has(t) && t.s < lastWhen).map((t) => t.w).join(' ');
  // "Finish slides, meeting is Monday 9am": the slides are due by then.
  // "Buy snacks, party Friday 6pm": so are the snacks.
  const first = words[0] === 'pick' ? '' : words[0];
  const clause = words.verb && used.some((g) => {
    const cut = tokens.findLast((t) => /^[,;-]$/.test(t.w) && t.e <= g.s && t.s > tokens[0].s);
    if (!cut) return false;
    const after = tokens.filter((t) => t.t === 'w' && t.s >= cut.e && t.e <= g.s).map((t) => t.w);
    const errand = tokens.filter((t) => t.w === ',').length === 1 && (words[0] === 'pick' ? FETCHED.test(hint.split(',')[0]) : /^(return|drop|call|email|text|walk|feed)$/.test(first));
    return g.inside.some((t) => t.w === 'is') || ((errand || READYING.test(first)) && after.some(goesOn) && !VERBS.has(after[0]) && g.atoms.some((a) => a.t === 'time'));
  });
  const another = when.some(({ g }) => g.s != null) && !repeating && (clause ? 'by' : found.some((g) => g.atStart && (g.drop || g.stay || extras.includes(g))) ? '' : aboutAnother(hint, lead, {
    timed: when.some(({ a }) => a.t === 'time' && !a.range) && !of('length').length,
    ranged: when.some(({ a }) => a.t === 'time' && a.range),
    long: when.some(({ a }) => a.t === 'time' && a.range && stretches(a, hint, null).some((x) => x.end - x.v >= 180)),
    dayWord: when.some(({ a }) => a.t === 'date' && a.c[0] === ctx.today && a.word),
    asks: used.some((g) => g.inside.some((t) => /^(is|are)$/.test(t.w))) || said.some((t) => /^(if|whether|is|are|he's|she's|they're)$/.test(t.w) && when.some(({ g }) => g.s > t.s)),
  }));
  // "Ask Kim about 3pm tomorrow": that's what to ask about.
  const topic = /^(ask|text|email|tell|remind|message|msg|dm|slack)$/.test(words[0]) && when.some(({ a, g }) => a.t === 'time' && g.inside.indexOf(a) === 1 && /^(about|re|regarding|abt)$/.test(g.inside[0].w));
  // "Check if rent is paid by Friday": the other thing is due then.
  const asksBy = !another && /^(ask|see|check|tell|find|know|confirm|wonder)$/.test(words[0]) && said.some((t) => /^(if|whether|is|are|what's|whats)$/.test(t.w) && of('date', 'due').some(({ g }) => g.s > t.s));
  // "Pick up cake Friday, party 6pm", "gym 6pm, groceries Friday": the day is one thing's and the time another's.
  const apart = (p, q) => {
    const between = tokens.filter((x) => x.s >= p.e && x.e <= q.s);
    const cut = between.findIndex((x) => /^(,|;|and|then|&|\+)$/.test(x.w));
    const next = between.slice(cut + 1).filter((x) => x.t === 'w' && x.w !== 'then');
    if (cut < 0 || p.atStart || !next.length || src[q.s] === ',') return false; // "Friday, Dr. Lee, 3pm"
    return !/^(and|&|\+)$/.test(between[cut].w) || next.some((x) => goesOn(x.w) || VERBS.has(x.w) || ACTIVITIES.has(x.w)); // "7pm with mom and dad Friday"
  };
  const only = (t, not) => used.filter((g) => g.atoms.some((a) => a.t === t) && !g.atoms.some((a) => a.t === not));
  const twoThings = only('date', 'time').some((d) => only('time', 'date').some((t) => (d.s < t.s ? apart(d, t) : apart(t, d))));
  // Thanksgiving every year isn't on one date, and Bearings can only repeat on a date.
  const moving = of('repeat').some(({ a }) => a.rule.unit === 'year') && of('date').some(({ a }) => a.moves);
  // "Class TTh 2pm midterm Feb 25": the class doesn't start then.
  const aside = repeating && used.some((g) => g.prev?.t === 'w' && !g.led && g.atoms.every((a) => a.t === 'date') && used.some((q) => q !== g && q.s < g.s && q.atoms.some((a) => a.t === 'repeat')));
  let doubt = moving || aside || parts.length > 1 || atoms.some(({ a, g }) => a.weak || !g.ok) || !!another || topic || asksBy || twoThings;

  // One day said two ways ("Friday Jan 8") is one day; two different ones are a question.
  const dayChoices = (list) => {
    if (!list.length) return [null];
    const plainDays = list.filter(({ a }) => a.wd == null).map(({ a }) => a.c);
    const both = list.map(({ a }) => (a.wd != null && plainDays.length ? plainDays.flat().filter((k) => weekday(k) === a.wd) : a.c)).reduce((x, y) => x.filter((k) => y.includes(k)));
    return both.length ? uniq(both).map((v) => ({ v, from: list })) : [...list].sort((x, y) => (x.a.wd != null) - (y.a.wd != null)).flatMap((q) => q.a.c.map((v) => ({ v, from: [q] })));
  };
  const offDays = of('except').flatMap(({ a }) => a.days);
  let repeats = of('repeat').map((q) => (offDays.length && (q.a.rule.unit === 'day' || q.a.rule.days?.length) && q.a.rule.every === 1 && !q.a.first
    ? { ...q, a: { ...q.a, rule: { unit: 'week', every: 1, days: (q.a.rule.days || [1, 2, 3, 4, 5, 6, 0]).filter((d) => !offDays.includes(d)) }, both: [q.a] } } : q));
  if (offDays.length) doubt = true;
  // "Tues & Fri every week" is one repeat.
  const bare = repeats.find(({ a }) => a.rule.unit === 'week' && !a.rule.days.length);
  const named = repeats.find(({ a }) => a.rule.unit === 'week' && a.rule.days.length);
  if (repeats.length === 2 && bare && named) {
    if (atoms.every(({ a, g }) => a === named.a || (!a.weak && g.ok)) && parts.length < 2) doubt = false;
    repeats = [{ a: { ...named.a, rule: { ...named.a.rule, every: bare.a.rule.every }, both: [named.a, bare.a], once: null, weak: false }, g: named.g }];
  }
  // "Tennis Friday 7pm every month": the 4th Friday, or the 25th?
  const byDay = repeats.length === 1 && repeats[0].a.rule.unit === 'month' && !repeats[0].a.first && of('date', 'when').length > 0 && of('date', 'when').every(({ a }) => a.dow);
  if (byDay) {
    doubt = true;
    const [{ a, g }] = repeats;
    repeats = [{ a: { ...a, rule: { ...a.rule, monthBy: 'nth' }, both: [a], other: { ...a } }, g }];
  }
  let whenDates = of('date', 'when');
  let days = dayChoices(whenDates);
  // "Every day until Tuesday", said on a Tuesday, means the next one.
  const ends = dayChoices(of('date', 'until')).sort((x, y) => (x?.v === ctx.today) - (y?.v === ctx.today));
  const dueEnd = repeats.length ? of('date', 'due') : []; // "study every day due Jan 10"
  const bareWeek = repeats.some(({ a }) => a.rule.unit !== 'day' && !a.rule.days?.length);
  const untils = !repeats.length ? [null] : ends[0] ? ends : lastDay && !short ? [{ v: lastDay.a.last, from: [lastDay] }] : dueEnd.length && !bareWeek ? dayChoices(dueEnd) : [null];
  if (dueEnd.length && !bareWeek && untils[0]) doubt = true;
  const froms = repeats.length ? dayChoices(of('date', 'from', 'start')) : [null];
  if (!repeats.length && of('date', 'until', 'from', 'start').length) {
    // With nothing repeating, "until Friday" and "from Friday" are just days to ask about.
    whenDates = of('date', 'when', 'until', 'from', 'start');
    days = dayChoices(whenDates);
    doubt = true;
  }
  // "Every Tuesday" said on a Tuesday starts today; so does a date with today's own number.
  if (repeats.length && days.length > 1 && days.every((c) => c.from.length === whenDates.length)) days = [days.find((c) => c.v === ctx.today) || days[0]];
  const whenTimes = of('time', 'when', 'from', 'start');
  const dueTimes = of('time', 'due');
  // "Thursday 6:30am", said on a Thursday at 9, is next week's.
  const past = (a) => (a.range ? stretches(a, hint, parts[0]) : a.from.v != null ? [{ v: a.from.v }] : hoursFor(a.from.am, hint, parts[0])).every((w) => !w.shift && w.v <= ctx.nowMin);
  if (days.length > 1 && whenTimes.length && whenTimes.every(({ a }) => past(a)) && days.some((c) => c.v !== ctx.today)) days = days.filter((c) => c.v !== ctx.today);
  const dues = dueEnd.length && !bareWeek ? [null] : dayChoices(of('date', 'due'));

  let late = false;
  const timeChoices = (list, date, due) => (list.length ? list.flatMap(({ a, g }) => {
    const got = timesFor(a, { say: repeating && SUBJECTS.has(words[0]) && words.length < 3 ? `${hint} class` : hint, part: parts[0] || null, date, due, anyDay: atoms.some(({ a: b }) => ['date', 'repeat', 'unknown'].includes(b.t)), again: repeating, ...ctx });
    if (got.doubt) doubt = true;
    if (got.late) late = true;
    return got.ways.map((w) => ({ ...w, atom: a, g }));
  }) : [null]);
  const onlyDay = days.length === 1 ? days[0]?.v : null;
  const times = timeChoices(whenTimes, onlyDay, false);
  const dueBy = timeChoices(dueTimes, (dues.length === 1 ? dues[0]?.v : null) || onlyDay, true);
  if (late) return { sure: false, reading: plain, offers: [], note: 'overnight', left: [], parts: [] };
  const lengths = of('length');
  const spent = lengths.length ? [lengths[0].a.min, lengths[0].a.or].filter(Boolean) : [null]; // "2-3 hours"
  const spans = of('span');
  // "Work until 5": when does it start?
  if ([days, dues, untils, froms, times, dueBy].some((c) => c.length > 1) || [repeats, lengths, spans].some((c) => c.length > 1) || of('time', 'until').length) doubt = true;

  /* Every reading there could be */
  // A group leaves the name when everything in it was used, or was one of a choice ("8am and 8pm").
  // "Finish project 2 tomorrow" read without the 2 gives up only "tomorrow".
  const taken = (g, a, picked) => picked.has(a) || g.atoms.some((b) => picked.has(b) && b.t === a.t);
  const lessNumber = (g, picked) => {
    const [a, b] = g.atoms;
    return a?.t === 'time' && a.weak && a.how === 'bare' && b && !taken(g, a, picked) && g.atoms.slice(1).every((c) => taken(g, c, picked))
      ? { ...g, of: g, s: g.inside[g.inside.indexOf(a) + 1].s, prev: a, atoms: g.atoms.slice(1) } : g;
  };
  const goneFor = (picked) => used.map((g) => lessNumber(g, picked)).filter((g) => !g.stay && g.atoms.every((a) => taken(g, a, picked))
    && (g.ok || ((g.atStart || g.atEnd || g.atoms.some((a) => a.word || a.near)) && !BESIDE.has(g.prev?.w) && !g.atoms.some((a) => ['from', 'about', 'since', 'after', 're', 'regarding', 'abt'].includes(a.shaky)))));
  const ways = [];
  const tryOne = ({ rep = null, day = null, time = null, due = null, dueTime = null, part = parts[0] || null, base = 0, length = spent[0] }) => {
    const picked = new Set([...(day?.from || []).map((q) => q.a), ...(due?.from || []).map((q) => q.a), ...[time?.atom, dueTime?.atom].filter(Boolean), ...(rep ? rep.a.both || [rep.a] : [])]);
    for (const { a } of atoms) if (['length', 'part'].includes(a.t) || (rep && (a.t === 'span' || a.t === 'except' || (a.t === 'date' && (['until', 'from', 'start'].includes(a.role) || untils[0]?.from.some((q) => q.a === a)))))) picked.add(a);
    const gone = goneFor(picked);
    let dueDate = due?.v || null;
    if (due && !dueTime && used.some((g) => g.before && g.atoms.includes(due.from[0].a))) { dueDate = addDays(dueDate, -1); doubt = true; } // before Friday is by Thursday
    const r = build({
      date: day?.v || null, time, part, length, repeat: rep?.a || null,
      until: rep ? untils[0]?.v : null, from: rep ? froms[0]?.v : null, span: rep ? spans[0]?.a : null,
      // "Due Friday night" is by the end of Friday. "In the evening by Friday" isn't.
      partOfDay: !of('part').length || used.some((g) => { const i = g.atoms.findIndex((a) => a.t === 'date' && a.role === 'due'); return i >= 0 && g.atoms.findIndex((a) => /evening|night/.test(a.part)) > i; }),
      due: due || dueTime ? { date: dueDate, min: dueTime ? dueTime.v : null, shift: dueTime?.shift || 0 } : null,
      // A date was given for its first day. "Friday" only says which day of the week; "from Friday" is a date.
      asked: !!((rep && froms[0]) || day || due)?.from.some(({ a }) => a.t === 'date' && (!a.byName || ['from', 'start'].includes(a.role))),
    }, without(gone), eventful, ctx);
    if (r === 'late') { late = true; return; }
    if (!r || !isSet(r)) return;
    r.categoryId = categoryId;
    if (r.vague) doubt = true;
    const inGone = cat && gone.some((g) => cat.s >= g.s && cat.e <= g.e);
    const pieces = [...gone.map((g) => text.slice(was(g.s), was(g.e))), ...(cat && !inGone ? [text.slice(was(cat.s), was(cat.e))] : [])];
    if (nonsense({ ...r, pieces: [r.name] }, { ...ctx, text, used: pieces })) return;
    const edges = gone.map((g) => (g.prev?.name ? { after: src.slice(g.e).trim().split(/\s+/)[0], tail: '' } : { due: g.inside.some((t) => DUE.has(t.w)), before: src.slice(0, g.s).trim().split(/\s+/).pop(), before2: src.slice(0, g.s).trim().split(/\s+/).slice(-2, -1)[0], time: g.atoms.some((a) => a.t === 'time'), after: src.slice(g.e).trim().split(/\s+/)[0], tail: src.slice(g.e, g.e + 24) }));
    // Best first: what uses most of the line, from groups that stand where a day or time would.
    const clean = used.every((g) => g.ok || !g.atoms.some((a) => picked.has(a)));
    // "Toy Story 3 tonight": the number is more likely part of the name.
    const guess = time?.atom.weak && !time.atom.moved && time.atom.how === 'bare' && !time.atom.range && (words.verb || (NUMBERED.test(time.atom.prevWord) && time.atom.from.am < 300));
    if (guess && time.shift) return;
    ways.push({ r, edges, gone, score: base + picked.size + (clean ? 3 : 0) + (time?.atom.near ? 4 : 0) - (guess ? 4 : 0), dated: !!(day || due || rep || time?.atom.onDay), repeats: !!rep, timed: !!(time || dueTime) });
  };
  const maybe = (list, choices) => (choices[0] && list.some(({ a, g }) => a.weak || !g.ok) ? [...choices, null] : choices);
  if (atoms.length > 10) return { sure: false, reading: plain, offers: [], note: 'unsure', left: [], parts: [] }; // a pasted list
  const once = repeats.length === 1 && repeats[0].a.once ? repeats[0] : null;
  for (const rep of [...repeats.flatMap((q) => (q.a.other ? [q, { a: { ...q.a.other, both: [q.a] }, g: q.g }] : [q])), ...(!repeats.length || repeats.some(({ a, g }) => a.weak || !g.ok) ? [null] : [])]) {
    // A list of days that may not repeat: "camping Friday to Sunday".
    const single = !rep && repeats.length === 1 ? (once ? once.a.once.map((d) => weekdays(d, '', ctx.today)[0]) : [repeats[0].a.onceOn].filter(Boolean)).map((v) => ({ v, from: [repeats[0]] })) : [];
    for (const day of single.length ? single : maybe(whenDates, days)) {
      for (const time of maybe(whenTimes, times)) {
        // "Friday 2pm-10pm and Saturday 9am-5pm": each time goes with its own day.
        if (day && time && whenDates.length > 1 && whenDates.length === whenTimes.length && day.from.length === 1 && whenDates.indexOf(day.from[0]) !== whenTimes.findIndex((q) => q.a === time.atom)) continue;
        for (const due of dues) {
          for (const dueTime of maybe(dueTimes, dueBy)) for (const length of spent) tryOne({ rep, day, time, due, dueTime, length, base: single.length && once?.a.eitherDay && !whenTimes.length ? 2 : 0 });
        }
      }
      // Two days for one thing, "start essay tomorrow due Friday": it's due on the later one.
      if (day && dues[0] && !whenTimes.length) for (const due of dues) if (due.v !== day.v) { doubt = true; tryOne({ rep, due }); }
    }
    for (const alt of parts.length && repeats[0]?.a.also ? [repeats[0].a.also] : []) if (rep) tryOne({ rep, part: alt });
  }
  // Nothing fits, because the time has passed: the day still might.
  if (!ways.length && !late) {
    doubt = true;
    for (const day of days) if (day) tryOne({ day, part: null });
    for (const due of dues) if (due) tryOne({ due, part: null });
  }

  const seen = new Set();
  let list = ways.filter((w) => w.dated || !(unknown || (ways.some((v) => v.dated) && (whenDates.length || repeats.length)))) // "shift 4-10 sat" isn't about today
    .sort((a, b) => b.score - a.score)
    .filter(({ r }) => { const k = readingKey(r); return seen.has(k) ? false : seen.add(k); });
  // Words that were read but are still in the name aren't missed ones: they're why it asks.
  if (list[0] && used.some((g) => !g.stay && !list[0].gone.some((c) => c === g || c.of === g))) doubt = true;
  const allow = [...keep.map((k) => k.text), ...spare, ...used.map((g) => low(src.slice(g.s, g.e)))].map((k) => ` ${low(k).replace(/[^\p{L}\p{N}:/.&'-]+/gu, ' ').trim()} `);
  const best = list[0];
  const left = (best ? leftovers(best.r.name, best.edges, best) : leftovers(plain.name)).filter((l) => !allow.some((k) => k.includes(` ${l} `) || ` ${l} `.includes(k)));
  const extra = (r) => extras.flatMap((g) => g.atoms).slice(0, 2).map((a) => withExtra(r, a, ctx)).filter(Boolean);

  if (!best) {
    const nothing = !atoms.length;
    return { sure: nothing && !left.length, reading: plain, offers: nothing ? extra(plain) : [], note: late ? 'overnight' : left.length ? 'left' : nothing ? (cats.length && !cat ? 'category' : '') : words.length ? 'unsure' : 'name', left, parts: [] };
  }
  // "Weekly meeting Monday 10am": every week, or just this once?
  const habit = best.r.start != null ? extras.find((g) => g.atoms[0].t === 'repeat' && (eventful || g.atStart)) : null;
  if (habit && !best.r.repeat) {
    doubt = true;
    const name = habit.atStart && !eventful && /^(daily|nightly)$/i.test(habit.atoms[0].raw) ? without([...best.gone, habit]) : best.r.name; // "daily meds 9pm"
    list = [{ ...best, r: withExtra({ ...best.r, name }, habit.atoms[0], ctx) }, ...list];
  }
  // "Bi-weekly standup Mondays 9am": every week, or every other?
  const twice = extras.find((g) => g.atoms[0].rule?.unit === 'week' && g.atoms[0].rule.every === 2);
  if (twice && best.r.repeat?.unit === 'week' && best.r.repeat.every === 1) {
    doubt = true;
    list = [{ ...best, r: { ...best.r, name: without([...best.gone, twice]), repeat: { ...best.r.repeat, every: 2 } } }, ...list];
  }
  // "Book club 3rd Thursday": once, or every month?
  const nth = atoms.find(({ a }) => a.monthly)?.a;
  if (nth && !best.r.repeat && (best.r.date || best.r.due)) list = [list[0], { ...best, r: withExtra(best.r, nth.monthly, ctx) }, ...list.slice(1)];
  // "Study for exam Friday 9am": by then, or at that time?
  if (another && best.r.start != null && !best.r.repeat) {
    const by = { ...best, r: { ...best.r, kind: 'task', date: null, start: null, minutes: best.r.said && of('length').length ? best.r.minutes : null, said: best.r.said && of('length').length > 0, due: { date: best.r.date, min: best.r.start || null } } };
    list = another === 'by' ? [by, ...list] : [list[0], by, ...list.slice(1)];
  }

  if (!doubt && list.length === 1 && !left.length) {
    return { sure: true, reading: best.r, offers: extra(best.r), note: '', left, parts: atoms.filter(({ a }) => a.raw).map(({ a }) => ({ kind: a.t, text: text.slice(was(a.s), was(a.e)), at: was(a.s) })) };
  }
  // Words it couldn't read are still in the offers' names. With a joining word left hanging, the whole line is.
  const hanging = left.some((l) => /^(is|at|or|and|until|till|every|due|to|the|from|of|next)$/.test(l));
  const offers = list.slice(0, 4).map(({ r }) => (hanging ? { ...r, name: plain.name } : r));
  return { sure: false, reading: plain, offers: words.length ? offers : [], note: !words.length ? 'name' : left.length ? 'left' : 'unsure', left, parts: [] };
}

function withExtra(r, a, ctx) {
  if (a.t === 'length') return r.said || (r.start != null && r.start + a.min > 1440) ? null : { ...r, minutes: a.min, said: true };
  if (r.repeat) return null;
  const on = r.date || r.due?.date || ctx.today;
  const due = r.due && r.due.min == null ? null : r.due;
  return { ...r, due, repeat: { until: null, after: 'schedule', ...a.rule, ...(a.rule.unit === 'week' ? { days: [weekday(on)] } : {}) }, on, ...(r.asked ? { from: on } : {}) };
}

// Reads a line. ctx: { today, nowMin, categories }. opts.keep: parts to leave in the name after all;
// opts.pick: the readingKey of an offer that was tapped.
// Returns { sure, reading, offers, note, left, parts }. `reading` is what adding it now would save, and
// `offers` are the other readings to tap. note says why it isn't sure: 'unsure' (more than one way to
// read it), 'left' (the words in `left` look like a day or time it couldn't read), 'overnight',
// 'name' (no name), 'category' (more than one fits), or 'failed' with the error.
// "Remind me to call the pharmacy" is about calling the pharmacy.
const bare = (name) => name.replace(/^(?:(?:hey|ok|okay|please|pls)[,\s]+)*(?:remind me|reminder)\s+to\s+(?=\S)/i, '');
const named = (r) => ({ ...r, name: bare(r.name) });

export function readQuick(text, { today, nowMin = 0, categories = [] }, { keep = [], pick = null } = {}) {
  const line = String(text ?? '').trim();
  const plain = { ...EMPTY, name: line };
  if (!line || line.length > 1000) return { sure: true, reading: plain, offers: [], note: '', left: [], parts: [] }; // a pasted page isn't one thing to do
  try {
    const read = readLine(line, { today, nowMin, categories }, keep.map((k) => (typeof k === 'string' ? { text: k } : k)));
    const got = { ...read, reading: read.sure ? named(read.reading) : read.reading, offers: read.offers.map(named).filter((r) => !unfit(r, today)) };
    const chosen = pick && got.offers.find((r) => readingKey(r) === pick);
    return chosen ? { ...got, sure: true, picked: true, reading: chosen } : got;
  } catch (error) {
    return { sure: true, reading: plain, offers: [], note: 'failed', left: [], parts: [], error };
  }
}

/* ---------- Saying it, and saving it ---------- */

const mid = (s) => s.replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase());
const dayText = (k, today) => {
  const near = fmtDay(k, today);
  const far = yearOf(k) !== yearOf(today) ? `, ${yearOf(k)}` : '';
  return near === fmtShortDate(k) ? near + far : `${near}, ${fmtShortDate(k)}${far}`;
};

// What a reading sets, in plain words: "Fri, Dec 25, 3pm to 4pm". Empty when it's only a name.
export function sayReading(r, today) {
  const out = [];
  if (r.repeat) out.push(`${describeRule(r.repeat, r.on)}${r.on === today ? '' : `, starting ${mid(dayText(r.on, today))}`}`);
  if (r.start != null) {
    if (!r.repeat) out.push(dayText(r.date, today));
    out.push(r.kind === 'event' ? fmtRange(r.start, r.start + r.minutes) : fmtTime(r.start));
  }
  if (r.window) out.push(`between ${fmtTime(r.window.start)} and ${fmtTime(r.window.end)}`);
  if (r.due) out.push(`due ${mid(dayText(r.due.date, today))}${r.due.min != null ? ` ${fmtTime(r.due.min)}` : ''}`);
  // A task's usual half hour goes without saying. One too late in the day for that says what it gets.
  if (r.kind === 'task' && (r.said || (r.start != null && r.minutes !== 30))) out.push(fmtSpan(r.minutes));
  if (!out.length) return '';
  const s = out.join(', ');
  return s[0].toUpperCase() + s.slice(1);
}

// The line just as it was typed, with nothing read out of it.
export const asTyped = (line) => ({ ...EMPTY, name: line });

// The same reading as a task or as an event. An event needs a time, and has no due date.
export function asKind(r, kind) {
  if (kind === r.kind || (kind === 'event' && r.start == null)) return r;
  return { ...r, kind, ...(kind === 'event' ? { due: null, window: null } : {}), minutes: r.said ? r.minutes : Math.min(kind === 'event' ? 60 : 30, 1440 - r.start) };
}

// A reading with a day but no time, once a time is picked for it. 'past' if that time has gone by, 'late'
// if it would run past midnight. A repeat whose time has gone by today starts on its next day.
export function atTime(r, start, { today, nowMin }) {
  const kind = looksLikeEvent(r.name) ? 'event' : 'task';
  const minutes = r.said ? r.minutes : Math.min(kind === 'event' ? 60 : 30, 1440 - start);
  if (start + minutes > 1440) return 'late';
  let date = r.on || r.due?.date || today;
  if (date === today && start <= nowMin) {
    date = r.repeat ? nextOn(r.repeat, r.on, today) : null;
    // The next one is on the same date: the 31st doesn't turn into the 28th because February is next.
    const byDate = r.repeat && (r.repeat.unit === 'year' || (r.repeat.unit === 'month' && (r.repeat.monthBy || 'date') === 'date'));
    while (date && byDate && date.slice(8) !== r.on.slice(8)) date = nextOn(r.repeat, r.on, date);
  }
  if (!date || date < today) return 'past';
  return { ...r, kind, date, start, minutes, window: null, due: null, on: r.repeat ? date : null };
}

// Why it can't be saved as it stands, by the full form's own rules, or '' when it can: "drive 5 hours
// Friday evening" is longer than the evening.
export function unfit(r, today) {
  if (r.window && r.window.end - r.window.start < (r.minutes || 30)) return 'Longer than its time window';
  if (r.start == null) return '';
  if (!(r.minutes > 0) || r.start + r.minutes > 1440) return 'Runs past midnight';
  if (r.kind === 'event') return '';
  const fits = checkPlacement(toTask(r), r.date, r.start, { today });
  return fits.ok ? '' : fits.reason;
}

export function toTask(r) {
  return {
    title: r.name, categoryId: r.categoryId, minutes: r.minutes || 30, days: [], window: r.window, deadline: r.due,
    untilDone: false, timeSensitive: false, scheduled: r.start != null ? { date: r.date, start: r.start } : null, doneAt: null,
    ...(r.repeat ? { repeat: r.repeat, on: r.on, repeatFrom: r.on } : {}),
  };
}

export function toEvent(r) {
  const { after, ...rule } = r.repeat || {};
  return {
    title: r.name, categoryId: r.categoryId, start: r.start, end: r.start + r.minutes, exceptions: {},
    ...(r.repeat ? { repeat: rule, startDate: r.on } : { repeat: 'once', date: r.date }),
  };
}
