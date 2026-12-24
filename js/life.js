// Who you are now and what you stand for, which your life plans come from. No screen here
// (views/life.js and views/tree.js draw it). Kept in one store, life, told apart by kind:
//   about      { section, text }               one per section in ABOUT, written in your words
//   framework  a Magnetism piece: { layer, status, name, meaning, why, inLife, restsOn,
//              conflictsWith, sourceIds, strainCats, retiredReason, retiredAt, retiredFrom,
//              changedAt }. Drift and the weekly question are in magnetism.js.
//              Older records have a type (belief, moral, ism, perspective) and no layer;
//              layerOf maps them, so their ids and the plans built on them stay as they are.
//   plan       { horizon, title, done, period, parentId, frameworkIds, status, closedAt }
//              horizon '5y' | '1y' | '1m'; period is the year it's reached by (5y), the year
//              (1y) or the month (1m), or 'later' for someday; status 'active' | 'done' | 'dropped'.
//              Since Dec 2026 also:
//              firstTime  { horizon, period } it was first made for. Older plans don't have it.
//              moves      [{ from, to, at, why, by }], each later change of time: from and to like
//                         firstTime, why 'late' (running late), 'choice' (on purpose) or 'change'
//                         (something happened; by is that record's id)
//              endedBy    { id, at } the change that ended it, if one did
//              closedOn   { on, at } when it was really finished, as much as is known ('2026',
//                         '2026-12' or a day), when that isn't the day it was marked (closedAt)
//                         In both, at is the closedAt they go with; see closedOnOf in tree.js
//              Kept free for later: hours (a week) and cost (cents), both optional.
//   mark, change  the past, and things that happened; see tree.js, which draws the plans too
//   test       { situation, decision, marks: { pieceId: 'fits' | 'strains' } }  a situation or
//              choice weighed against Magnetism pieces, kept as a test case on each one marked
//   record     personal records for forms; see records.js
// Tasks and money goals or planned expenses link to plans with planIds on their own records,
// so a repeating task's next copies stay linked.

// What you write about where you are now, each with a prompt.
export const ABOUT = [
  { key: 'now', title: 'Where I am now', prompt: 'Your situation today: work, school, home, money, people, health.' },
  { key: 'strengths', title: 'My strengths', prompt: 'What you are good at, and what has gotten you through before.' },
  { key: 'struggles', title: 'My struggles', prompt: 'What gets in your way, and where you tend to get lost.' },
  { key: 'matters', title: 'What matters most right now', prompt: 'The few things this season is really about.' },
];
export const aboutSection = (key) => ABOUT.find((a) => a.key === key) || null;

// Magnetism's layers, each resting on the one above, then the sources (isms and
// perspectives) that pieces come from.
export const LAYERS = [
  { key: 'root', title: 'Root', one: 'Root', hint: 'How you know what is true: what counts as evidence and reason.' },
  { key: 'theology', title: 'Theology', one: 'Theology', hint: 'What you believe about God, meaning and what is ultimately real.' },
  { key: 'center', title: 'Center', one: 'Center', hint: 'What you are growing toward: what you value most.' },
  { key: 'principles', title: 'Principles', one: 'Principle', hint: 'Rules you live by: ethics, justice, kindness, honesty.' },
  { key: 'practices', title: 'Practices', one: 'Practice', hint: 'What you do day to day to live it out.' },
  { key: 'ism', title: 'Isms', one: 'Ism', source: true, hint: 'A school of thought you align with, and your variation on it.' },
  { key: 'perspective', title: 'Perspectives', one: 'Perspective', source: true, hint: 'A thinker, tradition or person whose way of seeing things matches yours.' },
];
const FROM_TYPE = { belief: 'theology', moral: 'principles', ism: 'ism', perspective: 'perspective' };
export const layerByKey = (key) => LAYERS.find((l) => l.key === key) || null;
export const layerOf = (r) => layerByKey(r?.layer) || layerByKey(FROM_TYPE[r?.type]) || layerByKey('perspective');

