// Budgets: money categories, learning how to sort transactions, transfers between your own
// accounts, and the sums for a month. No screen code here.
//
// Amounts are whole cents, negative for money going out. A transaction's sorting is
// { categoryId, sortedBy }: 'hand' when you picked it, 'rule' when it was sorted like one you
// picked before, 'pair' when it was matched with the other side of a transfer.

import { diffDays } from './dates.js';

/* ---------- Categories ---------- */

// The suggested list. They aren't saved until you change one, so two devices never make
// two copies. Their ids say nothing about them, since the sync server sees ids.
export const INCOME = 'mc-1';
export const TRANSFER = 'mc-2';
export const CASH_SPENT = 'mc-12'; // what counting your cash finds was spent
export const TIPS = 'mc-13';
export const STARTERS = [
  { id: INCOME, name: 'Income', kind: 'income' },
  { id: TRANSFER, name: 'Transfer', kind: 'transfer' },
  { id: 'mc-3', name: 'Housing', kind: 'spend' },
  { id: 'mc-4', name: 'Groceries', kind: 'spend' },
  { id: 'mc-5', name: 'Eating out', kind: 'spend' },
  { id: 'mc-6', name: 'Gas and car', kind: 'spend' },
  { id: 'mc-7', name: 'Bills and utilities', kind: 'spend' },
  { id: 'mc-8', name: 'Subscriptions', kind: 'spend' },
  { id: 'mc-9', name: 'Shopping', kind: 'spend' },
  { id: 'mc-10', name: 'Fun', kind: 'spend' },
  { id: 'mc-11', name: 'Other', kind: 'spend' },
  { id: 'mc-12', name: 'Cash spending', kind: 'spend' },
  { id: 'mc-13', name: 'Tips', kind: 'income' },
].map((c, i) => ({ ...c, order: i, budgets: {} }));

const FIXED = new Set([INCOME, TRANSFER]); // can be renamed, not deleted

// Your categories: the suggested ones as you've changed them, then the ones you added.
export function moneyCategories(records) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const starters = STARTERS.map((s) => {
    const had = byId.get(s.id);
    const r = had?.deleted && had.undone ? null : had; // a change you undid: as suggested
    return r ? { ...s, ...r, kind: s.kind, deleted: FIXED.has(s.id) ? false : !!r.deleted } : s;
  });
  const mine = records.filter((r) => !STARTERS.some((s) => s.id === r.id));
  return [...starters, ...mine]
    .filter((c) => !c.deleted)
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name));
}

export const isFixed = (id) => FIXED.has(id);
export const monthOf = (day) => day.slice(0, 7);

// A budget applies from the month it was set until it's changed. null means no budget.
export function budgetFor(cat, month) {
  const keys = Object.keys(cat.budgets || {}).filter((k) => k <= month).sort();
  return keys.length ? cat.budgets[keys[keys.length - 1]] : null;
}

/* ---------- Learning how to sort ---------- */

// Words in front of the store's name on many bank statements.
const LEAD = new Set(['pos', 'purchase', 'debit', 'card', 'checkcard', 'dbt', 'crd', 'ach', 'recurring', 'visa',
  'preauthorized', 'pending', 'withdrawal', 'web', 'online']);

