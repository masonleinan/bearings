// Magnetism over time: the weekly question and drift. No screen here (views/life.js and
// views/today.js draw it). Kept in the life store beside the pieces:
//   reflection  { week, pieceId, note, skipped }  week is the Monday it's for; a note on that
//               week's open question, or skipped: true for "not this week"
// Pieces link to what drift is read from: repeating tasks carry pieceIds (copied forward as
// they repeat, like planIds), and a piece's strainCats lists money categories that pull
// against it. Plans already rest on pieces through frameworkIds.

import { livePieces, statusOf, activePlans, LIMITS, cleanText } from './life.js';
import { ruleOf, occursOn, anchorOf } from './repeat.js';
import { addDays, startOfWeek, toKey, fromKey, diffDays } from './dates.js';

export const ROUTINE_DAYS = 28; // how far back routines are judged
export const STALL_DAYS = 30; // a plan with nothing moving this long has stalled
export const SPEND_DAYS = 30; // recent spending, against the 90 days before it
export const SPEND_RISE = 1.25; // up by a quarter...
export const SPEND_MIN = 2500; // ...and by at least $25

/* ---------- The weekly question ---------- */

export const liveReflections = (records) => records.filter((r) => !r.deleted && r.kind === 'reflection');

// This week's question: the one already noted or skipped this week, or else the open question
// least recently reflected on (never first, then oldest). null when there are no open questions.
// { week, piece, done } where done is this week's reflection, if any.
export function weeklyQuestion(records, today) {
  const week = startOfWeek(today);
  const pieces = new Map(livePieces(records).map((r) => [r.id, r]));
  const refl = liveReflections(records);
  const now = refl.filter((r) => r.week === week && pieces.has(r.pieceId)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (now) return { week, piece: pieces.get(now.pieceId), done: now };
  const open = [...pieces.values()].filter((r) => statusOf(r) === 'open');
  if (!open.length) return null;
  const last = new Map();
  for (const r of refl) if (!r.skipped && (last.get(r.pieceId) || '') < r.week) last.set(r.pieceId, r.week);
  open.sort((a, b) => (last.get(a.id) || '').localeCompare(last.get(b.id) || '') || (a.createdAt || 0) - (b.createdAt || 0));
  return { week, piece: open[0], done: null };
}

// A piece's reflection notes, newest week first.
export const notesFor = (records, id) => liveReflections(records)
  .filter((r) => r.pieceId === id && !r.skipped && r.note)
  .sort((a, b) => b.week.localeCompare(a.week));

export const cleanNote = (s) => cleanText(s, LIMITS.reflection);

/* ---------- Drift ---------- */

const dayOf = (ms) => toKey(new Date(ms));

// Routines linked to a piece and how they've gone. A series is the open copy of a repeating
// task linked through pieceIds, with every copy of the same title. "On its schedule" series
// count the days they came up in the last 4 weeks against check-offs; "after it's done" series
// have no fixed days, so one still open a week past its day counts as slipping.
export function routinesFor(tasks, pieceId, today, days = ROUTINE_DAYS) {
  const live = tasks.filter((t) => !t.deleted && ruleOf(t));
  const heads = live.filter((t) => !t.doneAt && (t.pieceIds || []).includes(pieceId));
  const seen = new Set();
  const out = [];
  for (const head of heads) {
    if (seen.has(head.title)) continue;
    seen.add(head.title);
    const copies = live.filter((t) => t.title === head.title);
    const rule = ruleOf(head);
    const first = copies.reduce((m, t) => (t.createdAt && dayOf(t.createdAt) < m ? dayOf(t.createdAt) : m), today);
    const from = [addDays(today, -days), first].sort().pop();
    const done = copies.filter((t) => t.doneAt && dayOf(t.doneAt) >= from && dayOf(t.doneAt) <= today).length;
    if (rule.after === 'done') {
      const late = head.on && head.on < today ? diffDays(head.on, today) : 0;
      out.push({ title: head.title, done, expected: null, skipped: late >= 7 ? 1 : 0, lateDays: late, slipping: late >= 7 });
      continue;
    }
    const anchor = anchorOf(head);
    let expected = 0;
    for (let d = from; d < today; d = addDays(d, 1)) if (occursOn(rule, anchor, d)) expected++;
    const skipped = Math.max(0, expected - done);
    out.push({ title: head.title, done, expected, skipped, lateDays: 0, slipping: skipped >= 2 && skipped >= done });
  }
  return out;
}

// Plans resting on a piece that haven't moved: older than STALL_DAYS, with no linked task
// checked off and no linked money goal or planned expense changed since then.
export function stalledPlans(records, tasks, moneyPlans, pieceId, today, days = STALL_DAYS) {
  const cutoff = fromKey(addDays(today, -days)).getTime();
  const linked = (x, id) => !x.deleted && (x.planIds || []).includes(id);
  return activePlans(records).filter((p) => (p.frameworkIds || []).includes(pieceId)
    && (p.createdAt || 0) < cutoff
    && !tasks.some((t) => linked(t, p.id) && (t.doneAt || 0) >= cutoff)
    && !moneyPlans.some((m) => linked(m, p.id) && (m.updatedAt || 0) >= cutoff));
}

// Spending in the categories marked as straining a piece: the last 30 days against the
// monthly average of the 90 days before. Only judged once there's money history from back
// then, so a fresh import doesn't look like a jump. Refunds take away from spending.
export function spendingFor(txns, cats, catIds, today) {
  const ids = new Set(catIds || []);
  const spend = new Set(cats.filter((c) => c.kind === 'spend' && ids.has(c.id)).map((c) => c.id));
  if (!spend.size) return null;
  const recentFrom = addDays(today, -(SPEND_DAYS - 1));
  const priorFrom = addDays(recentFrom, -SPEND_DAYS * 3);
  let recent = 0;
  let prior = 0;
  let history = false;
  for (const t of txns) {
    if (t.deleted || !t.date || t.date > today || t.date < priorFrom) continue;
    if (t.date < recentFrom) history = true;
    if (!spend.has(t.categoryId)) continue;
    if (t.date >= recentFrom) recent -= t.amount;
    else prior -= t.amount;
  }
  if (!history) return null;
  const usual = Math.round(prior / 3);
  return { recent, usual, rising: recent > usual * SPEND_RISE && recent - usual >= SPEND_MIN };
}

// Everything drifting, piece by piece, for pieces you hold (adopted or trying out):
// [{ piece, routines, plans, spending }] with only what's drifting in each.
export function drift({ life, tasks, moneyPlans, transactions }, cats, today) {
  const out = [];
  for (const piece of livePieces(life)) {
    if (!['adopted', 'trying'].includes(statusOf(piece))) continue;
    const routines = routinesFor(tasks, piece.id, today).filter((r) => r.slipping);
    const plans = stalledPlans(life, tasks, moneyPlans, piece.id, today);
    const s = spendingFor(transactions, cats, piece.strainCats, today);
    const spending = s && s.rising ? s : null;
    if (routines.length || plans.length || spending) out.push({ piece, routines, plans, spending });
  }
  return out;
}
