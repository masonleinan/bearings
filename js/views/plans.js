// Money's bills, planned expenses and savings goals, and the reminder tasks for bills and
// planned expenses that come up on Today a few days before they're due.

import { state, save, saveMany, live, stableId, getStatus, recordingNow, damagedKeys, behind, onTopOf } from '../store.js';
import {
  LEAD_DAYS, billKey, billCycle, findBills, plannedFor, plannedMonthly, plannedMonths, goalShares, goalSaved,
  goalMonthly, reminders, monthIndex, monthKey, paidByReminder, monthStartBalance, reminderChanges, billFromAfterEdit,
} from '../plans.js';
import { currentBalance } from '../budget.js';
import { fmtMoney, parseMoney } from '../money.js';
import { esc, onAction, openDialog, markClean } from '../ui.js';
import { icon } from '../icons.js';
import { withUndo } from '../undo.js';
import { todayKey, diffDays, dayWord, MONTH_SHORT } from '../dates.js';
import { plural, account, shortDate, amountValue, closeButton, wireClose, showError, wireDelete } from './money-bits.js';

const plansOf = (kind) => live('moneyPlans').filter((p) => p.kind === kind);
const findPlan = (id) => state.moneyPlans.find((p) => p.id === id && !p.deleted) || null;
const taskFor = (key) => state.tasks.find((t) => t.reminderKey === key && !t.deleted) || null;
const monthWord = (key, today) => `${MONTH_SHORT[Number(key.slice(5, 7)) - 1]}${key.slice(0, 4) === today.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`}`;

function balanceOf(accountId) {
  const a = account(accountId);
  const b = a ? currentBalance(a, state.transactions) : null;
  return b ? b.amount : null;
}

// What the account held when the month began, so a goal's monthly share holds steady while
// you move money in.
const startOf = (accountId, today) => monthStartBalance(balanceOf(accountId), accountId, state.transactions, today.slice(0, 7));

function cycleOf(b, today) {
  const prefix = `bill|${b.id}|`;
  const doneDates = new Set(state.tasks.filter((t) => !t.deleted && t.doneAt && t.reminderKey?.startsWith(prefix))
    .map((t) => t.reminderKey.slice(prefix.length)));
  return billCycle(b, state.transactions, doneDates, today);
}

const plannedPaid = (p) => !!(p.doneAt || taskFor(`plan|${p.id}`)?.doneAt);

/* ---------- How often ---------- */

const OFTEN = [
  ['month-1', 'Every month', 'a month'],
  ['month-2', 'Every 2 months', 'every 2 months'],
  ['month-3', 'Every 3 months', 'every 3 months'],
  ['month-6', 'Every 6 months', 'every 6 months'],
  ['year-1', 'Every year', 'a year'],
  ['week-1', 'Every week', 'a week'],
  ['week-2', 'Every 2 weeks', 'every 2 weeks'],
];
const oftenValue = (r) => `${r.unit}-${r.every || 1}`;
const oftenWord = (r) => OFTEN.find((o) => o[0] === oftenValue(r))?.[2] || '';

/* ---------- Keeping reminders in step ---------- */

let timer = null;
let running = false;

// Called after each redraw. A moment later, adds the reminder tasks that are due to come up,
// checks off the ones a bank file shows were paid, and takes away the ones no longer needed.
export function keepUp() {
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    if (getStatus() !== 'open' || behind()) return;
    if (damagedKeys().length) return; // a bill that can't be opened isn't a deleted one
    if (running || recordingNow()) {
      keepUp();
      return;
    }
    running = true;
    try {
      await upkeep();
    } catch (err) {
      console.warn('Bearings: reminders', err);
    } finally {
      running = false;
    }
  }, 500);
}

async function upkeep() {
  const anyPlans = state.moneyPlans.some((p) => !p.deleted && (p.kind === 'bill' || p.kind === 'planned'));
  if (!anyPlans && !state.tasks.some((t) => t.reminderKey && !t.deleted && !t.doneAt)) return;
  // First, so the reminders below see it: a "Pay X" checked off on Today pays the expense.
  const settled = paidByReminder(state.moneyPlans, state.tasks);
  if (settled.length) await saveMany('moneyPlans', settled, { background: true });
  const today = todayKey();
  const { want, paid } = reminders(state.moneyPlans, state.transactions, state.tasks, today);
  const billsCat = live('categories').find((c) => /^bills$/i.test(c.name));
  const { recs, missing } = reminderChanges(want, paid, state.tasks);
  for (const w of missing) {
    // The same id on every device, so two devices never add it twice.
    const id = await stableId('task', w.key);
    if (state.tasks.some((t) => t.id === id)) continue;
    recs.push({
      id, title: w.title, categoryId: billsCat?.id ?? null, minutes: 10, days: [], window: null,
      deadline: { date: w.due, min: null }, untilDone: true, timeSensitive: false, scheduled: null, doneAt: null,
      repeat: null, on: today, reminderKey: w.key,
    });
  }
  if (recs.length) await saveMany('tasks', recs, { background: true });
}

/* ---------- Bills ---------- */

function billRow(b, today) {
  const c = cycleOf(b, today);
  const soon = c.next && diffDays(today, c.next) <= LEAD_DAYS;
  const paidOn = c.lastPaid ? c.lastPaid.paid?.date || c.lastPaid.date : null;
  let status;
  if (c.late) status = `Due ${shortDate(c.next, today)}, not paid yet`;
  else if (soon) status = `Due ${dayWord(c.next, today)}`;
  else if (paidOn && c.next) status = `Paid ${shortDate(paidOn, today)}, next due ${shortDate(c.next, today)}`;
  else if (c.next) status = `Due ${shortDate(c.next, today)}`;
  else status = 'No more due dates';
  const mark = c.next && (c.late || soon)
    ? ` <button class="link" data-action="bill-paid" data-id="${esc(b.id)}" data-date="${c.next}">Mark paid</button>`
    : '';
  return `<li class="acct bill${c.late ? ' is-late' : ''}">
    <div class="acct-main"><b>${esc(b.name)}</b><span class="acct-sub">${status}${mark}</span></div>
    <div class="acct-bal"><span class="acct-amt">${b.varies ? 'About ' : ''}${fmtMoney(b.amount)}</span><span class="acct-asof">${oftenWord(b.repeat)}</span></div>
    <button class="btn ghost small" data-action="bill-edit" data-id="${esc(b.id)}" aria-label="${esc(`Edit ${b.name}`)}">Edit</button>
  </li>`;
}

export function billsBlock(ctx) {
  const today = ctx.today;
  const month = today.slice(0, 7);
  const bills = plansOf('bill');
  const found = findBills(state.transactions, live('accounts'), state.moneyPlans, today);
  let due = 0;
  let paid = 0;
  const rows = bills.map((b) => {
    const c = cycleOf(b, today);
    for (const o of c.occ) {
      if (o.date.slice(0, 7) !== month) continue;
      const amt = o.paid ? -o.paid.amount : b.amount;
      due += amt;
      if (o.paid || o.byHand) paid += amt;
    }
    return { b, next: c.next || '9999' };
  }).sort((x, y) => (x.next < y.next ? -1 : x.next > y.next ? 1 : 0));
  return `<section class="block" aria-labelledby="h-bills">
    <div class="block-head">
      <h2 id="h-bills">Bills</h2>
      <button class="btn small" data-action="bill-add">${icon('plus')}Add a bill</button>
    </div>
    ${found.length ? `<div class="bud-notice">
        <span>${found.length === 1 ? 'A charge repeats' : `${found.length} charges repeat`} each month, like a bill.</span>
        <button class="btn small primary" data-action="bill-found">Look at ${found.length === 1 ? 'it' : 'them'}</button>
      </div>` : ''}
    ${rows.length
      ? `${due ? `<p class="bud-sub">${fmtMoney(due)} in bills this month, ${paid ? `${fmtMoney(paid)} paid so far` : 'none paid yet'}.</p>` : ''}
        <ul class="acct-list">${rows.map((r) => billRow(r.b, today)).join('')}</ul>`
      : `<p class="empty-line">No bills yet. Add the ones you pay regularly: Bearings puts a task on Today a few days before each is due, and checks it off when the payment shows in a bank file.</p>`}
  </section>`;
}

onAction('bill-add', () => billDialog(null));
onAction('bill-edit', (el) => {
  const b = findPlan(el.dataset.id);
  if (b) billDialog(b);
});

onAction('bill-paid', async (el) => {
  const b = findPlan(el.dataset.id);
  if (!b) return;
  const key = `bill|${b.id}|${el.dataset.date}`;
  await withUndo(async () => {
    const t = state.tasks.find((x) => x.reminderKey === key);
    if (t) {
      await save('tasks', { ...t, deleted: false, doneAt: Date.now() });
    } else {
      await save('tasks', {
        id: await stableId('task', key), title: `Pay ${b.name}`, categoryId: live('categories').find((c) => /^bills$/i.test(c.name))?.id ?? null,
        minutes: 10, days: [], window: null, deadline: { date: el.dataset.date, min: null }, untilDone: true, timeSensitive: false,
        scheduled: null, doneAt: Date.now(), repeat: null, on: todayKey(), reminderKey: key,
      });
    }
    return `Marked ${b.name} paid`;
  });
});

function billDialog(b) {
  const today = todayKey();
  const next = b ? cycleOf(b, today).next || b.from : '';
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${b ? 'Edit bill' : 'Add a bill'}</h2>${closeButton}</header>
    <label class="field"><span class="label">Name</span>
      <input name="name" class="title-input" value="${esc(b?.name || '')}" placeholder="Phone" maxlength="60" autocomplete="off"></label>
    <div class="field"><span class="label">Amount</span>
      <div class="opt">
        <input name="amount" class="money-input" inputmode="decimal" value="${esc(amountValue(b?.amount))}" placeholder="0.00" aria-label="Amount" autocomplete="off">
        <label class="opt"><input type="checkbox" name="varies" ${b?.varies ? 'checked' : ''}><span>It changes each time</span></label>
      </div></div>
    <label class="field field-inline"><span class="label">Next due</span><input type="date" name="due" value="${esc(next)}"></label>
    <label class="field field-inline"><span class="label">How often</span>
      <select name="often">${OFTEN.map((o) => `<option value="${o[0]}" ${b && oftenValue(b.repeat) === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></label>
    <label class="field"><span class="label">On your bank statement as</span>
      <input name="key" value="${esc(b?.key || '')}" placeholder="verizon wireless" maxlength="80" autocomplete="off"></label>
    <p class="hint">A payment whose description starts with these words marks it paid. Leave it empty to mark it paid yourself.</p>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${b ? '<button type="button" class="btn ghost danger" data-role="delete">Delete bill</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${b ? 'Save' : 'Add bill'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return showError(form, 'Give the bill a name.');
    const cents = parseMoney(f.amount.value);
    if (cents == null || cents === 0) return showError(form, f.varies.checked ? 'Type about what it usually is, like 80.' : 'Type the amount, like 45.99.');
    if (!f.due.value) return showError(form, 'Pick the date it\'s next due.');
    const [unit, every] = f.often.value.split('-');
    const record = {
      ...(b || { kind: 'bill' }),
      name,
      amount: Math.abs(cents),
      varies: f.varies.checked,
      repeat: { unit, every: Number(every), until: null },
      from: billFromAfterEdit(b, f.due.value, next, !!b && oftenValue(b.repeat) === f.often.value),
      key: billKey(f.key.value),
    };
    await withUndo(async (close) => {
      await save('moneyPlans', onTopOf('moneyPlans', b, record));
      close();
      return b ? 'Bill saved' : `Added ${name}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('moneyPlans', onTopOf('moneyPlans', b, { ...b, deleted: true }));
      close();
      return `Deleted ${b.name}`;
    });
  });
  if (!b) f.name.focus();
}

// Charges that repeat like bills: add each as a bill, or say it isn't one.
function foundDialog() {
  const today = todayKey();
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">Charges that look like bills</h2>${closeButton}</header>
    <p class="hint">These came from the same place about a month apart. Add the ones that are bills, and Bearings reminds you before each is due.</p>
    <p class="sort-status" aria-live="polite"></p>
    <div class="found-rows"></div>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn primary" data-role="close">Done</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  wireClose(d);
  let list = [];
  const draw = () => {
    // Names typed on the other rows stay, and still count as not saved.
    const typed = new Map([...form.querySelectorAll('.found-row input')].map((el, i) => [list[i].key, el.value]).filter(([, v], i) => v !== list[i].name));
    list = findBills(state.transactions, live('accounts'), state.moneyPlans, today);
    form.querySelector('.found-rows').innerHTML = list.length
      ? list.map((s, i) => `<div class="found-row" data-i="${i}">
          <input name="name" value="${esc(s.name)}" maxlength="60" aria-label="Bill name" autocomplete="off">
          <span class="found-what">${s.varies ? 'About ' : ''}${fmtMoney(s.amount)} a month, ${plural(s.count, 'time')}, last ${shortDate(s.last, today)}.<br>Next one around ${shortDate(s.next, today)}.</span>
          <div class="found-acts">
            <button type="button" class="btn small primary" data-role="add">Add bill</button>
            <button type="button" class="btn small ghost" data-role="not">Not a bill</button>
          </div>
        </div>`).join('')
      : '<p class="empty-line">Nothing left to look at.</p>';
    if (!form.isConnected) return;
    markClean();
    form.querySelectorAll('.found-row input').forEach((el, i) => { if (typed.has(list[i].key)) el.value = typed.get(list[i].key); });
  };
  form.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-role="add"], [data-role="not"]');
    if (!btn) return;
    const row = btn.closest('.found-row');
    const s = list[Number(row.dataset.i)];
    if (!s) return;
    const name = row.querySelector('input[name="name"]').value.trim() || s.name;
    form.querySelector('.sort-status').textContent = '';
    await withUndo(async () => {
      let msg;
      if (btn.dataset.role === 'add') {
        await save('moneyPlans', {
          id: await stableId('bill', s.key), kind: 'bill', name, amount: s.amount, varies: s.varies,
          repeat: { unit: 'month', every: 1, until: null }, from: s.last, key: s.key, deleted: false,
        });
        msg = `Added ${name} as a bill`;
      } else {
        await save('moneyPlans', { id: await stableId('notbill', s.key), kind: 'notBill', key: s.key, deleted: false });
        msg = `${name} won't be suggested again`;
      }
      form.querySelector('.sort-status').textContent = `${msg}.`;
      return msg;
    });
    draw();
  });
  draw();
}

