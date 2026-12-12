// Plans: who you are now and what you stand for, which your life plans come from. No screen
// here (views/life.js draws it). Kept in one store, life, told apart by kind:
//   about      { section, text }               one per section in ABOUT, written in your words
//   framework  { type, name, meaning, inLife }  a belief, moral, ism or other way of seeing things
//   plan       { horizon, title, done, period, parentId, frameworkIds, status, closedAt }
//              horizon '5y' | '1y' | '1m'; period is the year it's reached by (5y), the year
//              (1y) or the month (1m); status 'active' | 'done' | 'dropped'.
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

// Kinds of frameworks, in the order they're shown.
export const TYPES = [
  { key: 'belief', one: 'Belief', many: 'Beliefs', hint: 'Something you hold to be true about life, people or the world.' },
  { key: 'moral', one: 'Moral', many: 'Morals', hint: 'A rule you live by about what is right and wrong.' },
  { key: 'ism', one: 'Ism', many: 'Isms', hint: 'A school of thought you align with, like stoicism or minimalism.' },
  { key: 'perspective', one: 'Other perspective', many: 'Other perspectives', hint: 'Any other lens you use to see things or make choices.' },
];
export const typeOf = (key) => TYPES.find((t) => t.key === key) || TYPES[TYPES.length - 1];

export const LIMITS = { about: 4000, name: 80, meaning: 1500, inLife: 1500 };

// Text as typed, with line breaks kept, extra blank lines and trailing spaces taken out.
export function cleanText(s, max) {
  const t = String(s ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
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

// Frameworks grouped by type in TYPES order, each group oldest first. Empty groups are left out.
export function frameworkGroups(records) {
  const live = records.filter((r) => !r.deleted && r.kind === 'framework');
  return TYPES.map((t) => ({
    type: t,
    items: live.filter((r) => typeOf(r.type).key === t.key).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
  })).filter((g) => g.items.length);
}

// The checks a framework must pass before it's saved: '' when fine.
export function frameworkError(f) {
  if (!cleanName(f.name)) return 'Give it a name, like "Stoicism" or "Keep my word".';
  if (!cleanText(f.meaning, LIMITS.meaning)) return 'Say what it means to you, even in a line.';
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

export const HORIZONS = [
  { key: '5y', title: '5 years', one: '5-year plan', hint: 'Where you want your life to be in about five years.' },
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
    const list = Array.from({ length: 10 }, (_, i) => String(year + i + 1));
    return { list: list.map((v) => ({ value: v, label: `By ${v}` })), pick: String(year + 5) };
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
  if (plan.horizon === '1m') {
    const next = monthFrom(monthIndex(plan.period) + 1);
    return next < today.slice(0, 7) ? today.slice(0, 7) : next;
  }
  return String(Math.max(Number(plan.period) + 1, Number(today.slice(0, 4))));
}

export const livePlans = (records) => records.filter((r) => !r.deleted && r.kind === 'plan');
export const activePlans = (records) => livePlans(records).filter((p) => (p.status || 'active') === 'active');

// Plans of one time span, soonest first, then oldest made first.
export function plansAt(records, horizon) {
  return activePlans(records).filter((p) => p.horizon === horizon)
    .sort((a, b) => String(a.period).localeCompare(String(b.period)) || (a.createdAt || 0) - (b.createdAt || 0));
}

export function planError(p) {
  if (!HORIZONS.some((h) => h.key === p.horizon)) return 'Pick how far ahead it is.';
  if (!cleanName(p.title)) return 'Give the plan a name.';
  if (!p.period) return 'Pick when it\'s for.';
  return '';
}

// Whether a framework's edit changed what it says (its kind, name or words), not only when it was saved.
export const frameworkChanged = (before, after) =>
  ['type', 'name', 'meaning', 'inLife'].some((k) => (before?.[k] || '') !== (after?.[k] || ''));

// The frameworks a plan is built on that changed since the plan was last checked against
// them: when it was made, edited, or marked as still fitting.
export function changedUnder(plan, fws) {
  const since = plan.checkedAt || plan.createdAt || 0;
  return fws.filter((f) => (plan.frameworkIds || []).includes(f.id) && (f.changedAt || 0) > since);
}

// What needs a look: plans whose time is over, plans not built from a framework, frameworks
// no plan uses yet, and plans built on a framework that changed since (recheck: [{ plan, fws }]).
export function planGaps(records, today) {
  const active = activePlans(records);
  const fws = records.filter((r) => !r.deleted && r.kind === 'framework');
  const fwIds = new Set(fws.map((f) => f.id));
  const used = new Set(active.flatMap((p) => p.frameworkIds || []));
  return {
    ended: active.filter((p) => periodEnded(p, today)),
    noFramework: active.filter((p) => !(p.frameworkIds || []).some((id) => fwIds.has(id))),
    unused: fws.filter((f) => !used.has(f.id)),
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
