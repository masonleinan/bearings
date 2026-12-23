// Bills, planned expenses and savings goals. No screen code here.
//
// They're kept in one store, moneyPlans, told apart by kind:
//   bill     { name, amount, varies, repeat: { unit, every }, from, key }
//            amount in cents; from is the first due date counted; key is the words a payment's
//            description starts with ('' when you mark it paid yourself)
//   planned  { name, amount, date, from, doneAt }  from is the month you started setting aside
//   goal     { name, target, accountId, share, by }  share is a percent of the account, or null
//   notBill  { key }  a repeating charge you said isn't a bill
//
// A bill or planned expense is reminded by a task a few days before it's due. A bill counts as
// paid when a matching payment shows in a bank file, or when you check its task off.

import { addDays, diffDays } from './dates.js';
import { nextOn, addUnits } from './repeat.js';
import { sortKey, TRANSFER } from './budget.js';

export const LEAD_DAYS = 3;

const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
const livePlans = (plans, kind) => plans.filter((p) => p.kind === kind && !p.deleted);
export const monthIndex = (key) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;

/* ---------- Matching payments ---------- */

// Month names show up in some bill descriptions ("VERIZON PAYMENT DEC"), so they're left out.
const MONTH_WORDS = new Set(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december']);
export const billKey = (description) => sortKey(description).split(' ').filter((w) => w && !MONTH_WORDS.has(w)).join(' ');

// A payment matches when its description starts with all of the bill's words, so
// "paypal inst xfer netflix" doesn't match a Spotify payment through PayPal.
export function keyMatches(key, description) {
  const a = String(key || '').split(' ').filter(Boolean);
  const b = billKey(description).split(' ').filter(Boolean);
  return a.length > 0 && a.length <= b.length && a.every((w, i) => b[i] === w);
}

// A bill's amount can drift a little (a price change, tax); one that varies can be anything.
const amountFits = (bill, t) => t.amount < 0 && (bill.varies || Math.abs(-t.amount - bill.amount) <= Math.max(500, bill.amount * 0.25));

export const billPayments = (bill, txns) =>
  txns.filter((t) => !t.deleted && amountFits(bill, t) && keyMatches(bill.key, t.description)).sort(byDate);

/* ---------- When a bill is due ---------- */

export function periodDays(rule) {
  const n = Math.max(1, Math.floor(rule?.every || 1));
  return ({ day: 1, week: 7, month: 30, year: 365 }[rule?.unit] || 30) * n;
}

// The due dates from `from` to `to`.
export function billDates(bill, from, to) {
  const out = [];
  let d = nextOn(bill.repeat, bill.from, addDays(from, -1));
  while (d && d <= to && out.length < 500) {
    out.push(d);
    d = nextOn(bill.repeat, bill.from, d);
  }
  return out;
}

// A bill's due dates around today, each with the payment that paid it, if any.
// doneDates: the due dates whose reminder you checked off. Payments count for the nearest due
// date within half a period (at most 15 days either side). An unpaid date is let go a period
// after it passes, so a missed one doesn't hang around for good.
export function billCycle(bill, txns, doneDates, today) {
  const per = periodDays(bill.repeat);
  const win = Math.max(2, Math.min(15, Math.floor(per / 2)));
  const back = addDays(today, -(per + win));
  const from = bill.from > back ? bill.from : back;
  // Two periods ahead, so there's a next one even when this one is paid early.
  const occ = billDates(bill, from, addDays(today, 2 * per)).map((date) => ({ date, paid: null, byHand: doneDates.has(date) }));
  const pays = bill.key ? billPayments(bill, txns).filter((t) => t.date >= addDays(from, -win)) : [];
  for (const p of pays) {
    let best = null;
    for (const o of occ) {
      if (o.paid) continue;
      const gap = Math.abs(diffDays(o.date, p.date));
      if (gap <= win && (!best || gap < best.gap)) best = { o, gap };
    }
    if (best) best.o.paid = p;
  }
  const next = occ.find((o) => !o.paid && !o.byHand) || null;
  const lastPaid = [...occ].reverse().find((o) => o.paid || o.byHand) || null;
  return { occ, next: next?.date ?? null, late: !!next && next.date < today, lastPaid };
}

/* ---------- Spotting bills ---------- */

const NAME_DROP = new Set(['com', 'inc', 'llc', 'co', 'www', 'net', 'org', 'us', 'usa', 'payment', 'pymt', 'pmt', 'autopay', 'bill', 'debit']);
const nameOf = (key) => {
  const words = key.split(' ').filter((w) => !NAME_DROP.has(w)).slice(0, 3);
  return (words.length ? words : key.split(' ').slice(0, 1)).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
};

// Charges that look like bills: from the same place about a month apart, at about the same
// amount, the last one within the past 45 days. Leaves out transfers, what's already a bill,
// and what you said isn't one. Groceries from the same store come more often, so they're left out too.
// So are charges inside a loan (its interest or insurance): they add to what's owed, not paid from your money.
export function findBills(txns, accounts, plans, today) {
  const acct = new Set(accounts.filter((a) => !a.deleted && a.kind !== 'cash' && a.kind !== 'loan').map((a) => a.id));
  const bills = livePlans(plans, 'bill');
  const not = new Set(livePlans(plans, 'notBill').map((p) => p.key));
  const since = addDays(today, -400);
  const groups = new Map();
  for (const t of txns) {
    if (t.deleted || !acct.has(t.accountId) || t.amount >= 0 || t.categoryId === TRANSFER || t.date < since || t.date > today) continue;
    const key = billKey(t.description);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 2 || not.has(key) || bills.some((b) => b.key && keyMatches(b.key, key))) continue;
    list.sort(byDate);
    const gaps = list.slice(1).map((t, i) => diffDays(list[i].date, t.date));
    if (!gaps.every((g) => g >= 25 && g <= 36)) continue;
    const amounts = list.map((t) => -t.amount);
    const lo = Math.min(...amounts);
    const hi = Math.max(...amounts);
    // Two alike are enough when the amount is steady; one that moves around needs three.
    if (hi > lo * (list.length >= 3 ? 1.5 : 1.1)) continue;
    const last = list[list.length - 1];
    if (diffDays(last.date, today) > 45) continue;
    out.push({
      key,
      name: nameOf(key),
      amount: -last.amount,
      varies: hi > lo * 1.02,
      count: list.length,
      last: last.date,
      next: addUnits(last.date, 1, 'month'),
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

/* ---------- Planned expenses ---------- */

// "2026-12" for a month index.
export const monthKey = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;

// Months of setting aside: from the month you planned it up to the month before it's due,
// or just the one month when it's due the month you plan it.
export const plannedMonths = (p) => Math.max(1, monthIndex(p.date) - monthIndex(p.from));
export const plannedMonthly = (p) => Math.ceil(p.amount / plannedMonths(p));
const lastMonth = (p) => monthIndex(p.from) + plannedMonths(p) - 1;

// Money taken from a planned expense to make a purchase fit (taken, in month takenIn) is made
// up over its months after that one.
const extraOf = (p) => (p.taken && p.takenIn ? Math.ceil(p.taken / Math.max(1, lastMonth(p) - monthIndex(p.takenIn))) : 0);

// One set aside weekly (weekly, from the day start) has a week k for k = 0, 1, ... until it's all there.
const weeksOf = (p) => {
  const out = [];
  for (let k = 0; k * p.weekly < p.amount && k < 520; k++) out.push({ day: addDays(p.start, 7 * k), cents: Math.min(p.weekly, p.amount - k * p.weekly) });
  return out;
};

// What a planned expense asks you to set aside in `month` ("2026-12").
export function plannedFor(p, month) {
  if (p.deleted || p.doneAt) return 0;
  if (p.weekly) return weeksOf(p).filter((w) => w.day.slice(0, 7) === month).reduce((n, w) => n + w.cents, 0);
  const m = monthIndex(month);
  if (m < monthIndex(p.from) || m > lastMonth(p)) return 0;
  return plannedMonthly(p) + (p.takenIn && m > monthIndex(p.takenIn) ? extraOf(p) : 0);
}

// What should be set aside for it by the end of `month`, less anything taken from it.
export function plannedHeld(p, month) {
  if (p.deleted || p.doneAt) return 0;
  let sum = 0;
  if (p.weekly) {
    for (const w of weeksOf(p)) if (w.day.slice(0, 7) <= month) sum += w.cents;
  } else {
    for (let m = monthIndex(p.from); m <= Math.min(monthIndex(month), lastMonth(p)); m++) sum += plannedFor(p, monthKey(m));
  }
  return Math.max(0, Math.min(p.amount, sum - (p.taken || 0)));
}

// Months left after `month` to make up what's taken; 0 means nothing can be taken from it.
export const monthsAfter = (p, month) => (p.weekly || p.doneAt ? 0 : Math.max(0, lastMonth(p) - monthIndex(month)));

// The date a weekly setting aside has all of it: the day its last week is set aside.
export const weeklyReady = (start, amount, weekly) => addDays(start, 7 * (Math.ceil(amount / weekly) - 1));

/* ---------- Savings goals ---------- */

// Each goal's part of its account's balance. Goals sharing an account split it by the shares
// you gave them, and the rest is split evenly among those you didn't. Shares over 100% are scaled down.
export function goalShares(goals) {
  const out = new Map();
  const byAccount = new Map();
  for (const g of goals) {
    if (g.deleted) continue;
    if (!byAccount.has(g.accountId)) byAccount.set(g.accountId, []);
    byAccount.get(g.accountId).push(g);
  }
  for (const list of byAccount.values()) {
    const set = list.filter((g) => g.share != null);
    const rest = list.filter((g) => g.share == null);
    const used = set.reduce((n, g) => n + g.share, 0);
    const scale = used > 100 ? 100 / used : 1;
    const left = Math.max(0, 100 - used * scale);
    for (const g of set) out.set(g.id, (g.share * scale) / 100);
    for (const g of rest) out.set(g.id, left / rest.length / 100);
  }
  return out;
}

// Saved so far toward a goal, from its account's balance (null when the account has none).
export const goalSaved = (balance, fraction) => (balance == null ? null : Math.max(0, Math.round(balance * fraction)));

// To set aside each month to reach a goal by its date, counting this month. null with no date.
export function goalMonthly(goal, saved, today) {
  if (!goal.by) return null;
  const left = goal.target - (saved || 0);
  if (left <= 0) return 0;
  return Math.ceil(left / Math.max(1, monthIndex(goal.by) - monthIndex(today) + 1));
}

// An account's balance when the month began: today's, less this month's money in and out.
export function monthStartBalance(balance, accountId, txns, month) {
  if (balance == null) return null;
  return txns.reduce((n, t) => (!t.deleted && t.accountId === accountId && t.date.slice(0, 7) === month ? n - t.amount : n), balance);
}

// Still to set aside toward a goal this month: the month's share, worked out from what was saved
// when the month began (so it holds steady), less what has gone in since. Moving this month's
// share in brings it to 0. null with no date.
export function goalThisMonth(goal, savedStart, savedNow, today) {
  const monthly = goalMonthly(goal, savedStart, today);
  if (monthly == null) return null;
  return Math.max(0, monthly - Math.max(0, (savedNow || 0) - (savedStart || 0)));
}

/* ---------- Reminders ---------- */

// The reminder tasks there should be, and the ones whose bill or expense is paid.
// want: [{ key, title, due }]; paid: [{ key, txnId }] (txnId null when paid by hand on Money).
// tasks: to see which reminders were checked off.
export function reminders(plans, txns, tasks, today) {
  const want = [];
  const paid = [];
  const done = new Map();
  for (const t of tasks) if (!t.deleted && t.reminderKey) done.set(t.reminderKey, !!t.doneAt);
  for (const b of livePlans(plans, 'bill')) {
    const doneDates = new Set();
    for (const [key, isDone] of done) if (isDone && key.startsWith(`bill|${b.id}|`)) doneDates.add(key.slice(`bill|${b.id}|`.length));
    for (const o of billCycle(b, txns, doneDates, today).occ) {
      const key = `bill|${b.id}|${o.date}`;
      if (o.paid) paid.push({ key, txnId: o.paid.id });
      else if (!o.byHand && diffDays(today, o.date) <= LEAD_DAYS) want.push({ key, title: `Pay ${b.name}`, due: o.date });
    }
  }
  for (const p of livePlans(plans, 'planned')) {
    const key = `plan|${p.id}`;
    if (p.doneAt || done.get(key)) paid.push({ key, txnId: null });
    else if (diffDays(today, p.date) <= LEAD_DAYS) want.push({ key, title: `Pay ${p.name}`, due: p.date });
  }
  return { want, paid };
}

// A planned expense whose "Pay X" reminder you checked off on Today is paid; putting that
// reminder back on the list makes it unpaid again (only when the reminder was what paid it).
// Returns the planned expenses to save.
export function paidByReminder(plans, tasks) {
  const out = [];
  for (const p of livePlans(plans, 'planned')) {
    const t = tasks.find((x) => !x.deleted && x.reminderKey === `plan|${p.id}`);
    if (!t) continue;
    if (t.doneAt && !p.doneAt) out.push({ ...p, doneAt: t.doneAt, paidByTask: true });
    else if (!t.doneAt && p.doneAt && p.paidByTask) out.push({ ...p, doneAt: null, paidByTask: false });
  }
  return out;
}

// What to change in the reminder tasks. Returns the tasks to save, and the wanted reminders that
// have no task yet. A reminder you deleted stays gone; one taken away here because it wasn't
// needed (marked autoRemoved) comes back when it's wanted again, like a planned expense moved to a
// later date, or a bill deleted and then put back with Undo.
export function reminderChanges(want, paid, tasks) {
  const wanted = new Set(want.map((w) => w.key));
  const paidBy = new Map(paid.map((p) => [p.key, p]));
  const recs = [];
  const missing = [];
  for (const w of want) {
    const there = tasks.find((t) => t.reminderKey === w.key);
    if (!there) {
      missing.push(w);
      continue;
    }
    if (there.deleted) {
      if (there.autoRemoved) recs.push({ ...there, deleted: false, autoRemoved: false, doneAt: null, autoChecked: false, title: w.title, deadline: { date: w.due, min: null } });
      continue;
    }
    if (!there.doneAt && there.title !== w.title) recs.push({ ...there, title: w.title });
  }
  for (const t of tasks) {
    if (t.deleted || !t.reminderKey || t.doneAt) continue;
    const p = paidBy.get(t.reminderKey);
    // Paid: check it off, once. If you put it back on the list, it stays.
    if (p) {
      if (!t.autoChecked) recs.push({ ...t, doneAt: Date.now(), autoChecked: true, paidBy: p.txnId });
      continue;
    }
    if (!wanted.has(t.reminderKey)) recs.push({ ...t, deleted: true, autoRemoved: true });
  }
  return { recs, missing };
}

// The date a bill's repeats count from after you edit it: kept unless you changed when it's next
// due or how often, so a bill due on the 31st stays on the 31st after you change its amount.
export const billFromAfterEdit = (b, due, shownDue, sameOften) => (b && due === shownDue && sameOften ? b.from : due);

/* ---------- This month's plan ---------- */

// To set aside this month for planned expenses and goals with a date.
// startOf gives an account's balance when the month began, so a goal's share holds steady.
export function setAsideTotal(plans, balanceOf, today, startOf = balanceOf) {
  const month = today.slice(0, 7);
  let total = 0;
  for (const p of livePlans(plans, 'planned')) total += plannedFor(p, month);
  const goals = livePlans(plans, 'goal');
  const shares = goalShares(goals);
  for (const g of goals) total += goalMonthly(g, goalSaved(startOf(g.accountId), shares.get(g.id) || 0), today) || 0;
  return total;
}
