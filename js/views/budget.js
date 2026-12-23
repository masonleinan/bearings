// Money's budget: this month's spending against each category's budget, sorting transactions
// into categories (Bearings learns from what you sort), and editing the categories.

import { state, save, saveMany, live, stableId, uid, wasUndone } from '../store.js';
import {
  INCOME, TRANSFER, moneyCategories, isFixed, budgetFor, monthSummary, sortKey, autoSort, guessOtherAccount, currentBalance, budgetMonthShown,
} from '../budget.js';
import { setAsideTotal, monthStartBalance } from '../plans.js';
import { moneyLine } from './afford.js';
import { fmtMoney, fmtSigned, parseMoney } from '../money.js';
import { esc, onAction, openDialog, closeDialog, rerender, markClean } from '../ui.js';
import { icon } from '../icons.js';
import { withUndo } from '../undo.js';
import { MONTH_LONG, todayKey } from '../dates.js';
import { plural, account, shortDate, amountValue, closeButton, wireClose, showError } from './money-bits.js';

let month = null; // "2026-12", the month the budget shows
let lastNow = null; // this month, as of the last time it was drawn

export const cats = () => moneyCategories(state.moneyCats);
export const catById = (id) => (id ? cats().find((c) => c.id === id) || null : null);
const liveAccountIds = () => new Set(live('accounts').map((a) => a.id));
// This month's setting aside for planned expenses and savings goals.
const setAsideNow = (today) => {
  const balanceOf = (id) => {
    const a = account(id);
    return a ? currentBalance(a, state.transactions)?.amount ?? null : null;
  };
  return setAsideTotal(state.moneyPlans, balanceOf, today, (id) => monthStartBalance(balanceOf(id), id, state.transactions, today.slice(0, 7)));
};
const monthName = (m) => `${MONTH_LONG[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const prevMonth = (m) => {
  const [y, mo] = m.split('-').map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
};
const nextMonth = (m) => {
  const [y, mo] = m.split('-').map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};

export function catOptions(selected, { none = 'Not sorted' } = {}) {
  const list = cats();
  const group = (label, items) => (items.length
    ? `<optgroup label="${label}">${items.map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`
    : '');
  return `<option value="">${none}</option>
    ${group('Spending', list.filter((c) => c.kind === 'spend'))}
    ${group('Income', list.filter((c) => c.kind === 'income'))}
    ${group('Not counted', list.filter((c) => c.kind === 'transfer'))}`;
}

// What isn't sorted yet, newest first.
export function unsorted() {
  const known = new Set(cats().map((c) => c.id));
  const accts = liveAccountIds();
  return live('transactions')
    .filter((t) => accts.has(t.accountId) && !(t.categoryId && known.has(t.categoryId)))
    .sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : 0));
}

/* ---------- Sorting ---------- */

// Runs your rules and pairs transfers across everything; adds the other side of a transfer
// to an account you keep by hand. Returns how many transactions it changed.
export async function sortAll({ background = false } = {}) {
  const { changed, add } = autoSort(state.transactions, live('moneyRules'), cats(), live('accounts'));
  const recs = new Map(changed.map((t) => [t.id, t]));
  const fresh = [];
  for (const { forId, record } of add) {
    // The same id on every device, so two devices never add it twice.
    const id = await stableId('tx', `pair|${forId}`);
    const there = state.transactions.find((t) => t.id === id);
    const orig = recs.get(forId) || state.transactions.find((t) => t.id === forId);
    if (there && !wasUndone(there)) {
      // Deleted on purpose: leave it. Already there: link it. (Undone: make it again.)
      if (!there.deleted) recs.set(forId, { ...orig, pairId: id });
      continue;
    }
    recs.set(forId, { ...orig, pairId: id });
    fresh.push({ ...record, id, pairId: forId });
  }
  const all = [...recs.values(), ...fresh];
  if (all.length) await saveMany('transactions', all, { background });
  return { changed: recs.size, added: fresh.length };
}

// Remembers how to sort what's described like this. No category forgets it.
async function learn(description, categoryId, otherAccountId) {
  const key = sortKey(description);
  if (!key) return;
  const id = await stableId('rule', key);
  const had = state.moneyRules.find((r) => r.id === id);
  if (!categoryId) {
    if (had && !had.deleted) await save('moneyRules', { ...had, deleted: true }, { quiet: true });
    return;
  }
  await save('moneyRules', {
    ...(had || {}), id, key, categoryId, otherAccountId: categoryId === TRANSFER ? otherAccountId || null : null, deleted: false,
  }, { quiet: true });
}

// You picked a category for a transaction. Undoes a transfer pairing it no longer fits,
// learns from it if asked, then sorts what that changes.
export async function setCategory(t, categoryId, { otherAccountId = null, learnIt = true } = {}) {
  const other = categoryId === TRANSFER ? otherAccountId : null;
  let next = { ...t, categoryId, sortedBy: categoryId ? 'hand' : null, otherAccountId: other, noPair: false };
  const updates = [];
  const partner = t.pairId ? state.transactions.find((x) => x.id === t.pairId && !x.deleted) : null;
  if (partner && (categoryId !== TRANSFER || (other && other !== partner.accountId))) {
    next = { ...next, pairId: null, noPair: categoryId !== TRANSFER };
    updates.push(partner.source === 'auto'
      ? { ...partner, deleted: true }
      : { ...partner, categoryId: null, sortedBy: null, pairId: null, otherAccountId: null, noPair: true });
  }
  updates.push(next);
  await saveMany('transactions', updates);
  if (learnIt) await learn(t.description, categoryId, other);
  return sortAll();
}

/* ---------- The budget on the Money screen ---------- */

function budgetRow(c, budget, spent) {
  if (budget == null) {
    return `<li class="bud">
      <div class="bud-top"><b>${esc(c.name)}</b><span class="bud-left is-none">No budget</span></div>
      <div class="bud-sub">${fmtMoney(spent)} spent</div>
    </li>`;
  }
  const left = budget - spent;
  const pct = budget > 0 ? Math.max(0, Math.min(100, (spent / budget) * 100)) : spent > 0 ? 100 : 0;
  const over = left < 0;
  return `<li class="bud${over ? ' is-over' : ''}">
    <div class="bud-top"><b>${esc(c.name)}</b><span class="bud-left">${over ? `${fmtMoney(-left)} over` : `${fmtMoney(left)} left`}</span></div>
    <div class="bud-bar" role="img" aria-label="${esc(`${Math.round((spent / (budget || 1)) * 100)}% used`)}"><span style="width:${pct.toFixed(1)}%"></span></div>
    <div class="bud-sub">${fmtMoney(spent)} of ${fmtMoney(budget)}</div>
  </li>`;
}

export function budgetBlock(ctx) {
  const current = ctx.today.slice(0, 7);
  month = budgetMonthShown(month, current, lastNow);
  lastNow = current;
  const list = cats();
  const s = monthSummary(live('transactions'), list, month, liveAccountIds());
  const rows = list.filter((c) => c.kind === 'spend')
    .map((c) => ({ c, budget: budgetFor(c, month), spent: s.byCat[c.id] || 0 }))
    .filter((r) => r.budget != null || r.spent !== 0);
  const budgeted = rows.reduce((n, r) => n + (r.budget || 0), 0);
  const anyBudget = rows.some((r) => r.budget != null);
  const waiting = unsorted().length;
  const aside = setAsideNow(ctx.today);
  return `<section class="block first budget" aria-labelledby="h-budget">
    <div class="block-head">
      <h2 id="h-budget">Budget</h2>
      <div class="month-nav">
        <button class="btn icon ghost" data-action="budget-month" data-to="${prevMonth(month)}" aria-label="Previous month">${icon('left')}</button>
        <span class="month-name">${monthName(month)}</span>
        <button class="btn icon ghost" data-action="budget-month" data-to="${nextMonth(month)}" aria-label="Next month" ${month >= current ? 'disabled' : ''}>${icon('right')}</button>
      </div>
    </div>
    <dl class="bud-totals">
      <div><dt>Income</dt><dd>${fmtMoney(s.income)}</dd></div>
      <div><dt>Spent</dt><dd>${fmtMoney(s.spent)}</dd></div>
      ${anyBudget ? `<div><dt>Budgeted</dt><dd>${fmtMoney(budgeted)}</dd></div>` : ''}
      ${month === current && aside ? `<div><dt>Set aside</dt><dd>${fmtMoney(aside)}</dd></div>` : ''}
    </dl>
    ${month === current ? moneyLine(ctx) : ''}
    ${waiting ? `<div class="bud-notice">
        <span>${plural(waiting, 'transaction')} ${waiting === 1 ? "isn't" : "aren't"} sorted yet${s.unsorted ? `, ${s.unsorted.toLocaleString('en-US')} of ${s.unsorted === 1 ? 'it' : 'them'} this month` : ''}.</span>
        <button class="btn small primary" data-action="budget-sort">Sort them</button>
      </div>` : ''}
    ${rows.length
      ? `<ul class="bud-list">${rows.map((r) => budgetRow(r.c, r.budget, r.spent)).join('')}</ul>`
      : `<p class="empty-line">${anyBudget ? 'Nothing spent yet this month.' : 'No budgets yet. Give each category a monthly amount, and Bearings shows what\'s left.'}</p>`}
    <button class="btn small" data-action="budget-edit">${anyBudget ? 'Change budgets' : 'Set budgets'}</button>
  </section>`;
}

onAction('budget-month', (el) => {
  month = el.dataset.to;
  rerender();
});

/* ---------- Setting budgets and categories ---------- */

function editDialog() {
  const list = cats();
  const last = prevMonth(month);
  const s = monthSummary(live('transactions'), list, last, liveAccountIds());
  const removed = new Set();
  const aside = setAsideNow(todayKey());
  let added = 0;

  const row = (c) => {
    const spend = c.kind === 'spend';
    const lastAmt = s.byCat[c.id] || 0;
    const b = spend ? budgetFor(c, month) : null;
    return `<div class="bud-row" data-id="${esc(c.id)}" data-kind="${esc(c.kind)}">
      <input name="name" value="${esc(c.name)}" maxlength="40" aria-label="Category name" autocomplete="off">
      ${spend
        ? `<input name="amount" class="money-input" inputmode="decimal" value="${esc(amountValue(b))}" placeholder="No budget" aria-label="${esc(`${c.name} budget a month`)}" autocomplete="off">`
        : `<span class="bud-kind">${c.kind === 'income' ? 'Income' : 'Not counted'}</span>`}
      <span class="bud-last">${c.kind === 'transfer' ? '' : lastAmt ? `${fmtMoney(lastAmt)} last month` : ''}</span>
      ${isFixed(c.id) ? '<span></span>' : `<button type="button" class="btn icon ghost" data-role="remove" aria-label="${esc(`Delete ${c.name}`)}">${icon('x')}</button>`}
    </div>`;
  };

  const d = openDialog(`<form class="editor bud-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">Budgets from ${monthName(month)} on</h2>${closeButton}</header>
    <p class="hint">A monthly amount for each spending category. A change applies from ${monthName(month)} on; earlier months keep theirs. Leave one empty for no budget.</p>
    <div class="bud-rows">${list.map(row).join('')}</div>
    <div class="bud-add">
      <input name="newName" placeholder="New category" maxlength="40" aria-label="New category's name" autocomplete="off">
      <select name="newKind" aria-label="New category's kind"><option value="spend">Spending</option><option value="income">Income</option></select>
      <button type="button" class="btn small" data-role="add">${icon('plus')}Add</button>
    </div>
    <p class="bud-sum" aria-live="polite"></p>
    <p class="hint">Deleting a category leaves its transactions unsorted, to sort again.</p>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">Save</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);

  const sum = () => {
    let total = 0;
    form.querySelectorAll('.bud-row[data-kind="spend"]:not([hidden]) input[name="amount"]').forEach((i) => {
      const v = parseMoney(i.value);
      if (v) total += Math.abs(v);
    });
    const all = total + aside;
    form.querySelector('.bud-sum').textContent = `${fmtMoney(total)} a month in budgets${aside ? `, plus ${fmtMoney(aside)} to set aside this month` : ''}${s.income ? `. Income last month: ${fmtMoney(s.income)}` : ''}${s.income && all > s.income ? `, ${fmtMoney(all - s.income)} less than this` : ''}.`;
  };
  form.addEventListener('input', sum);
  form.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-role="remove"]');
    if (rm) {
      const r = rm.closest('.bud-row');
      if (!r.dataset.id.startsWith('new-')) removed.add(r.dataset.id);
      r.hidden = true;
      sum();
    }
  });
  form.querySelector('[data-role="add"]').addEventListener('click', () => {
    const name = form.elements.newName.value.trim();
    if (!name) return showError(form, 'Type a name for the new category.');
    showError(form, '');
    const kind = form.elements.newKind.value;
    form.querySelector('.bud-rows').insertAdjacentHTML('beforeend', row({ id: `new-${++added}`, name, kind, budgets: {} }));
    form.elements.newName.value = '';
    form.querySelector('.bud-rows .bud-row:last-child input[name="amount"]')?.focus();
    sum();
  });
  sum();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const records = [];
    let order = 0;
    for (const r of form.querySelectorAll('.bud-row')) {
      const id = r.dataset.id;
      if (r.hidden) continue;
      const name = r.querySelector('input[name="name"]').value.trim();
      if (!name) return showError(form, 'Every category needs a name.');
      const amountInput = r.querySelector('input[name="amount"]');
      let amount = null;
      if (amountInput && amountInput.value.trim()) {
        amount = parseMoney(amountInput.value);
        if (amount == null) return showError(form, `The budget for ${name} isn't an amount. Type it like 400.`);
        amount = Math.abs(amount);
      }
      const isNew = id.startsWith('new-');
      const c = isNew ? { id: uid(), name, kind: r.dataset.kind, budgets: {} } : list.find((x) => x.id === id);
      const budgets = { ...(c.budgets || {}) };
      if (c.kind === 'spend' && (isNew ? amount != null : budgetFor(c, month) !== amount)) {
        budgets[month] = amount;
        // From this month on, so a later month's amount (like one put back after a
        // one-month move) gives way to it.
        for (const k of Object.keys(budgets)) if (k > month) delete budgets[k];
      }
      const next = { id: c.id, name, kind: c.kind, order, budgets };
      order++;
      const same = !isNew && c.name === name && c.order === next.order && JSON.stringify(c.budgets || {}) === JSON.stringify(budgets);
      if (!same) records.push({ ...(state.moneyCats.find((x) => x.id === c.id) || {}), ...next });
    }
    for (const id of removed) {
      const c = list.find((x) => x.id === id);
      records.push({ ...(state.moneyCats.find((x) => x.id === id) || {}), id, name: c.name, kind: c.kind, budgets: c.budgets || {}, deleted: true });
    }
    await withUndo(async () => {
      if (records.length) await saveMany('moneyCats', records);
      closeDialog();
      return records.length ? 'Budgets saved' : 'Nothing changed';
    });
  });
}