export const STATUSES = [
  { key: 'adopted', title: 'Adopted', hint: 'You hold it and live by it.' },
  { key: 'trying', title: 'Trying out', hint: 'Suggested or new: not yours until it holds up.' },
  { key: 'open', title: 'Open question', hint: 'Still being worked out.' },
];
export const statusOf = (r) => (r?.status === 'retired' || STATUSES.some((s) => s.key === r?.status) ? r.status : 'adopted');
export const RETIRE_REASONS = [
  { key: 'conflict', title: 'It conflicts with another piece' },
  { key: 'reason', title: 'Not enough reason behind it' },
  { key: 'other', title: 'Something else' },
];

export const LIMITS = { about: 4000, name: 120, meaning: 1500, why: 1500, inLife: 1500, reason: 500, situation: 1500, decision: 1500, reflection: 2000 };

// Text as typed, with line breaks kept, extra blank lines and trailing spaces taken out.
export function cleanText(s, max) {
  const t = String(s ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.slice(0, max);
}
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);

// The newest About record for each section (two devices could each start one), by section key.
export function aboutBySection(records) {
  const out = new Map();
  for (const r of records) {
    if (r.deleted || r.kind !== 'about' || !aboutSection(r.section)) continue;
    const had = out.get(r.section);
    if (!had || (r.updatedAt || 0) > (had.updatedAt || 0)) out.set(r.section, r);
  }
  return out;
}

const oldestFirst = (a, b) => (a.createdAt || 0) - (b.createdAt || 0);
export const livePieces = (records) => records.filter((r) => !r.deleted && r.kind === 'framework');
// Pieces still in play: everything but the ones taken out.
export const activePieces = (records) => livePieces(records).filter((r) => statusOf(r) !== 'retired');

// Magnetism laid out: each layer's held pieces (adopted or trying out), oldest first, empty
// layers left out; open questions together; pieces taken out, newest first.
export function magnetism(records) {
  const live = livePieces(records);
  const held = live.filter((r) => ['adopted', 'trying'].includes(statusOf(r)));
  return {
    layers: LAYERS.map((layer) => ({ layer, items: held.filter((r) => layerOf(r).key === layer.key).sort(oldestFirst) })).filter((g) => g.items.length),
    open: live.filter((r) => statusOf(r) === 'open').sort(oldestFirst),
    retired: live.filter((r) => statusOf(r) === 'retired').sort((a, b) => (b.retiredAt || 0) - (a.retiredAt || 0)),
  };
}

// A piece's links both ways: what it rests on and what rests on it (supports), what it
// conflicts with (marked on either side), the sources it comes from and, for a source, the
// pieces that come from it. Deleted pieces drop out.
export function linksOf(records, id) {
  const live = livePieces(records);
  const byId = new Map(live.map((r) => [r.id, r]));
  const me = byId.get(id);
  const pick = (ids) => [...new Set(ids || [])].filter((x) => x !== id && byId.has(x)).map((x) => byId.get(x));
  return {
    restsOn: pick(me?.restsOn),
    supports: live.filter((r) => r.id !== id && (r.restsOn || []).includes(id)),
    // Taking a piece out settles its conflicts, so they show only on a piece that's out itself.
    conflicts: pick([...(me?.conflictsWith || []), ...live.filter((r) => (r.conflictsWith || []).includes(id)).map((r) => r.id)])
      .filter((r) => statusOf(r) !== 'retired' || statusOf(me) === 'retired'),
    sources: pick(me?.sourceIds),
    feeds: live.filter((r) => r.id !== id && (r.sourceIds || []).includes(id)),
  };
}

// Links kept clean before saving: only live pieces, never itself, sources only from isms and
// perspectives (and only on pieces that aren't sources themselves).
export function cleanLinks(records, id, draft) {
  const live = new Map(livePieces(records).map((r) => [r.id, r]));
  const ok = (x) => x !== id && live.has(x);
  const isSource = (x) => layerOf(live.get(x)).source;
  const selfSource = layerByKey(draft.layer)?.source;
  return {
    restsOn: [...new Set(draft.restsOn || [])].filter(ok),
    conflictsWith: [...new Set(draft.conflictsWith || [])].filter(ok),
    sourceIds: selfSource ? [] : [...new Set(draft.sourceIds || [])].filter((x) => ok(x) && isSource(x)),
  };
}

// Links to pieces an editor didn't offer (taken out ones) are kept when it's saved, so bringing a
// piece back brings its links back. offered: the ids the editor showed.
export const withHidden = (picked, had, offered) => [...new Set([...picked, ...(had || []).filter((x) => !offered.has(x))])];

/* ---------- Where things come from ---------- */

