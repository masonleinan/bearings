// "Can I afford it?": what's left to spend this month, whether a purchase fits, and when it
// would. No screen code here.
//
// A purchase fits when its category has that much left this month (if it has a budget) AND your
// everyday accounts have that much to spare. To spare is what's in checking, cards and other
// everyday accounts, less the bills still due this month, what should be set aside for planned
// expenses by now, and this month's share toward savings goals. Pay that hasn't come in isn't counted.

import { addDays, diffDays } from './dates.js';
import { addUnits } from './repeat.js';
import { TRANSFER, budgetFor, monthSummary, currentBalance } from './budget.js';
import { billKey, billCycle, billDates, plannedHeld, plannedFor, goalShares, goalSaved, goalMonthly, goalThisMonth, monthStartBalance, monthIndex, monthKey } from './plans.js';

// Not savings, cash or loans: a loan's balance is what's owed on it, not money to spend.
export const EVERYDAY = new Set(['checking', 'card', 'other']);

const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
const livePlans = (plans, kind) => plans.filter((p) => p.kind === kind && !p.deleted);
export const nextMonthOf = (month) => monthKey(monthIndex(month) + 1);

// The due dates of a bill that aren't paid, with the days each falls on.
function unpaidBills(plans, txns, tasks, today) {
  const out = [];
  for (const b of livePlans(plans, 'bill')) {
    const prefix = `bill|${b.id}|`;
    const doneDates = new Set(tasks.filter((t) => !t.deleted && t.doneAt && t.reminderKey?.startsWith(prefix)).map((t) => t.reminderKey.slice(prefix.length)));
    const c = billCycle(b, txns, doneDates, today);
    for (const o of c.occ) if (!o.paid && !o.byHand) out.push({ date: o.date, amount: b.amount, bill: b });
    // billCycle looks two periods ahead; past that, every due date is unpaid.
    const last = c.occ.length ? c.occ[c.occ.length - 1].date : today;
    for (const d of billDates(b, addDays(last, 1), addDays(today, 70))) out.push({ date: d, amount: b.amount, bill: b });
  }
  return out.sort(byDate);
}

// Everything the check and the Today line need. data: { accounts, txns, plans, cats, tasks }.
export function moneyPicture(data, today) {
  const { accounts, txns, plans, cats, tasks } = data;
  const month = today.slice(0, 7);
  const live = accounts.filter((a) => !a.deleted);
  const balanceOf = (id) => {
    const a = live.find((x) => x.id === id);
    const b = a ? currentBalance(a, txns) : null;
    return b ? b.amount : null;
  };
  // Cash on hand is its own option, not part of what's to spare.
  let cash = null;
  for (const a of live) {
    if (a.kind !== 'cash') continue;
    const b = currentBalance(a, txns);
    if (b) cash = (cash || 0) + b.amount;
  }
  let balance = null;
  for (const a of live) {
    if (!EVERYDAY.has(a.kind)) continue;
    const b = currentBalance(a, txns);
    if (b) balance = (balance || 0) + b.amount;
  }
  const unpaid = unpaidBills(plans, txns, tasks, today);
  const billsDue = unpaid.filter((u) => u.date.slice(0, 7) === month).reduce((n, u) => n + u.amount, 0);
  const planned = livePlans(plans, 'planned').reduce((n, p) => n + plannedHeld(p, month), 0);
  const goals = livePlans(plans, 'goal');
  const shares = goalShares(goals);
  // Money already moved into a goal's account this month counts as set aside.
  const savedNow = (g) => goalSaved(balanceOf(g.accountId), shares.get(g.id) || 0);
  const savedStart = (g) => goalSaved(monthStartBalance(balanceOf(g.accountId), g.accountId, txns, month), shares.get(g.id) || 0);
  const toGoals = goals.reduce((n, g) => n + (goalThisMonth(g, savedStart(g), savedNow(g), today) || 0), 0);
  // A full month's share, for the months after this one.
  const goalsMonthly = goals.reduce((n, g) => n + (goalMonthly(g, savedStart(g), today) || 0), 0);
  const spare = balance == null ? null : balance - billsDue - planned - toGoals;

  const s = monthSummary(txns, cats, month, new Set(live.map((a) => a.id)));
  const catLeft = new Map();
  let budgetLeft = null;
  for (const c of cats) {
    if (c.kind !== 'spend') continue;
    const b = budgetFor(c, month);
    if (b == null) continue;
    const left = b - (s.byCat[c.id] || 0);
    catLeft.set(c.id, left);
    budgetLeft = (budgetLeft || 0) + Math.max(0, left);
  }
  const known = [spare, budgetLeft].filter((v) => v != null);
  const leftToSpend = known.length ? Math.min(...known) : null;
  const weekEnd = addDays(today, 6);
  const dueThisWeek = unpaid.filter((u) => u.date >= today && u.date <= weekEnd).length
    + livePlans(plans, 'planned').filter((p) => !p.doneAt && p.date >= today && p.date <= weekEnd).length;
  return { today, month, balance, cash, billsDue, planned, toGoals, goalsMonthly, spare, catLeft, budgetLeft, leftToSpend, dueThisWeek, unpaid };
}

