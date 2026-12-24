// The tree of your life: your real plans in time order, from what's behind you to someday. No
// screen here (views/tree.js draws it). It reads the plans themselves (life.js), so the tree and
// your plans can't disagree. Two kinds of its own, in the life store:
//   mark    something from your past: { title, on, end, going, about, note }
//           on, end  'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', as much as you know; end is null for one time
//           going    true when it's still going, so it has no end
//           about    true when it's a guess
//   change  something that happened to you, and what it did to your plans: the same fields, plus
//           hits: [{ planId, did, from, to, at }]  did 'keep', 'move' or 'end'; from and to only
//           for a move, as in a plan's moves
// A choice, its paths and what comes of it will hang off the same stops later.

import {
  livePlans, activePlans, periodEnded, periodLabel, planTime, timeKey, withMove, moveWords, cleanText, cleanName, monthName, LATER,
} from './life.js';
import { routineRuns, STALL_DAYS } from './magnetism.js';
import { ruleOf } from './repeat.js';
import { goalShares, goalSaved } from './plans.js';
import { currentBalance } from './budget.js';
import { fmtMoney } from './money.js';
import { addDays, diffDays, fromKey, toKey, fmtShortDate, MONTH_LONG, pad } from './dates.js';

// How much shows at once. Sensible picks, all here so they're easy to change.
export const SHOW = {
  now: 5, // plans at Now
  stop: 4, // plans or marks at any other stop
  years: 10, // past years with a stop each; before that, one per ten years
};
export const LIMITS_MARK = { title: 100, note: 2000 };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const yearOf = (key) => Number(String(key || '').slice(0, 4));
const dayOf = (ms) => toKey(new Date(ms));

/* ---------- When something was ---------- */

// When a plan was really finished, and the change that ended it, each belong to one closing: both carry its
// closedAt. Version 38 opens and closes a plan again without knowing of them, and they count for nothing then.
const ofThisClosing = (v, p) => (v?.at && v.at === p.closedAt ? v : null);
export const closedOnOf = (p) => ofThisClosing(p.closedOn, p)?.on || null;
export const endedByOf = (p) => ofThisClosing(p.endedBy, p)?.id || null;

export const liveMarks = (records) => records.filter((r) => !r.deleted && r.kind === 'mark');
export const liveChanges = (records) => records.filter((r) => !r.deleted && r.kind === 'change');

// What was typed for a time, as { on } or { error }. Nothing typed is { on: null }.
export function readWhen({ year, month, day }, today) {
  const y = String(year ?? '').trim();
  const m = String(month ?? '').trim();
  const d = String(day ?? '').trim();
  if (!y) return m || d ? { error: 'Add the year.' } : { on: null };
  if (!/^\d{4}$/.test(y) || Number(y) < 1900) return { error: 'Write the year with four numbers, like 2014.' };
  if (d && !m) return { error: 'Pick the month too, or leave the day empty.' };
  let on = y;
  if (m) on += `-${pad(Number(m))}`;
  if (d) {
    on += `-${pad(Number(d))}`;
    if (!/^\d{1,2}$/.test(d) || toKey(fromKey(on)) !== on) return { error: `${MONTH_LONG[Number(m) - 1]} ${y} doesn't have a day ${d}.` };
  }
  if (on > today.slice(0, on.length)) return { error: "That hasn't happened yet. Use a plan for what's ahead." };
  return { on };
}

// The parts again, for the boxes of a form.
export const whenParts = (on) => ({ year: (on || '').slice(0, 4), month: String(Number((on || '').slice(5, 7)) || ''), day: String(Number((on || '').slice(8, 10)) || '') });