onAction('budget-edit', () => editDialog());

/* ---------- Sorting what's waiting ---------- */

const SORT_PAGE = 60;

function sortDialog() {
  const d = openDialog(`<form class="editor sort-editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">Sort transactions</h2>${closeButton}</header>
    <p class="hint">Pick a category for one, and others from the same place are sorted the same way. You can change any of them later by tapping it.</p>
    <p class="sort-status" aria-live="polite"></p>
    <div class="sort-rows"></div>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn primary" data-role="close">Done</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  const today = todayKey();
  const draw = () => {
    const list = unsorted();
    form.querySelector('.sort-rows').innerHTML = list.length
      ? `${list.slice(0, SORT_PAGE).map((t) => {
          const a = account(t.accountId);
          return `<div class="sort-row">
            <div class="sort-what"><b>${esc(t.description || 'No description')}</b><span>${shortDate(t.date, today)}${a ? ` · ${esc(a.name)}` : ''}</span></div>
            <span class="txn-amt${t.amount > 0 ? ' is-in' : ''}">${fmtSigned(t.amount)}</span>
            <select data-id="${esc(t.id)}" aria-label="${esc(`Category for ${t.description || 'this transaction'}`)}">${catOptions(null, { none: 'Pick a category' })}</select>
          </div>`;
        }).join('')}${list.length > SORT_PAGE ? `<p class="hint">And ${(list.length - SORT_PAGE).toLocaleString('en-US')} more after these.</p>` : ''}`
      : '<p class="empty-line">Everything is sorted.</p>';
    if (form.isConnected) markClean(); // each choice is saved as it's made
  };
  form.addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-id]');
    if (!sel || !sel.value) return;
    const t = state.transactions.find((x) => x.id === sel.dataset.id);
    if (!t) return;
    const before = unsorted().length;
    const categoryId = sel.value;
    const status = form.querySelector('.sort-status');
    status.textContent = '';
    await withUndo(async () => {
      const other = categoryId === TRANSFER ? guessOtherAccount(t.description, live('accounts'), t.accountId) : null;
      await setCategory(t, categoryId, { otherAccountId: other });
      const more = before - unsorted().length - 1;
      const name = catById(categoryId)?.name || '';
      const msg = `Sorted into ${name}${more > 0 ? `, and ${more.toLocaleString('en-US')} more like it` : ''}`;
      status.textContent = `${msg}.`;
      return msg;
    }).finally(draw); // if it didn't save, the row goes back to unsorted
  });
  draw();
}

onAction('budget-sort', () => sortDialog());

export { INCOME, TRANSFER };
