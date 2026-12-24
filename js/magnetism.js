// Magnetism over time: the weekly question and drift. No screen here (views/planning.js and
// views/today.js draw it). Kept in the life store beside the pieces:
//   reflection  { week, pieceId, note, skipped }  week is the Monday it's for; a note on that
//               week's open question, or skipped: true for "not this week"
// Pieces link to what drift is read from: repeating tasks carry pieceIds (copied forward as
// they repeat, like planIds), and a piece's strainCats lists money categories that pull
// against it. Plans already rest on pieces through frameworkIds.

import { livePieces, statusOf, activePlans, timeKey, LIMITS, cleanText, cleanName, layerByKey, layerOf, frameworkChanged, liveTests, VERDICTS } from './life.js';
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
// A day you skipped on purpose (Skip this one) isn't a miss: a sick week or a rest day is
// normal. Skipping three or more in the 4 weeks, and more than you did, still gets a mention.
export const routinesFor = (tasks, pieceId, today, days = ROUTINE_DAYS) =>
  routineRuns(tasks, (t) => (t.pieceIds || []).includes(pieceId), today, days);

// The same for any set of repeating tasks. linked: which open copies to look at.
export function routineRuns(tasks, linked, today, days = ROUTINE_DAYS) {
  const live = tasks.filter((t) => !t.deleted && ruleOf(t));
  const heads = live.filter((t) => !t.doneAt && linked(t));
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
      out.push({ title: head.title, done, expected: null, skipped: late >= 7 ? 1 : 0, onPurpose: 0, lateDays: late, slipping: late >= 7 });
      continue;
    }
    const anchor = anchorOf(head);
    let expected = 0;
    for (let d = from; d < today; d = addDays(d, 1)) if (occursOn(rule, anchor, d)) expected++;
    const onPurpose = tasks.filter((t) => t.deleted && t.skippedOn && t.title === head.title && ruleOf(t)
      && t.skippedOn >= from && t.skippedOn < today).length;
    const skipped = Math.max(0, expected - done - onPurpose);
    out.push({
      title: head.title, done, expected, skipped, onPurpose, lateDays: 0,
      slipping: (skipped >= 2 && skipped >= done) || (onPurpose >= 3 && onPurpose > done),
    });
  }
  return out;
}

// Plans that haven't moved in STALL_DAYS: not made, saved or said to still fit since then, with no linked
// task checked off and no linked money goal or planned expense changed. One whose own month or year is more
// than a year away isn't expected to move yet, nor is Someday.
export function stalledPlans(records, tasks, moneyPlans, today, days = STALL_DAYS) {
  const cutoff = fromKey(addDays(today, -days)).getTime();
  const linked = (x, id) => !x.deleted && (x.planIds || []).includes(id);
  const ahead = Number(today.slice(0, 4)) + 1;
  return activePlans(records).filter((p) => Math.max(p.createdAt || 0, p.checkedAt || 0) < cutoff
    && Number(timeKey(p).slice(0, 4)) <= ahead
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
// [{ piece, routines, spending }] with only what's drifting in each.
export function drift({ life, tasks, transactions }, cats, today) {
  const out = [];
  for (const piece of livePieces(life)) {
    if (!['adopted', 'trying'].includes(statusOf(piece))) continue;
    const routines = routinesFor(tasks, piece.id, today).filter((r) => r.slipping);
    const s = spendingFor(transactions, cats, piece.strainCats, today);
    const spending = s && s.rising ? s : null;
    if (routines.length || spending) out.push({ piece, routines, spending });
  }
  return out;
}

/* ---------- Importing pieces from a file ---------- */

// A Magnetism file, as Claude writes it after working pieces out in chat:
//   { "bearings": "magnetism", "version": 1,
//     "pieces": [{ "key", "layer", "status", "name", "meaning", "why", "inLife",
//                  "restsOn": [ref], "comesFrom": [ref], "conflictsWith": [ref], "retiredReason" }],
//     "tests":  [{ "situation", "decision", "marks": { ref: "fits" | "strains" } }] }
// A ref is a key from the same file or the name of a piece already in Bearings. A piece
// whose name matches one already there (ignoring case and spacing) updates it rather than
// adding a copy, so a file can be imported again after changes. Reading it happens here on
// the device; nothing is sent anywhere.
export const IMPORT_MAX = 1_000_000;

export function readPiecesImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: "That file isn't a Magnetism file Bearings can read." };
  }
  if (!data || data.bearings !== 'magnetism' || !Array.isArray(data.pieces)) return { error: "That file isn't a Magnetism file Bearings can read." };
  if (data.version > 1) return { error: 'That file was made for a newer Bearings. Reload Bearings and try again.' };
  return { data };
}

const nameKey = (s) => cleanName(s).toLowerCase();
const STATUS_KEYS = ['adopted', 'trying', 'open', 'retired'];

