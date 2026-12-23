// Cash: what you carry, counted now and then, and tips from work. No screen code here.
//
// Cash is an account of kind 'cash', kept by hand. ATM withdrawals and cash deposits in a bank
// file move money in and out of it (budget.js). Counting it adds the difference since it was
// last known: less than expected is cash spending, more is left for you to sort. Tips are
// income in the Tips category, asked for after each shift in your Work category. They can go
// into your cash or an account kept by hand (one with no bank files, like a payment app's).

import { addDays, diffDays, startOfWeek } from './dates.js';
import { eventOccurrences } from './plan.js';
import { TIPS, currentBalance } from './budget.js';

export const cashAccounts = (accounts) =>
  accounts.filter((a) => !a.deleted && a.kind === 'cash').sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

// What counting finds: how much Bearings expected, and the difference to record.
export function countResult(account, txns, counted) {
  const b = currentBalance(account, txns);
  if (!b) return { expected: null, diff: 0 };
  return { expected: b.amount, diff: counted - b.amount };
}

// Where tips can go: cash first, then everyday accounts kept by hand (no bank files imported).
export const tipAccounts = (accounts) => [
  ...cashAccounts(accounts),
  ...accounts.filter((a) => !a.deleted && (a.kind === 'checking' || a.kind === 'other') && !a.lastImportAt && !(a.fileKeys || []).length)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
];

/* ---------- Tips after shifts ---------- */

const workIds = (categories) => new Set(categories.filter((c) => !c.deleted && /^work$/i.test(String(c.name).trim())).map((c) => c.id));

export const shiftKey = (eventId, date) => `${eventId}|${date}`;

// Work shifts that have ended, whose tips you haven't added or skipped: from `since` (a day),
// at most a week back, so a few days away from Bearings doesn't lose any. nowMin: minutes since
// midnight. Oldest first.
export const TIPS_LOOK_BACK = 6;
export function tipsToAsk({ events, categories, txns, plans }, today, nowMin, since = addDays(today, -1)) {
  const work = workIds(categories);
  if (!work.size) return [];
  const answered = new Set([
    ...txns.filter((t) => !t.deleted && t.shiftKey).map((t) => t.shiftKey),
    ...plans.filter((p) => !p.deleted && p.kind === 'noTips').map((p) => p.key),
  ]);
  const out = [];
  const oldest = addDays(today, -TIPS_LOOK_BACK);
  for (let date = since > oldest ? since : oldest; date <= today; date = addDays(date, 1)) {
    for (const o of eventOccurrences(events, date)) {
      if (!work.has(o.categoryId)) continue;
      if (date === today && o.end > nowMin) continue;
      const key = shiftKey(o.id, date);
      if (!answered.has(key)) out.push({ key, date, title: o.title, start: o.start, end: o.end });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.end - b.end));
}

// Tips this week (Monday on, like the calendar) and this month, and the average for shifts you
// added tips for.
export function tipsSummary(txns, today) {
  const month = today.slice(0, 7);
  const weekStart = startOfWeek(today);
  const out = { week: 0, month: 0, shifts: 0, perShift: null };
  const shifts = new Map();
  for (const t of txns) {
    if (t.deleted || t.categoryId !== TIPS || t.date > today) continue;
    if (t.date.slice(0, 7) === month) out.month += t.amount;
    if (diffDays(weekStart, t.date) >= 0) out.week += t.amount;
    if (t.shiftKey && t.date.slice(0, 7) === month) shifts.set(t.shiftKey, (shifts.get(t.shiftKey) || 0) + t.amount);
  }
  out.shifts = shifts.size;
  if (shifts.size) out.perShift = Math.round([...shifts.values()].reduce((a, b) => a + b, 0) / shifts.size);
  return out;
}