onAction('bill-found', () => foundDialog());

/* ---------- Planned expenses and savings goals ---------- */

function plannedRow(p, today) {
  const paid = plannedPaid(p);
  const late = !paid && p.date < today;
  const monthly = plannedFor(p, today.slice(0, 7));
  let status;
  if (paid) status = 'Paid';
  else if (late) status = `Was due ${shortDate(p.date, today)}`;
  else status = `Due ${shortDate(p.date, today)}`;
  if (!paid && p.weekly) status += `, ${fmtMoney(p.weekly)} a week to set aside`;
  else if (!paid && monthly) status += plannedMonths(p) === 1 ? `, set aside ${fmtMoney(monthly)} this month` : `, ${fmtMoney(monthly)} a month to set aside`;
  const mark = !paid && diffDays(today, p.date) <= LEAD_DAYS
    ? ` <button class="link" data-action="plan-paid" data-id="${esc(p.id)}">Mark paid</button>`
    : '';
  return `<li class="acct${late ? ' is-late' : ''}">
    <div class="acct-main"><b>${esc(p.name)}</b><span class="acct-sub">${status}${mark}</span></div>
    <div class="acct-bal"><span class="acct-amt">${fmtMoney(p.amount)}</span></div>
    <button class="btn ghost small" data-action="plan-edit" data-id="${esc(p.id)}" aria-label="${esc(`Edit ${p.name}`)}">Edit</button>
  </li>`;
}