// What importing would do, without doing it: { add, update, tests, problems, warnings,
// skippedTests }. add and update are life records ready to save; problems block the import
// (the file needs fixing), warnings are links or marks left out.
export function planPiecesImport(records, data, newId, now = Date.now()) {
  const problems = [];
  const warnings = [];
  const live = livePieces(records);
  const byName = new Map(live.map((r) => [nameKey(r.name), r]));
  const keyToId = new Map();
  const seenKeys = new Set();
  const seenNames = new Set();
  const drafts = [];
  data.pieces.forEach((p, i) => {
    const where = `Piece ${i + 1}${p?.name ? ` (${cleanName(p.name)})` : ''}`;
    const name = cleanName(p?.name);
    const layer = layerByKey(p?.layer);
    const existing = name ? byName.get(nameKey(name)) || null : null;
    // A piece already there keeps its status when the file doesn't give one.
    const status = STATUS_KEYS.includes(p?.status) ? p.status : existing ? statusOf(existing) : 'trying';
    const meaning = cleanText(p?.meaning, LIMITS.meaning);
    if (!name) return problems.push(`${where} has no name.`);
    if (!layer) return problems.push(`${where} has a layer Bearings doesn't know: ${p?.layer}.`);
    if (status !== 'open' && !meaning) return problems.push(`${where} doesn't say what it says.`);
    if (seenNames.has(nameKey(name))) return problems.push(`${where} is in the file twice.`);
    seenNames.add(nameKey(name));
    const key = String(p.key || name);
    if (seenKeys.has(key)) return problems.push(`${where} uses the key "${key}" twice.`);
    seenKeys.add(key);
    const id = existing ? existing.id : newId();
    keyToId.set(key, id);
    drafts.push({ p, existing, id, name, layer, status, meaning });
  });
  if (problems.length) return { add: [], update: [], tests: [], problems, warnings, skippedTests: 0 };

  const layerOfId = new Map([...live.map((r) => [r.id, layerOf(r)]), ...drafts.map((d) => [d.id, d.layer])]);
  // A ref is a key in the file, a name in the file, or the name of a piece already there.
  const fileNames = new Map(drafts.map((d) => [nameKey(d.name), d.id]));
  const resolve = (ref) => keyToId.get(String(ref)) || fileNames.get(nameKey(ref)) || byName.get(nameKey(ref))?.id || null;
  const refs = (d, field, label, sourcesOnly = false) => {
    const out = [];
    for (const ref of Array.isArray(d.p[field]) ? d.p[field] : []) {
      const id = resolve(ref);
      if (!id) warnings.push(`${d.name}: "${ref}" (${label}) isn't in the file or in Magnetism, so it was left out.`);
      else if (id === d.id) continue;
      else if (sourcesOnly && !layerOfId.get(id)?.source) warnings.push(`${d.name}: "${ref}" isn't an ism or perspective, so it can't be what it comes from.`);
      else if (!out.includes(id)) out.push(id);
    }
    return out;
  };

  const add = [];
  const update = [];
  for (const d of drafts) {
    const has = (f) => Object.prototype.hasOwnProperty.call(d.p, f);
    const fields = {
      kind: 'framework',
      layer: d.layer.key,
      status: d.status,
      name: d.name,
      meaning: d.meaning,
      ...(has('why') || !d.existing ? { why: cleanText(d.p.why, LIMITS.why) } : {}),
      ...(has('inLife') || !d.existing ? { inLife: cleanText(d.p.inLife, LIMITS.inLife) } : {}),
      ...(has('restsOn') || !d.existing ? { restsOn: refs(d, 'restsOn', 'rests on') } : {}),
      ...(has('conflictsWith') || !d.existing ? { conflictsWith: refs(d, 'conflictsWith', 'conflicts with') } : {}),
      ...(has('comesFrom') || !d.existing ? { sourceIds: d.layer.source ? [] : refs(d, 'comesFrom', 'comes from', true) } : {}),
    };
    if (d.status === 'retired') {
      Object.assign(fields, {
        retiredReason: cleanName(d.p.retiredReason || '').slice(0, LIMITS.reason) || (d.existing?.retiredReason || 'Taken out'),
        retiredAt: d.existing?.retiredAt || now,
        retiredFrom: d.existing?.retiredFrom || (d.existing && statusOf(d.existing) !== 'retired' ? statusOf(d.existing) : 'adopted'),
      });
    }
    if (d.existing) {
      const { type, ...base } = d.existing;
      const next = { ...base, ...fields };
      if (frameworkChanged(d.existing, next)) next.changedAt = now;
      update.push(next);
    } else {
      add.push({ id: d.id, ...fields });
    }
  }

  const known = new Set(liveTests(records).map((t) => cleanText(t.situation, LIMITS.situation).toLowerCase()));
  const tests = [];
  let skippedTests = 0;
  (Array.isArray(data.tests) ? data.tests : []).forEach((t, i) => {
    const situation = cleanText(t?.situation, LIMITS.situation);
    if (!situation) return warnings.push(`Test case ${i + 1} has no situation, so it was left out.`);
    if (known.has(situation.toLowerCase())) { skippedTests++; return; }
    known.add(situation.toLowerCase());
    const marks = {};
    for (const [ref, v] of Object.entries(t.marks || {})) {
      const id = resolve(ref);
      if (!id) warnings.push(`Test case "${situation.slice(0, 40)}": "${ref}" isn't a piece, so its mark was left out.`);
      else if (VERDICTS.some((x) => x.key === v)) marks[id] = v;
    }
    if (!Object.keys(marks).length) return warnings.push(`Test case "${situation.slice(0, 40)}" marks no piece, so it was left out.`);
    tests.push({ id: newId(), kind: 'test', situation, decision: cleanText(t.decision, LIMITS.decision), marks });
  });
  return { add, update, tests, problems, warnings, skippedTests };
}