// "2014", "June 2014", "June 12, 2014".
export function whenWords(on) {
  const s = String(on || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${MONTH_LONG[Number(s.slice(5, 7)) - 1]} ${Number(s.slice(8))}, ${s.slice(0, 4)}`;
  if (/^\d{4}-\d{2}$/.test(s)) return monthName(s);
  return s || 'No date';
}
export function markWhen(m) {
  const words = `${whenWords(m.on)}${m.going ? ' to now' : m.end ? ` to ${whenWords(m.end)}` : ''}`;
  return m.about ? `About ${words}` : words;
}

// The same under a stop that already says the year: "June 12", or nothing when only the year is known.
export function whenUnder(m) {
  if (m.end || m.going || !/^\d{4}(-|$)/.test(String(m.on || ''))) return markWhen(m);
  const words = whenWords(m.on).replace(/,? ?\d{4}$/, '');
  return m.about ? (words ? `About ${words}` : 'A guess') : words;
}

export function markError(m) {
  if (!cleanName(m.title)) return m.kind === 'change' ? 'Say what happened.' : 'Give it a short name.';
  if (!m.on) return 'Add at least the year.';
  if (m.end) {
    const n = Math.min(m.on.length, m.end.length);
    if (m.end.slice(0, n) < m.on.slice(0, n)) return 'It ends before it starts. Check the years.';
  }
  return '';
}
export const cleanMark = (m) => ({
  title: cleanName(m.title).slice(0, LIMITS_MARK.title), on: m.on, end: m.going ? null : m.end || null, going: !!m.going, about: !!m.about, note: cleanText(m.note, LIMITS_MARK.note),
});

/* ---------- Something changed ---------- */

// The bigger plan it serves once it's for a longer span: the first one up the line that's still bigger.
const bySpan = { '5y': 0, '1y': 1, '1m': 2 };
function stillAbove(plan, horizon, all) {
  const find = (id) => all.find((x) => x.id === id);
  let up = find(plan.parentId);
  for (let i = 0; up && bySpan[up.horizon] >= bySpan[horizon] && i < 5; i++) up = find(up.parentId);
  return up ? up.id : horizon === plan.horizon ? plan.parentId || null : null;
}

// What to save when a change is answered: the change with what it did, then each plan it moved or
// ended. answers: { planId: { did, to } }; all: every plan, to keep what each one serves. What it did before stays on it; "kept" is replaced.
export function applyChange(change, plans, answers, now = Date.now(), all = plans) {
  const out = [];
  const hits = [];
  // What each plan serves is worked out from the spans they'll all have once it's saved.
  const later = all.map((x) => (answers[x.id]?.did === 'move' && answers[x.id].to ? { ...x, horizon: answers[x.id].to.horizon } : x));
  for (const p of plans) {
    const a = answers[p.id];
    if (!a) continue;
    if (a.did === 'end') {
      hits.push({ planId: p.id, did: 'end', at: now });
      out.push({ ...p, status: 'dropped', closedAt: now, closedOn: null, endedBy: { id: change.id, at: now } });
    } else if (a.did === 'move' && a.to && timeKey(a.to) !== timeKey(p)) {
      hits.push({ planId: p.id, did: 'move', from: planTime(p), to: a.to, at: now });
      out.push({ ...withMove(p, a.to, 'change', { now, by: change.id }), parentId: stillAbove(p, a.to.horizon, later) });
    } else hits.push({ planId: p.id, did: 'keep', at: now });
  }
  const seen = new Set(hits.map((h) => h.planId));
  const before = (change.hits || []).filter((h) => h.did !== 'keep' || !seen.has(h.planId));
  return [{ ...change, kind: 'change', hits: [...before, ...hits] }, ...out];
}

// Whether Save goes through the plans: always from that step, and from the step before it once any answer
// moves or ends one.
export const plansCount = (answers, onPlans) => onPlans || Object.values(answers).some((a) => a.did !== 'keep');

const hitCount = (hits, did) => hits.filter((h) => h.did === did).length;
// "Moved 1, ended 2, kept 4." for a change. Each plan counts once, by the last thing done to it.
export function hitWords(change) {
  const last = new Map();
  for (const h of change.hits || []) if (h.did !== 'keep' || !last.has(h.planId)) last.set(h.planId, h);
  const hits = [...last.values()];
  const bits = [['move', 'moved'], ['end', 'ended'], ['keep', 'kept']].filter(([k]) => hitCount(hits, k)).map(([k, w]) => `${w} ${hitCount(hits, k)}`);
  if (!bits.length) return '';
  if (hits.every((h) => h.did === 'keep')) return 'It left your plans as they were.';
  return `${bits.join(', ').replace(/^./, (c) => c.toUpperCase())}.`;
}

/* ---------- Where a plan stands ---------- */

export const STANDINGS = { moving: 'Moving', behind: 'Behind', notStarted: 'Not started', unknown: 'Not known' };

// Where a plan stands, from what's linked to it and its time: { key, word, why }. Behind only when
// something is past its date, slipping, or under an even pace. Moving only when something linked
// was done, or money went in, in the last 30 days. When there's nothing to tell from, it says so.
// data: the state's life, tasks, moneyPlans, accounts and transactions.
export function standing(plan, data, today, seen = new Set()) {
  const say = (key, why) => ({ key, word: STANDINGS[key], why });
  const cutoff = fromKey(addDays(today, -STALL_DAYS)).getTime();
  const linked = (x) => !x.deleted && (x.planIds || []).includes(plan.id);
  const late = [];
  const recent = [];
  const rest = []; // true things that don't settle it
  let doneAt = 0; // when something linked was last done
  let open = 0;
  let known = 0; // things linked that can say something
  const dated = (key) => `${fmtShortDate(key)}${key.slice(0, 4) === today.slice(0, 4) ? '' : `, ${key.slice(0, 4)}`}`;
  const did = (at) => { doneAt = Math.max(doneAt, at || 0); return (at || 0) >= cutoff; };

  const tasks = data.tasks.filter(linked);
  const once = tasks.filter((t) => !ruleOf(t));
  if (once.length) {
    known += once.length;
    const done = once.filter((t) => t.doneAt);
    open += once.length - done.length;
    const isRecent = done.map((t) => did(t.doneAt)).some(Boolean);
    if (isRecent) recent.push(`${done.length} of ${plural(once.length, 'task')} done.`);
    const over = once.filter((t) => !t.doneAt && t.deadline && t.deadline.date < today);
    if (over.length === 1) late.push(`"${over[0].title}" was due ${fmtShortDate(over[0].deadline.date)}.`);
    else if (over.length) late.push(`${over.length} tasks are past their dates.`);
  }
  const repeats = tasks.filter((t) => ruleOf(t));
  if (repeats.length) {
    known += repeats.length;
    if (repeats.some((t) => !t.doneAt)) open++;
    const n = repeats.filter((t) => t.doneAt && did(t.doneAt)).length;
    if (n) recent.push(`Repeating tasks done ${n === 1 ? 'once' : `${n} times`} in 30 days.`);
    for (const r of routineRuns(data.tasks, linked, today)) {
      if (r.lateDays >= 7) late.push(`"${r.title}" is ${r.lateDays} days past its day.`);
      else if (r.skipped >= 2 && r.skipped >= r.done) late.push(`"${r.title}" was missed ${r.skipped} of the last ${r.expected} times.`);
    }
  }

  const shares = goalShares(data.moneyPlans.filter((m) => !m.deleted && m.kind === 'goal'));
  for (const m of data.moneyPlans.filter(linked)) {
    if (m.kind === 'planned') {
      known++;
      if (m.doneAt) { if (did(m.doneAt)) recent.push(`${m.name} is paid.`); continue; }
      open++;
      if (m.date && m.date < today) late.push(`${m.name} was due ${fmtShortDate(m.date)} and isn't marked paid.`);
      continue;
    }
    if (m.kind !== 'goal') continue;
    const account = data.accounts.find((a) => a.id === m.accountId && !a.deleted);
    const share = shares.get(m.id) || 0;
    const balance = account ? currentBalance(account, data.transactions) : null;
    const saved = goalSaved(balance?.amount ?? null, share);
    open++;
    if (saved == null) { rest.push(`${m.name} has no balance to go by yet.`); continue; }
    known++;
    const sofar = `${fmtMoney(saved)} of ${fmtMoney(m.target)} saved`;
    // An old balance can't say how it's going now.
    if (balance.asOf < addDays(today, -STALL_DAYS)) {
      rest.push(`${sofar} as of ${dated(balance.asOf)}${m.by && m.by < today ? `, and it was due ${dated(m.by)}` : ''}. No newer balance.`);
      continue;
    }
    if (saved >= m.target) { open--; rest.push(`${sofar}.`); continue; }
    if (m.by && m.by < today) { late.push(`${sofar}, and it was due ${fmtShortDate(m.by)}, ${m.by.slice(0, 4)}.`); continue; }
    // An even pace runs from the day the goal was made; up to a month under it isn't called behind.
    const start = m.createdAt ? dayOf(m.createdAt) : null;
    const days = start && m.by ? diffDays(start, m.by) : 0;
    const gone = start ? diffDays(start, today) : 0;
    if (days > 0 && saved < (m.target * (gone - 30)) / days) { late.push(`${sofar}, under an even pace.`); continue; }
    const net = data.transactions.reduce((n, t) => (!t.deleted && t.accountId === m.accountId && t.date > addDays(today, -STALL_DAYS) && t.date <= today ? n + t.amount : n), 0);
    if (net * share > 0 && saved > 0) recent.push(`${sofar}, and it went up this month.`);
    else if (saved > 0) rest.push(`${sofar}, with nothing new in 30 days.`);
  }

  // Smaller plans that serve it. One of them being behind doesn't make this one behind.
  seen.add(plan.id);
  for (const c of livePlans(data.life)) {
    if (c.parentId !== plan.id || seen.has(c.id) || c.status === 'dropped') continue;
    if (c.status === 'done') { known++; if (did(finishedAt(c))) recent.push(`"${c.title}" is done.`); continue; }
    open++;
    const s = standing(c, data, today, seen);
    if (s.key !== 'unknown') known++;
    if (s.key === 'moving') recent.push(`"${c.title}" serves it and is moving.`);
    else if (s.key === 'behind') rest.push(`"${c.title}" serves it and is behind.`);
  }

  const all = known > 0 && !open;
  const none = seen.size > 1 && !tasks.length ? "The plans that serve it can't tell yet." : 'Nothing linked.';
  if (plan.period !== LATER && periodEnded(plan, today)) {
    const over = `Its ${plan.horizon === '1m' ? 'month' : 'year'} is over`;
    return all ? say('unknown', `${over}, and everything linked is done. Is it?`) : say('behind', `${over} and it's still open.`);
  }
  if (late.length) return say('behind', late[0]);
  if (recent.length) return say('moving', recent[0]);
  if (all) return say('unknown', 'Everything linked is done. Is it?');
  if (rest.length) return say('unknown', rest[0]);
  if (doneAt) return say('unknown', `Nothing linked has moved since ${fmtShortDate(dayOf(doneAt))}.`);
  if (!known) return say('unknown', none);
  return say('notStarted', 'Nothing linked is done yet.');
}