function goalRow(g, saved, monthly, today) {
  const a = account(g.accountId);
  const pct = saved == null ? 0 : Math.max(0, Math.min(100, (saved / (g.target || 1)) * 100));
  const reached = saved != null && saved >= g.target;
  const sub = [a ? `In ${esc(a.name)}` : 'Its account was deleted'];
  if (saved == null && a) sub.push('no balance yet');
  if (reached) sub.push('Reached');
  else if (g.by && monthly) sub.push(`${fmtMoney(monthly)} a month to reach it by ${monthWord(g.by, today)}`);
  return `<li class="bud goal${reached ? ' is-reached' : ''}">
    <div class="bud-top"><b>${esc(g.name)}</b><span class="bud-left">${fmtMoney(saved || 0)} of ${fmtMoney(g.target)}</span></div>
    <div class="bud-bar" role="img" aria-label="${esc(`${Math.round(pct)}% saved`)}"><span style="width:${pct.toFixed(1)}%"></span></div>
    <div class="goal-foot"><span class="bud-sub">${sub.join(', ')}</span>
      <button class="btn ghost small" data-action="goal-edit" data-id="${esc(g.id)}" aria-label="${esc(`Edit ${g.name}`)}">Edit</button></div>
  </li>`;
}

export function savingBlock(ctx) {
  const today = ctx.today;
  const month = today.slice(0, 7);
  // Paid ones drop off once their date has passed.
  const planned = plansOf('planned').filter((p) => !(plannedPaid(p) && p.date < today))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const goals = plansOf('goal');
  const shares = goalShares(goals);
  const goalInfo = goals.map((g) => {
    const saved = goalSaved(balanceOf(g.accountId), shares.get(g.id) || 0);
    return { g, saved, monthly: goalMonthly(g, goalSaved(startOf(g.accountId, today), shares.get(g.id) || 0), today) };
  });
  const total = planned.reduce((n, p) => n + plannedFor(p, month), 0) + goalInfo.reduce((n, x) => n + (x.monthly || 0), 0);
  return `<section class="block" aria-labelledby="h-saving">
    <div class="block-head">
      <h2 id="h-saving">Saving up</h2>
      <div class="head-actions">
        <button class="btn small" data-action="plan-add">${icon('plus')}Plan an expense</button>
        <button class="btn small" data-action="goal-add">${icon('plus')}Add a goal</button>
      </div>
    </div>
    ${planned.length || goals.length
      ? `${total ? `<p class="bud-sub">${fmtMoney(total)} to set aside this month for these.</p>` : ''}
        ${planned.length ? `<h3 class="sub-head">Planned expenses</h3><ul class="acct-list">${planned.map((p) => plannedRow(p, today)).join('')}</ul>` : ''}
        ${goals.length ? `<h3 class="sub-head">Savings goals</h3><ul class="bud-list goals">${goalInfo.map((x) => goalRow(x.g, x.saved, x.monthly, today)).join('')}</ul>` : ''}`
      : `<p class="empty-line">Plan a one-time cost you know is coming, like car registration or gifts, and Bearings works out what to set aside each month. Or add a savings goal, tracked by a savings account's balance.</p>`}
  </section>`;
}

onAction('plan-add', () => plannedDialog(null));
onAction('plan-edit', (el) => {
  const p = findPlan(el.dataset.id);
  if (p) plannedDialog(p);
});

async function setPlannedPaid(p, paid) {
  const t = taskFor(`plan|${p.id}`);
  await save('moneyPlans', { ...p, doneAt: paid ? Date.now() : null, paidByTask: false });
  if (t && !paid && t.doneAt) await save('tasks', { ...t, doneAt: null, autoChecked: false });
  if (t && paid && !t.doneAt) await save('tasks', { ...t, doneAt: Date.now(), autoChecked: true });
}

onAction('plan-paid', async (el) => {
  const p = findPlan(el.dataset.id);
  if (!p) return;
  await withUndo(async () => {
    await setPlannedPaid(p, true);
    return `Marked ${p.name} paid`;
  });
});

function plannedDialog(p) {
  const today = todayKey();
  const from = p?.from || today.slice(0, 7);
  const paid = p ? plannedPaid(p) : false;
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${p ? 'Edit planned expense' : 'Plan an expense'}</h2>${closeButton}</header>
    <label class="field"><span class="label">What it's for</span>
      <input name="name" class="title-input" value="${esc(p?.name || '')}" placeholder="Car registration" maxlength="60" autocomplete="off"></label>
    <label class="field field-inline"><span class="label">Amount</span>
      <input name="amount" class="money-input" inputmode="decimal" value="${esc(amountValue(p?.amount))}" placeholder="0.00" autocomplete="off"></label>
    <label class="field field-inline"><span class="label">Due</span><input type="date" name="date" value="${esc(p?.date || '')}"></label>
    <p class="bud-sum plan-math" aria-live="polite"></p>
    <p class="hint">Bearings puts a task on Today a few days before it's due.</p>
    ${p ? `<label class="opt"><input type="checkbox" name="paid" ${paid ? 'checked' : ''}><span>Paid</span></label>` : ''}
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${p ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${p ? 'Save' : 'Add'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  const math = () => {
    const cents = parseMoney(f.amount.value);
    const out = form.querySelector('.plan-math');
    if (!cents || !f.date.value) {
      out.textContent = '';
      return;
    }
    if (p?.weekly) {
      out.textContent = `${fmtMoney(p.weekly)} a week, from ${shortDate(p.start, today)}.`;
      return;
    }
    const draft = { amount: Math.abs(cents), date: f.date.value, from };
    const n = plannedMonths(draft);
    out.textContent = f.date.value < today
      ? 'That date has passed.'
      : `${fmtMoney(plannedMonthly(draft))} a month${n === 1 ? ` in ${monthWord(from, today)}` : ` for ${n} months, ${monthWord(from, today)} through ${monthWord(addMonths(from, n - 1), today)}`}.`;
  };
  form.addEventListener('input', math);
  math();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return showError(form, 'Say what it\'s for.');
    const cents = parseMoney(f.amount.value);
    if (cents == null || cents === 0) return showError(form, 'Type the amount, like 120.');
    if (!f.date.value) return showError(form, 'Pick the date it\'s due.');
    await withUndo(async (close) => {
      const saved = await save('moneyPlans', onTopOf('moneyPlans', p, { ...(p || { kind: 'planned', doneAt: null }), name, amount: Math.abs(cents), date: f.date.value, from }));
      if (p && f.paid.checked !== paid) await setPlannedPaid(saved, f.paid.checked);
      close();
      return p ? 'Saved' : `Planned ${name}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('moneyPlans', onTopOf('moneyPlans', p, { ...p, deleted: true }));
      close();
      return `Deleted ${p.name}`;
    });
  });
  if (!p) f.name.focus();
}