// What a description is matched on: lowercase words, without store numbers and the like.
// "POS PURCHASE GROCERY MARKET #123 RIVERTON IL" -> "grocery market riverton il".
export function sortKey(description) {
  const words = String(description || '').toLowerCase().replace(/'/g, '').replace(/[^a-z0-9&]+/g, ' ')
    .split(' ').filter((w) => w && !/\d/.test(w));
  while (words.length > 1 && LEAD.has(words[0])) words.shift();
  return words.join(' ');
}

// The rule that fits a description best. A rule fits when the description starts with the
// same two words, or with all of the rule's words, so "grocery market fairview il" is sorted
// like "grocery market riverton il", but "transfer to savings" isn't sorted like "transfer from pocket".
export function bestRule(rules, key) {
  const words = key.split(' ').filter(Boolean);
  if (!words.length) return null;
  let best = null;
  let bestScore = 0;
  for (const r of rules) {
    if (r.deleted) continue;
    const rw = r.key.split(' ').filter(Boolean);
    let n = 0;
    while (n < rw.length && n < words.length && rw[n] === words[n]) n++;
    if (!(n >= 2 || (n > 0 && (n === rw.length || n === words.length)))) continue;
    const score = n + (n === rw.length && n === words.length ? 0.5 : 0);
    if (score > bestScore || (score === bestScore && (r.updatedAt || 0) > (best.updatedAt || 0))) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

/* ---------- Transfers ---------- */

const TRANSFERISH = /\b(transfer|xfer|trnsfr|tfr|payment|pymt|pmt|autopay|epay|online banking|to savings|from savings|to checking|from checking)\b/i;
export const looksLikeTransfer = (description) => TRANSFERISH.test(description || '');

const GENERIC = new Set(['checking', 'savings', 'credit', 'card', 'account', 'bank', 'first', 'the', 'and', 'my']);

// The account a transfer's description names, like "TRANSFER FROM POCKET" -> Pocket.
export function guessOtherAccount(description, accounts, selfId) {
  const key = ` ${sortKey(description)} `;
  for (const a of accounts) {
    if (a.id === selfId || a.deleted) continue;
    const words = sortKey(a.name).split(' ').filter((w) => w.length >= 3 && !GENERIC.has(w));
    if (words.some((w) => key.includes(` ${w} `))) return a.id;
  }
  return null;
}

// Cash moving between the bank and your pocket: an ATM withdrawal, or a cash deposit.
// 'out' takes money out of the bank into cash, 'in' puts cash into the bank.
const FEEISH = /\b(fee|fees|surcharge|charge)\b/i;
export function cashMove(description, amount) {
  const d = String(description || '');
  if (!amount || FEEISH.test(d)) return null;
  if (amount < 0) return /\batm\b|\bcash (withdrawal|advance)\b|\bcash w\/?d\b/i.test(d) ? 'out' : null;
  if (/\b(mobile|remote|check|payroll|direct|ach)\b/i.test(d)) return null;
  return /\batm\b|\bcash deposit\b|\b(branch|teller|counter) deposit\b|\bdeposit\b.*\b(branch|teller|cash)\b/i.test(d) ? 'in' : null;
}

// An account kept by hand, with no bank file: Bearings adds its side of a transfer for you.
export const keptByHand = (a) => !!a && !a.lastImportAt;

const PAIR_DAYS = 4;

// Sorts what can be sorted: by your rules, then pairs the two sides of transfers between your
// accounts. Returns the transactions that change, and the other sides to add to accounts kept
// by hand ({ forId, record }; the caller gives each an id and sets pairId on both).
// Nothing you sorted by hand is changed, except to pair a transfer you marked.
export function autoSort(txns, rules, cats, accounts) {
  const known = new Set(cats.map((c) => c.id));
  const acct = new Map(accounts.filter((a) => !a.deleted).map((a) => [a.id, a]));
  const live = txns.filter((t) => !t.deleted && acct.has(t.accountId));
  const changed = new Map();
  const cur = (t) => changed.get(t.id) || t;
  const put = (t) => changed.set(t.id, t);
  const cashId = [...acct.values()].filter((a) => a.kind === 'cash').sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0]?.id || null;

  // 1. Your rules. A rule for a category you've deleted is passed over, so a broader rule
  // ("amazon" after "amazon mktplace") still sorts.
  const usable = rules.filter((r) => known.has(r.categoryId));
  for (const t of live) {
    if (t.sortedBy === 'hand' || t.sortedBy === 'pair') continue;
    const r = bestRule(usable, sortKey(t.description));
    let categoryId = r && known.has(r.categoryId) ? r.categoryId : null;
    let otherAccountId = categoryId === TRANSFER ? r.otherAccountId || null : null;
    // No rule: an ATM withdrawal or cash deposit moves money to or from your cash.
    if (!categoryId && cashId && acct.get(t.accountId).kind !== 'cash' && cashMove(t.description, t.amount)) {
      categoryId = TRANSFER;
      otherAccountId = cashId;
    }
    const sortedBy = categoryId ? 'rule' : null;
    if ((t.categoryId || null) !== categoryId || (t.sortedBy || null) !== sortedBy || (t.otherAccountId || null) !== otherAccountId) {
      put({ ...t, categoryId, sortedBy, otherAccountId });
    }
  }

  // 2. Pairs: the same amount out of one account and into another within a few days, when
  // one side reads like a transfer or was marked as one.
  const byId = new Map(live.map((t) => [t.id, t]));
  const pairedOk = (t) => t.pairId && byId.has(t.pairId) && !byId.get(t.pairId).deleted;
  // Only what isn't sorted yet or is marked as a transfer: a rule or you saying "Bills" wins.
  const open = (t) => !pairedOk(t) && !t.noPair && t.amount !== 0 && (t.categoryId == null || t.categoryId === TRANSFER);
  const pool = live.map(cur).filter(open).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const used = new Set();
  for (const x of pool) {
    if (used.has(x.id)) continue;
    let best = null;
    for (const y of pool) {
      if (y === x || used.has(y.id) || y.accountId === x.accountId || y.amount !== -x.amount) continue;
      if (x.otherAccountId && x.otherAccountId !== y.accountId) continue;
      if (y.otherAccountId && y.otherAccountId !== x.accountId) continue;
      const gap = Math.abs(diffDays(x.date, y.date));
      if (gap > PAIR_DAYS) continue;
      // Money into a card or loan account from another account is a payment toward it.
      const owed = (k) => k === 'card' || k === 'loan';
      const card = owed(acct.get(x.accountId).kind) || owed(acct.get(y.accountId).kind);
      const marked = x.categoryId === TRANSFER || y.categoryId === TRANSFER;
      if (!(marked || card || looksLikeTransfer(x.description) || looksLikeTransfer(y.description))) continue;
      if (!best || gap < best.gap) best = { y, gap };
    }
    if (!best) continue;
    const { y } = best;
    used.add(x.id);
    used.add(y.id);
    for (const [a, b] of [[x, y], [y, x]]) {
      put({ ...a, categoryId: TRANSFER, sortedBy: a.sortedBy === 'hand' ? 'hand' : 'pair', pairId: b.id, otherAccountId: b.accountId });
    }
  }

  // 3. The other side, in an account kept by hand.
  const add = [];
  for (const t0 of live) {
    const t = cur(t0);
    if (t.categoryId !== TRANSFER || pairedOk(t) || used.has(t.id) || t.noPair || !t.otherAccountId) continue;
    const other = acct.get(t.otherAccountId);
    if (!keptByHand(other) || other.id === t.accountId) continue;
    const self = acct.get(t.accountId);
    add.push({
      forId: t.id,
      record: {
        accountId: other.id,
        date: t.date,
        amount: -t.amount,
        description: pairDescription(other, self, t.amount),
        source: 'auto',
        categoryId: TRANSFER,
        sortedBy: 'pair',
        otherAccountId: self.id,
        note: '',
      },
    });
  }
  return { changed: [...changed.values()], add };
}

// The month the Budget block shows: the one you went to, or this month. Left open past the 1st,
// it moves on with the calendar unless you'd gone to another month.
export const budgetMonthShown = (picked, current, lastCurrent) => (!picked || picked > current || picked === lastCurrent ? current : picked);

// What the other side of a transfer says, in an account you keep by hand.
export const pairDescription = (other, self, amount) => (other.kind === 'cash'
  ? `${amount > 0 ? 'Deposited to' : 'Taken out of'} ${self.name}`
  : `${amount > 0 ? 'Transfer to' : 'Transfer from'} ${self.name}`);

// After you edit a transfer, the other side Bearings added for it follows: the same day, the
// opposite amount, and this account's name. Null when nothing needs to change.
export function followPair(t, partner, self, other) {
  if (!partner || partner.deleted || partner.source !== 'auto' || !self || !other) return null;
  const next = { ...partner, date: t.date, amount: -t.amount, otherAccountId: t.accountId, description: pairDescription(other, self, t.amount) };
  const same = ['date', 'amount', 'otherAccountId', 'description'].every((k) => next[k] === partner[k]);
  return same ? null : next;
}

/* ---------- A month's sums ---------- */

// Income, spending by category, and what isn't sorted yet. Transfers count as neither.
// A refund sorted into a category takes away from its spending.
export function monthSummary(txns, cats, month, accountIds = null) {
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const out = { income: 0, spent: 0, byCat: {}, unsorted: 0, unsortedOut: 0, unsortedIn: 0 };
  for (const t of txns) {
    if (t.deleted || monthOf(t.date) !== month || (accountIds && !accountIds.has(t.accountId))) continue;
    const k = t.categoryId ? kind.get(t.categoryId) : null;
    if (!k) {
      out.unsorted++;
      if (t.amount < 0) out.unsortedOut -= t.amount;
      else out.unsortedIn += t.amount;
      continue;
    }
    if (k === 'transfer') continue;
    const v = k === 'income' ? t.amount : -t.amount;
    out.byCat[t.categoryId] = (out.byCat[t.categoryId] || 0) + v;
    if (k === 'income') out.income += t.amount;
    else out.spent -= t.amount;
  }
  return out;
}

/* ---------- Balances ---------- */

// An account's balance now: the last one it had (from a file or typed in), plus what came
// after it. Something dated the same day counts if it was added after a balance you typed.
export function currentBalance(account, txns) {
  const b = account.balance;
  if (!b) return null;
  let amount = b.amount;
  let asOf = b.asOf;
  for (const t of txns) {
    if (t.deleted || t.accountId !== account.id) continue;
    const after = t.date > b.asOf || (t.date === b.asOf && b.by === 'hand' && b.setAt != null && (t.createdAt || 0) > b.setAt);
    if (!after) continue;
    amount += t.amount;
    if (t.date > asOf) asOf = t.date;
  }
  return { amount, asOf };
}