/* ---------- The stops, in time order ---------- */

// When a finished plan was finished: the time given for it, or else the day it was marked.
export const finishedOn = (p, today) => {
  if (closedOnOf(p)) return closedOnOf(p);
  if (p.closedAt) return dayOf(p.closedAt);
  const y = yearOf(p.period);
  return y && y <= yearOf(today) ? String(y) : today.slice(0, 4);
};
// The same as a moment: the latest it can have been.
const finishedAt = (p) => {
  if (!closedOnOf(p)) return p.closedAt;
  const [y, m = 12, d] = closedOnOf(p).split('-').map(Number);
  return Math.min(p.closedAt || Infinity, new Date(y, d ? m - 1 : m, d || 0).getTime());
};

// One stop per time that has something in it, left to right:
//   past ten-year spans, past years, this year so far, Now, later months, the rest of this year,
//   later years, Someday.
// Each is { key, type, label, sub, from, to, plans, past, gap }. plans are the open ones; past is
// [{ type: 'change' | 'mark' | 'done' | 'dropped', rec, on }], in order. gap, before a stop, is the
// years with nothing: { years, words }. Now is always there.
export function treeStops(records, today) {
  const year = yearOf(today);
  const month = today.slice(0, 7);
  const stops = new Map();
  const stop = (key, make) => {
    if (!stops.has(key)) stops.set(key, { key, plans: [], past: [], gap: null, sub: '', ...make() });
    return stops.get(key);
  };
  stop('now', () => ({ type: 'now', label: 'Now', sub: monthName(month), from: year, to: year, at: `${month}-0` }));

  // Behind you. A date that can't be read, or is somehow ahead, stays in this year where it can be fixed.
  const past = [
    ...liveChanges(records).map((rec) => ({ type: 'change', rec, on: rec.on })),
    ...liveMarks(records).map((rec) => ({ type: 'mark', rec, on: rec.on })),
    ...livePlans(records).filter((p) => p.status === 'done' || p.status === 'dropped').map((rec) => ({ type: rec.status, rec, on: finishedOn(rec, today) })),
  ];
  for (const item of past) {
    const y = yearOf(item.on);
    if (!(y >= 1000 && y < year)) stop('sofar', () => ({ type: 'sofar', label: `${year} so far`, from: year, to: year, at: `${year}-00` })).past.push(item);
    else if (y >= year - SHOW.years) stop(`y${y}`, () => ({ type: 'year', label: String(y), from: y, to: y, at: `${y}-13` })).past.push(item);
    else {
      const from = Math.floor(y / 10) * 10;
      const to = Math.min(from + 9, year - SHOW.years - 1);
      stop(`d${from}`, () => ({ type: 'decade', label: to === from + 9 ? `${from}s` : to === from ? String(from) : `${from} to ${to}`, from, to, at: `${to}-13` })).past.push(item);
    }
  }

  // Now and ahead.
  for (const p of activePlans(records)) {
    const k = timeKey(p);
    const y = yearOf(k);
    if (k === '9999-99') stop('someday', () => ({ type: 'someday', label: 'Someday', sub: 'No year yet', from: null, to: null, at: k })).plans.push(p);
    else if (k <= month || y < year) stops.get('now').plans.push(p);
    else if (!k.endsWith('-13')) stop(`m${k}`, () => ({ type: 'month', label: monthName(k), from: y, to: y, at: k })).plans.push(p);
    else if (y === year) stop('rest', () => ({ type: 'rest', label: `Rest of ${y}`, from: y, to: y, at: k })).plans.push(p);
    else stop(`a${y}`, () => ({ type: 'ahead', label: String(y), from: y, to: y, at: k })).plans.push(p);
  }

  const list = [...stops.values()].sort((a, b) => a.at.localeCompare(b.at));
  const over = (p) => (periodEnded(p, today) ? 0 : 1);
  for (const s of list) {
    // On the same day, what changed comes before the plans it ended.
    s.past.sort((a, b) => String(a.on || '').localeCompare(String(b.on || '')) || (b.type === 'change') - (a.type === 'change') || (a.rec.createdAt || 0) - (b.rec.createdAt || 0));
    s.plans.sort((a, b) => over(a) - over(b) || bySpan[a.horizon] - bySpan[b.horizon] || timeKey(a).localeCompare(timeKey(b)) || (a.createdAt || 0) - (b.createdAt || 0));
  }

  // Something that went on for a while says more about a year than "nothing".
  const spans = [...liveMarks(records), ...liveChanges(records)].filter((m) => m.going || m.end)
    .map((m) => ({ title: m.title, from: yearOf(m.on), to: m.going ? year : yearOf(m.end) }));
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1].to;
    const b = list[i].from;
    if (a == null || b == null || b - a < 2) continue;
    const years = b - a - 1;
    const behind = b <= year;
    // They all began by the stop before, so the one that lasted longest covers the most.
    const span = behind && spans.filter((m) => m.from <= a && m.to > a).reduce((x, m) => (x && Math.min(x.to, b - 1) >= Math.min(m.to, b - 1) ? x : m), null);
    const covered = span ? Math.min(span.to, b - 1) - a : 0;
    list[i].gap = { years, behind, words: `${plural(years, 'year')}, ${span ? `${covered < years ? `${covered} of them ` : ''}during "${span.title}"` : behind ? 'nothing added' : 'nothing planned'}` };
  }
  return list;
}