/* ---------- Pay ---------- */

// A week, two weeks (or twice a month, like the 3rd and 17th), a month (0).
const BANDS = [[6, 8, 7], [12, 18, 14], [25, 36, 0]];

// Pay that comes in regularly: the same description into an everyday account, a week, two
// weeks or a month apart, at about the same amount. Counted at its smallest, to be careful.
export function findPay(txns, accounts, today) {
  const everyday = new Set(accounts.filter((a) => !a.deleted && EVERYDAY.has(a.kind)).map((a) => a.id));
  const since = addDays(today, -120);
  const groups = new Map();
  for (const t of txns) {
    if (t.deleted || t.amount <= 0 || !everyday.has(t.accountId) || t.categoryId === TRANSFER || t.date < since || t.date > today) continue;
    const key = billKey(t.description);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    list.sort(byDate);
    const gaps = list.slice(1).map((t, i) => diffDays(list[i].date, t.date));
    const band = BANDS.find(([lo, hi]) => gaps.every((g) => g >= lo && g <= hi));
    if (!band) continue;
    const amounts = list.map((t) => t.amount);
    if (Math.max(...amounts) > Math.min(...amounts) * 1.25) continue;
    const last = list[list.length - 1].date;
    if (diffDays(last, today) > (band[2] || 31) * 2) continue;
    out.push({ key, amount: Math.min(...amounts), days: band[2], last });
  }
  return out;
}

// Paydays after today up to `until`, each { date, amount }.
export function paydays(pays, today, until) {
  const out = [];
  for (const p of pays) {
    for (let k = 1; k < 60; k++) {
      const d = p.days ? addDays(p.last, p.days * k) : addUnits(p.last, k, 'month');
      if (d > until) break;
      if (d > today) out.push({ date: d, amount: p.amount });
    }
  }
  return out.sort(byDate);
}

/* ---------- Does it fit? ---------- */

// pic: from moneyPicture. cat: the purchase's money category, or null.
export function checkPurchase(pic, cat, price) {
  const left = cat && pic.catLeft.has(cat.id) ? pic.catLeft.get(cat.id) : null;
  const catShort = left == null ? 0 : Math.max(0, price - left);
  const cashShort = pic.spare == null ? 0 : Math.max(0, price - pic.spare);
  return { fits: !catShort && !cashShort, left, catShort, cashShort, short: Math.max(catShort, cashShort) };
}

// The first day it would fit by waiting, or null when waiting alone won't do it (in the next
// two months). The category's budget comes back on the 1st; money to spare grows with each
// payday, less the bills and setting aside that come due by then.
export function fitsOn(pic, data, cat, price, pays) {
  const r = checkPurchase(pic, cat, price);
  if (r.fits) return pic.today;
  let catDay = pic.today;
  if (r.catShort) {
    const next = nextMonthOf(pic.month);
    const b = budgetFor(cat, next);
    if (b == null || b < price) return null;
    catDay = `${next}-01`;
  }
  let cashDay = pic.today;
  if (r.cashShort) {
    if (!pays.length) return null;
    const until = addDays(pic.today, 62);
    let spare = pic.spare;
    let counted = pic.today;
    let monthDone = pic.month;
    cashDay = null;
    for (const pd of paydays(pays, pic.today, until)) {
      spare += pd.amount;
      // Bills after this month that fall due by this payday.
      spare -= pic.unpaid.filter((u) => u.date > counted && u.date <= pd.date && u.date.slice(0, 7) > pic.month).reduce((n, u) => n + u.amount, 0);
      // Setting aside for a new month.
      while (pd.date.slice(0, 7) > monthDone) {
        monthDone = nextMonthOf(monthDone);
        spare -= livePlans(data.plans, 'planned').reduce((n, p) => n + plannedFor(p, monthDone), 0) + pic.goalsMonthly;
      }
      counted = pd.date;
      if (spare >= price) {
        cashDay = pd.date;
        break;
      }
    }
    if (!cashDay) return null;
  }
  return catDay > cashDay ? catDay : cashDay;
}

// A weekly amount to suggest: about a month's worth of weeks, in whole $5.
export const suggestWeekly = (cents) => Math.max(500, Math.ceil(cents / 4 / 500) * 500);