// Practices are listed with your plans, on Tasks & Planning; beliefs are on Magnetism, and so is every
// open question, whatever its layer.
export const isPractice = (r) => layerOf(r).key === 'practices';
export const pieceHome = (r) => (isPractice(r) && statusOf(r) !== 'open' ? 'plans' : 'magnetism');

// What something comes from, through the links it already has: the plans it serves, the practices it lives
// out, and the beliefs behind it. A practice brings the beliefs it rests on, and a task those of its plans.
export function originsOf(records, { pieceIds, planIds }) {
  const pieces = new Map(livePieces(records).map((r) => [r.id, r]));
  const wanted = new Set(planIds || []);
  const plans = livePlans(records).filter((p) => wanted.has(p.id));
  const practices = [];
  const beliefs = [];
  const seen = new Set();
  const add = (id) => {
    const r = pieces.get(id);
    if (!r || seen.has(id)) return;
    seen.add(id);
    (isPractice(r) ? practices : beliefs).push(r);
    if (isPractice(r)) [...(r.restsOn || []), ...(r.sourceIds || [])].forEach(add);
  };
  [...(pieceIds || []), ...plans.flatMap((p) => p.frameworkIds || [])].forEach(add);
  return { plans, practices, beliefs };
}

// Pieces in play that pull against each other, marked on either one: [a, b], each pair once.
export function conflictPairs(records) {
  const list = activePieces(records).sort(oldestFirst);
  const against = (a, b) => (a.conflictsWith || []).includes(b.id);
  return list.flatMap((a, i) => list.slice(i + 1).filter((b) => against(a, b) || against(b, a)).map((b) => [a, b]));
}

/* ---------- Test cases and "Does this fit?" ---------- */

export const VERDICTS = [
  { key: 'fits', title: 'Fits', held: 'Held up' },
  { key: 'strains', title: 'Strains', held: 'Strained' },
];
export const liveTests = (records) => records.filter((r) => !r.deleted && r.kind === 'test');

// Marks kept clean: only live pieces, only known verdicts.
export function cleanMarks(records, marks) {
  const live = new Set(livePieces(records).map((r) => r.id));
  const out = {};
  for (const [id, v] of Object.entries(marks || {})) if (live.has(id) && VERDICTS.some((x) => x.key === v)) out[id] = v;
  return out;
}

// A piece's test cases, newest first, each with how that piece came out.
export function testsFor(records, id) {
  return liveTests(records).filter((t) => (t.marks || {})[id])
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((t) => ({ test: t, verdict: t.marks[id] }));
}

// How a choice comes out against the pieces marked: which it fits and which it strains, in
// layer order, and any two conflicting pieces it fits one of and strains the other (a hint
// the choice is a real trade-off between them, not a mistake).
export function fitSummary(records, marks) {
  const clean = cleanMarks(records, marks);
  const order = (r) => LAYERS.findIndex((l) => l.key === layerOf(r).key);
  const marked = livePieces(records).filter((r) => clean[r.id]).sort((a, b) => order(a) - order(b) || oldestFirst(a, b));
  const ids = new Set(marked.map((r) => r.id));
  const pairs = [];
  for (const r of marked) for (const x of linksOf(records, r.id).conflicts) if (ids.has(x.id) && r.id < x.id && clean[r.id] !== clean[x.id]) pairs.push([r, x]);
  return {
    fits: marked.filter((r) => clean[r.id] === 'fits'),
    strains: marked.filter((r) => clean[r.id] === 'strains'),
    conflicts: pairs,
  };
}

export function testError(t) {
  if (!cleanText(t.situation, LIMITS.situation)) return 'Describe the situation or choice.';
  if (!Object.keys(t.marks || {}).length) return 'Mark at least one piece it fits or strains.';
  return '';
}

// The checks a piece must pass before it's saved: '' when fine. An open question needs only
// the question itself.
export function frameworkError(f) {
  if (!cleanName(f.name)) return 'Give it a name, like "Stoicism" or "Keep my word".';
  if (f.status !== 'open' && !cleanText(f.meaning, LIMITS.meaning)) return 'Say what it says, even in a line.';
  return '';
}