// What a past stop shows: up to SHOW.stop things by name, changes before marks when there isn't
// room for both, and the rest counted in words. A plan or two is named; more are counted.
export function pastShown(stop, max = SHOW.stop) {
  const closed = stop.past.filter((x) => x.type === 'done' || x.type === 'dropped');
  const nameClosed = closed.length <= 2;
  const nameable = stop.past.filter((x) => nameClosed || !closed.includes(x));
  const rank = { change: 0, mark: 1, done: 2, dropped: 2 };
  // "1 more" takes as much room as the one it hides.
  const room = nameable.length === max + 1 ? max + 1 : max;
  const picked = new Set([...nameable].sort((a, b) => rank[a.type] - rank[b.type]).slice(0, room));
  const left = nameable.length - picked.size;
  const done = closed.filter((x) => x.type === 'done').length;
  const dropped = closed.length - done;
  const counts = [];
  if (left) counts.push(`${left} more`);
  if (!nameClosed) counts.push([done && plural(done, 'plan') + ' done', dropped && (done ? `${dropped} dropped` : `${plural(dropped, 'plan')} dropped`)].filter(Boolean).join(', '));
  return { named: stop.past.filter((x) => picked.has(x)), counts };
}

// The stop a plan, mark or change is in.
export const stopOf = (stops, id) => stops.find((s) => s.plans.some((p) => p.id === id) || s.past.some((x) => x.rec.id === id)) || null;