const addMonths = (month, n) => monthKey(monthIndex(month) + n);

onAction('goal-add', () => goalDialog(null));
onAction('goal-edit', (el) => {
  const g = findPlan(el.dataset.id);
  if (g) goalDialog(g);
});

function goalDialog(g) {
  const today = todayKey();
  const accounts = live('accounts');
  const firstSavings = accounts.find((a) => a.kind === 'savings') || accounts[0];
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${g ? 'Edit goal' : 'Add a savings goal'}</h2>${closeButton}</header>
    <label class="field"><span class="label">What it's for</span>
      <input name="name" class="title-input" value="${esc(g?.name || '')}" placeholder="Emergency fund" maxlength="60" autocomplete="off"></label>
    <label class="field field-inline"><span class="label">Target</span>
      <input name="target" class="money-input" inputmode="decimal" value="${esc(amountValue(g?.target))}" placeholder="1000" autocomplete="off"></label>
    <label class="field field-inline"><span class="label">Saved in</span>
      <select name="account">${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === (g?.accountId || firstSavings?.id) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    <p class="hint">The account's balance is what's saved, so moving money there is saving toward it.</p>
    <div class="field field-inline" data-show="share"><span class="label">Its share</span>
      <span class="opt"><input name="share" class="money-input" inputmode="numeric" value="${esc(g?.share)}" placeholder="Even split" aria-label="Its share of the account, in percent" autocomplete="off"><span>% of the balance</span></span></div>
    <p class="hint" data-show="share">Another goal is saved in this account too. Leave the share empty to split it evenly.</p>
    <label class="field field-inline"><span class="label">Reach it by</span><input type="date" name="by" value="${esc(g?.by || '')}"></label>
    <p class="bud-sum goal-math" aria-live="polite"></p>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${g ? '<button type="button" class="btn ghost danger" data-role="delete">Delete goal</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${g ? 'Save' : 'Add goal'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  const readShare = () => {
    const v = f.share.value.trim().replace('%', '');
    if (!v) return { share: null };
    const n = Number(v);
    return Number.isFinite(n) && n > 0 && n <= 100 ? { share: Math.round(n) } : { error: 'The share is a percent from 1 to 100.' };
  };
  const draft = () => {
    const cents = parseMoney(f.target.value);
    return { id: g?.id || 'draft', kind: 'goal', target: cents ? Math.abs(cents) : 0, accountId: f.account.value, share: readShare().share ?? null, by: f.by.value || null };
  };
  const refresh = () => {
    const others = plansOf('goal').filter((x) => x.id !== g?.id && x.accountId === f.account.value);
    form.querySelectorAll('[data-show="share"]').forEach((el) => { el.hidden = !others.length; });
    const x = draft();
    const shares = goalShares([...others, x]);
    const saved = goalSaved(balanceOf(x.accountId), shares.get(x.id) || 0);
    const out = form.querySelector('.goal-math');
    if (!x.target) {
      out.textContent = '';
      return;
    }
    const parts = [saved == null ? 'That account has no balance yet.' : `${fmtMoney(saved)} saved so far.`];
    const monthly = goalMonthly(x, goalSaved(startOf(x.accountId, today), shares.get(x.id) || 0), today);
    if (saved != null && saved >= x.target) parts.push('That reaches it already.');
    else if (x.by && x.by < today) parts.push('That date has passed.');
    else if (monthly) parts.push(`${fmtMoney(monthly)} a month reaches it by ${monthWord(x.by, today)}.`);
    out.textContent = parts.join(' ');
  };
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  refresh();
  if (!accounts.length) showError(form, 'Add an account first: a goal is tracked by an account\'s balance.');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!accounts.length) return showError(form, 'Add an account first: a goal is tracked by an account\'s balance.');
    const name = f.name.value.trim();
    if (!name) return showError(form, 'Say what it\'s for.');
    const cents = parseMoney(f.target.value);
    if (cents == null || cents === 0) return showError(form, 'Type the target, like 1000.');
    const sh = form.querySelector('[data-show="share"]').hidden ? { share: g?.share ?? null } : readShare();
    if (sh.error) return showError(form, sh.error);
    await withUndo(async (close) => {
      await save('moneyPlans', onTopOf('moneyPlans', g, {
        ...(g || { kind: 'goal' }), name, target: Math.abs(cents), accountId: f.account.value, share: sh.share, by: f.by.value || null,
      }));
      close();
      return g ? 'Goal saved' : `Added ${name}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('moneyPlans', onTopOf('moneyPlans', g, { ...g, deleted: true }));
      close();
      return `Deleted ${g.name}`;
    });
  });
  if (!g) f.name.focus();
}