// "Updated Dec 10" style, from a record's updatedAt and today's key.
export function updatedWord(at, today) {
  if (!at) return '';
  const d = new Date(at);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (key === today) return 'Updated today';
  const opts = { month: 'short', day: 'numeric', ...(key.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) };
  return `Updated ${d.toLocaleDateString('en-US', opts)}`;
}

/* ---------- Plans ---------- */

// A long-term plan can be for any year, or for no year yet.
export const LATER = 'later';

export const HORIZONS = [
  { key: '5y', title: 'Long term', one: 'Long-term plan', hint: 'Where you want your life to be in about five years, or any year further out.' },
  { key: '1y', title: '1 year', one: '1-year plan', hint: 'What this year has to get done to head that way.' },
  { key: '1m', title: '1 month', one: 'Monthly plan', hint: 'What this month has to get done for the year.' },
];
export const horizonOf = (key) => HORIZONS.find((h) => h.key === key) || HORIZONS[2];
export const above = (key) => ({ '1y': '5y', '1m': '1y' })[key] || null;
export const LIMITS_PLAN = { title: 100, done: 1500 };

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthIndex = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthFrom = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
export const monthName = (m) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

// How a plan's time is said: "By 2031", "2027", "January 2027".
export function periodLabel(plan) {
  if (plan.period === LATER) return 'Someday';
  if (plan.horizon === '5y') return `By ${plan.period}`;
  if (plan.horizon === '1y') return String(plan.period);
  return monthName(plan.period);
}

// The times a new plan can be for, and the one picked to start with. In December the year
// and the month ahead come first, since that's what's being planned.
export function periodChoices(horizon, today) {
  const year = Number(today.slice(0, 4));
  const month = today.slice(0, 7);
  const late = today.slice(5, 7) === '12';
  if (horizon === '5y') {
    const list = Array.from({ length: 50 }, (_, i) => String(year + i + 1));
    return { list: [...list.map((v) => ({ value: v, label: `By ${v}` })), { value: LATER, label: 'Someday' }], pick: String(year + 5) };
  }
  if (horizon === '1y') {
    const list = [String(year), String(year + 1)];
    return { list: list.map((v) => ({ value: v, label: v })), pick: late ? String(year + 1) : String(year) };
  }
  const list = [0, 1, 2, 3].map((n) => monthFrom(monthIndex(month) + n));
  return { list: list.map((v) => ({ value: v, label: monthName(v) })), pick: month };
}

// Whether a plan's time is over: its month or year has passed (a 5-year plan's end year too).
export function periodEnded(plan, today) {
  if (plan.horizon === '1m') return plan.period < today.slice(0, 7);
  return Number(plan.period) < Number(today.slice(0, 4));
}

// The same plan carried on: next month or year after its own, but never before now.
export function carriedPeriod(plan, today) {
  if (plan.period === LATER) return LATER;
  if (plan.horizon === '1m') {
    const next = monthFrom(monthIndex(plan.period) + 1);
    return next < today.slice(0, 7) ? today.slice(0, 7) : next;
  }
  return String(Math.max(Number(plan.period) + 1, Number(today.slice(0, 4))));
}

/* ---------- A plan's time, and how it moved ---------- */

export const planTime = (p) => ({ horizon: p.horizon, period: p.period });
export const sameTime = (a, b) => a.horizon === b.horizon && a.period === b.period;

// Sorts times in order: a month, then the rest of its year, then later years, then someday.
export function timeKey(t) {
  const period = String(t.period || '');
  if (t.horizon === '1m' && /^\d{4}-\d{2}$/.test(period)) return period;
  return /^\d{4}$/.test(period) ? `${period}-13` : '9999-99';
}

// The plan at a new time, with the move kept. why: 'late', 'choice' or 'change'; by: the change's id.
export function withMove(plan, to, why, { now = Date.now(), by } = {}) {
  const from = planTime(plan);
  if (sameTime(from, to)) return plan;
  if (timeKey(from) === timeKey(to)) return { ...plan, ...to }; // only its span changed, like 2027 to by 2027
  return { ...plan, ...to, moves: [...(plan.moves || []), { from, to, at: now, why, ...(by ? { by } : {}) }] };
}