/* ---------- Finding, and reading as text ---------- */

export const PAST_WORDS = { change: 'Something changed', mark: 'From your past', done: 'Done', dropped: 'Dropped' };
export const pastWord = (x) => (x.type === 'dropped' && endedByOf(x.rec) ? 'Ended by a change' : PAST_WORDS[x.type]);

// The bigger plan it serves, by name, saying so when that one isn't in play any more.
export function servesWords(plan, records) {
  const up = plan.parentId && livePlans(records).find((p) => p.id === plan.parentId);
  if (!up) return '';
  return `${up.title}${up.status === 'done' ? ' (done)' : up.status === 'dropped' ? (endedByOf(up) ? ' (ended)' : ' (dropped)') : ''}`;
}

// Everything whose words match all of what was typed, soonest stop first: [{ id, title, when, stop }].
export function findInTree(stops, text) {
  const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  const add = (stop, rec, when) => {
    const hay = `${rec.title} ${rec.done || ''} ${rec.note || ''} ${when}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) out.push({ id: rec.id, title: rec.title, when, stop: stop.key });
  };
  for (const s of stops) {
    for (const x of s.past) add(s, x.rec, x.type === 'mark' ? markWhen(x.rec) : x.type === 'change' ? `Something changed, ${markWhen(x.rec)}` : `${pastWord(x)}, ${whenWords(x.on)}`);
    for (const p of s.plans) add(s, p, periodLabel(p));
  }
  return out;
}

const dot = (s) => (/[.?!]$/.test(s) ? s : `${s}.`);
// The whole tree in sentences: [{ heading, lines, gap }], gap being the words before that stop.
export function treeText(stops, data, today) {
  return stops.map((s) => ({
    heading: s.sub && s.type === 'now' ? `Now, ${s.sub}` : s.label,
    gap: s.gap?.words || '',
    lines: [
      ...s.past.map((x) => (x.type === 'mark' || x.type === 'change'
        ? [`${x.type === 'change' ? 'Something changed: ' : ''}${dot(x.rec.title)}`, dot(markWhen(x.rec)), x.rec.note ? dot(x.rec.note.replace(/\s+/g, ' ')) : '', x.type === 'change' ? hitWords(x.rec) : '']
        : [dot(x.rec.title), `${pastWord(x)}, ${whenWords(x.on)}.`]).filter(Boolean).join(' ')),
      ...s.plans.map((p) => {
        const st = standing(p, data, today);
        const up = servesWords(p, data.life);
        return [dot(p.title), dot(periodLabel(p)), `${st.word}. ${st.why}`,
          p.done ? `Done looks like: ${dot(p.done.replace(/\s+/g, ' '))}` : '', up ? `Serves ${dot(up)}` : '', moveWords(p)].filter(Boolean).join(' ');
      }),
    ],
  }));
}