// "First planned for 2029. Moved twice: once running late and once on purpose." Empty when nothing is known.
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
export function moveWords(plan) {
  const moves = plan.moves || [];
  if (!moves.length) return '';
  const whys = [['late', 'running late'], ['choice', 'on purpose'], ['change', 'because something changed']]
    .map(([k, words]) => ({ k, words, n: moves.filter((m) => m.why === k).length })).filter((w) => w.n);
  let how = '';
  if (whys[0]?.n === moves.length) how = `${whys[0].k === 'change' ? '' : ','} ${whys[0].words}${whys[0].k === 'late' && moves.length > 1 ? ' each time' : ''}`;
  else if (whys.length) how = `: ${whys.map((w) => `${times(w.n)} ${w.words}`).join(', ').replace(/, ([^,]*)$/, ' and $1')}`;
  return `${plan.firstTime ? `First planned for ${lowerSomeday(periodLabel(plan.firstTime))}. ` : ''}Moved ${times(moves.length)}${how}.`;
}
const lowerSomeday = (label) => label.replace(/^By /, '').replace(/^Someday$/, 'someday');

export const livePlans = (records) => records.filter((r) => !r.deleted && r.kind === 'plan');
export const activePlans = (records) => livePlans(records).filter((p) => (p.status || 'active') === 'active');

export function planError(p) {
  if (!HORIZONS.some((h) => h.key === p.horizon)) return 'Pick how far ahead it is.';
  if (!cleanName(p.title)) return 'Give the plan a name.';
  if (!p.period) return 'Pick when it\'s for.';
  return '';
}

// Whether a framework's edit changed what it says (its kind, name or words), not only when it was saved.
export const frameworkChanged = (before, after) =>
  layerOf(before).key !== layerOf(after).key || statusOf(before) !== statusOf(after)
  || ['name', 'meaning', 'why', 'inLife'].some((k) => (before?.[k] || '') !== (after?.[k] || ''));

// The frameworks a plan is built on that changed since the plan was last checked against
// them: when it was made, edited, or marked as still fitting.
export function changedUnder(plan, fws) {
  const since = plan.checkedAt || plan.createdAt || 0;
  return fws.filter((f) => (plan.frameworkIds || []).includes(f.id) && (f.changedAt || 0) > since);
}

// What needs a look: plans whose time is over, plans not built on a piece still in play,
// adopted pieces (not sources) no plan uses yet, and plans built on a piece that changed
// since (recheck: [{ plan, fws }]), taking one out included.
export function planGaps(records, today) {
  const active = activePlans(records);
  const fws = livePieces(records);
  const inPlay = new Set(activePieces(records).map((f) => f.id));
  const used = new Set(active.flatMap((p) => p.frameworkIds || []));
  return {
    ended: active.filter((p) => periodEnded(p, today)),
    noFramework: active.filter((p) => !(p.frameworkIds || []).some((id) => inPlay.has(id))),
    unused: fws.filter((f) => statusOf(f) === 'adopted' && !layerOf(f).source && !used.has(f.id)),
    recheck: active.map((plan) => ({ plan, fws: changedUnder(plan, fws) })).filter((r) => r.fws.length),
  };
}

// The active plans built on a framework.
export const plansOnFramework = (records, fwId) => activePlans(records).filter((p) => (p.frameworkIds || []).includes(fwId));

// How a plan's linked tasks are going. A repeating task is one series (its copies share the
// title and repeat): how many were checked off this month, and whether one is still open.
// `tasks` are all task records; `month` is YYYY-MM.
export function taskProgress(planId, tasks, month, isRepeating) {
  const groups = new Map();
  for (const t of tasks) {
    if (t.deleted || !(t.planIds || []).includes(planId)) continue;
    const repeating = isRepeating(t);
    const key = repeating ? `r|${t.title}` : `t|${t.id}`;
    const g = groups.get(key) || { title: t.title, repeating, doneThisMonth: 0, open: false, done: false };
    if (t.doneAt) {
      const d = new Date(t.doneAt);
      const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (m === month) g.doneThisMonth++;
      g.done = true;
    } else g.open = true;
    groups.set(key, g);
  }
  // A one-time task is done once checked off; a series only counts what's done.
  return [...groups.values()].sort((a, b) => Number(b.repeating) - Number(a.repeating) || a.title.localeCompare(b.title));
}

// A task or money record with a plan added to, or taken off, its links.
export function withPlan(rec, planId, on) {
  const ids = new Set(rec.planIds || []);
  if (on) ids.add(planId);
  else ids.delete(planId);
  return { ...rec, planIds: [...ids] };
}
