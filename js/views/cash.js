// Cash on the Money screen, and the "Tips from your shift?" question on Today.

import { state, save, live, stableId } from '../store.js';
import { CASH_SPENT, TIPS, currentBalance } from '../budget.js';
import { cashAccounts, tipAccounts, countResult, tipsToAsk, tipsSummary } from '../cash.js';
import { fmtMoney, fmtSigned, parseMoney } from '../money.js';
import { esc, onAction, openDialog, closeDialog } from '../ui.js';
import { withUndo } from '../undo.js';
import { todayKey, nowMinutes, fmtRangeShort, dayWord, toKey } from '../dates.js';
import { catOptions, sortAll } from './budget.js';
import { plural, account, shortDate, amountValue, closeButton, wireClose, showError } from './money-bits.js';

const cashList = () => cashAccounts(state.accounts);
const tipList = () => tipAccounts(state.accounts);
const balanceOf = (a) => currentBalance(a, state.transactions);

/* ---------- On the Money screen ---------- */

function cashRow(a, today) {
  const bal = balanceOf(a);
  const counted = a.countedAt ? `counted ${shortDate(a.countedAt, today)}` : 'not counted yet';
  return `<li class="acct">
    <div class="acct-main"><b>${esc(a.name)}</b><span class="acct-sub">${counted}</span></div>
    <div class="acct-bal">${bal ? `<span class="acct-amt">${fmtMoney(bal.amount)}</span><span class="acct-asof">on hand</span>` : '<span class="acct-asof">Not counted</span>'}</div>
    <button class="btn small" data-action="cash-count" data-id="${esc(a.id)}">Count it</button>
  </li>`;
}

export function cashBlock(ctx) {
  const today = ctx.today;
  const list = cashList();
  if (!list.length) {
    return `<section class="block" aria-labelledby="h-cash">
      <h2 id="h-cash">Cash</h2>
      <p class="hint">Keep track of the cash you carry. Count it now and then and Bearings works out what you spent; add tips after each work shift; ATM withdrawals and cash deposits in your bank files move money in and out of it.</p>
      <button class="btn" data-action="cash-start">Start tracking cash</button>
    </section>`;
  }
  const ids = new Set(list.map((a) => a.id));
  const recent = live('transactions').filter((t) => ids.has(t.accountId) && t.date <= today)
    .sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0))).slice(0, 5);
  const tips = tipsSummary(state.transactions, today);
  const tipsLine = tips.month || tips.week
    ? `Tips: ${fmtMoney(tips.week)} this week, ${fmtMoney(tips.month)} this month${tips.perShift != null ? `, ${fmtMoney(tips.perShift)} a shift over ${plural(tips.shifts, 'shift')}` : ''}.`
    : 'No tips added this month yet.';
  const noWork = !live('categories').some((c) => /^work$/i.test(String(c.name).trim()));
  return `<section class="block" aria-labelledby="h-cash">
    <div class="block-head">
      <h2 id="h-cash">Cash</h2>
      <div class="block-acts">
        <button class="btn small" data-action="cash-tips">Add tips</button>
        <button class="btn small" data-action="cash-spent">Spent cash</button>
      </div>
    </div>
    <ul class="acct-list">${list.map((a) => cashRow(a, today)).join('')}</ul>
    <p class="cash-tips">${tipsLine}</p>
    ${noWork ? '<p class="hint">Today asks for tips after shifts in a calendar category named Work.</p>' : ''}
    ${recent.length ? `<ul class="cash-recent">${recent.map((t) => `<li><span>${esc(t.description || 'Cash')}</span><span class="acct-asof">${shortDate(t.date, today)}</span><span class="txn-amt${t.amount > 0 ? ' is-in' : ''}">${fmtSigned(t.amount)}</span></li>`).join('')}</ul>` : ''}
  </section>`;
}

/* ---------- Start, count ---------- */

function countDialog(a) {
  const today = todayKey();
  const bal = a ? balanceOf(a) : null;
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${a ? `Count ${esc(a.name)}` : 'Start tracking cash'}</h2>${closeButton}</header>
    <label class="field field-inline"><span class="label">${a ? 'You have' : 'How much cash do you have?'}</span>
      <input name="amount" class="money-input" inputmode="decimal" placeholder="0.00" autocomplete="off" data-autofocus></label>
    ${bal ? `<p class="hint">Bearings expects ${fmtMoney(bal.amount)}. Less than that counts as cash spending; more is left for you to sort.</p>` : ''}
    <p class="count-diff" aria-live="polite"></p>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${a ? 'Save count' : 'Start'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  f.amount.focus();
  f.amount.addEventListener('input', () => {
    const c = parseMoney(f.amount.value);
    const out = form.querySelector('.count-diff');
    if (!bal || c == null) return void (out.textContent = '');
    const diff = Math.abs(c) - bal.amount;
    out.textContent = diff < 0 ? `${fmtMoney(-diff)} spent since it was last known.` : diff > 0 ? `${fmtMoney(diff)} more than expected.` : 'Right on.';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = parseMoney(f.amount.value);
    if (c == null) return showError(form, 'Type the amount, like 240.00.');
    const counted = Math.abs(c);
    await withUndo(async () => {
      const now = Date.now();
      if (!a) {
        await save('accounts', {
          name: 'Cash', kind: 'cash', lastImportAt: null, fileKeys: [], csv: null, countedAt: today,
          balance: { amount: counted, asOf: today, by: 'hand', setAt: now },
        });
        await sortAll();
        closeDialog();
        return `Tracking ${fmtMoney(counted)} in cash`;
      }
      const fresh = account(a.id);
      const r = countResult(fresh, state.transactions, counted);
      if (r.expected == null) {
        await save('accounts', { ...fresh, countedAt: today, balance: { amount: counted, asOf: today, by: 'hand', setAt: now } });
        closeDialog();
        return `Counted ${fmtMoney(counted)}`;
      }
      if (r.diff) {
        await save('transactions', {
          accountId: a.id, date: today, amount: r.diff, source: 'count', note: '',
          description: r.diff < 0 ? 'Cash spent (from counting)' : 'More cash than expected (from counting)',
          categoryId: r.diff < 0 ? CASH_SPENT : null, sortedBy: r.diff < 0 ? 'hand' : null,
        }, { quiet: true });
      }
      await save('accounts', { ...fresh, countedAt: today });
      closeDialog();
      if (!r.diff) return `Counted ${fmtMoney(counted)}, as expected`;
      return r.diff < 0
        ? `Counted ${fmtMoney(counted)}: ${fmtMoney(-r.diff)} added to Cash spending`
        : `Counted ${fmtMoney(counted)}: ${fmtMoney(r.diff)} more, waiting to be sorted`;
    });
  });
}

onAction('cash-start', () => countDialog(null));
onAction('cash-count', (el) => countDialog(account(el.dataset.id)));

/* ---------- Tips and spending ---------- */

const shiftLabel = (s, today) => `${s.date === today ? 'today' : dayWord(s.date, today)}, ${fmtRangeShort(s.start, s.end)}`;

async function addTips(cents, date, key, accountId) {
  const a = tipList().find((x) => x.id === accountId) || tipList()[0];
  if (!a) return null;
  await save('transactions', {
    accountId: a.id, date, amount: cents, description: 'Tips', source: 'hand', note: '',
    categoryId: TIPS, sortedBy: 'hand', ...(key ? { shiftKey: key } : {}),
  });
  return `Added ${fmtMoney(cents)} in tips${tipList().length > 1 ? ` to ${a.name}` : ''}`;
}

function entryDialog(kind) {
  const today = todayKey();
  const tips = kind === 'tips';
  const asks = tips ? tipsToAsk(askData(), today, nowMinutes(), tipsSince()) : [];
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${tips ? 'Add tips' : 'Spent cash'}</h2>${closeButton}</header>
    <div class="afford-inputs">
      <label class="field field-inline"><span class="label">Amount</span>
        <input name="amount" class="money-input" inputmode="decimal" placeholder="0.00" autocomplete="off"></label>
      <label class="field field-inline"><span class="label">Date</span><input type="date" name="date" value="${today}" max="${today}"></label>
    </div>
    ${tips && tipList().length > 1 ? `<label class="field field-inline"><span class="label">Into</span><select name="into">
      ${tipList().map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>` : ''}
    ${tips && asks.length ? `<label class="field field-inline"><span class="label">Shift</span><select name="shift">
      ${asks.map((s) => `<option value="${esc(s.key)}|${s.date}">${esc(shiftLabel(s, today))}</option>`).join('')}<option value="">Not from a shift</option></select></label>` : ''}
    ${tips ? '' : `<label class="field"><span class="label">What for</span>
      <input name="what" class="title-input" placeholder="Lunch" maxlength="80" autocomplete="off"></label>
      <label class="field field-inline"><span class="label">Category</span><select name="cat">${catOptions(CASH_SPENT, { none: 'Not sorted' })}</select></label>
      <p class="hint">You don't have to write down every purchase: counting your cash catches the rest.</p>`}
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${tips ? 'Add tips' : 'Add'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  f.amount.focus();
  f.shift?.addEventListener('change', () => { if (f.shift.value) f.date.value = f.shift.value.split('|').pop(); });
  if (f.shift?.value) f.date.value = f.shift.value.split('|').pop();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = parseMoney(f.amount.value);
    if (!c) return showError(form, 'Type the amount, like 45.00.');
    const date = f.date.value || today;
    if (date > today) return showError(form, "That date hasn't come yet.");
    await withUndo(async () => {
      if (tips) {
        const key = f.shift?.value ? f.shift.value.split('|').slice(0, 2).join('|') : null;
        const msg = await addTips(Math.abs(c), date, key, f.into?.value);
        closeDialog();
        return msg;
      }
      const a = cashList()[0];
      await save('transactions', {
        accountId: a.id, date, amount: -Math.abs(c), description: f.what.value.trim() || 'Cash', source: 'hand', note: '',
        categoryId: f.cat.value || null, sortedBy: f.cat.value ? 'hand' : null,
      });
      closeDialog();
      return `Added ${fmtMoney(Math.abs(c))} spent in cash`;
    });
  });
}

onAction('cash-tips', () => entryDialog('tips'));
onAction('cash-spent', () => entryDialog('spent'));

/* ---------- On Today ---------- */

const askData = () => ({ events: state.events, categories: state.categories, txns: state.transactions, plans: state.moneyPlans });
// Shifts are asked about from when the first place for tips was set up, so turning tips on
// doesn't bring up old shifts.
const tipsSince = () => {
  const places = tipList();
  return places.length ? toKey(new Date(Math.min(...places.map((a) => a.createdAt || Date.now())))) : undefined;
};

// "Tips from your shift, 2 to 10pm?" for each work shift that ended, until you answer.
export function tipsAsk(ctx) {
  const places = tipList();
  if (!places.length) return '';
  const asks = tipsToAsk(askData(), ctx.today, ctx.nowMin, tipsSince()).slice(0, 3);
  if (!asks.length) return '';
  const boxes = places.length === 1
    ? `<input name="amt-${esc(places[0].id)}" class="money-input small" inputmode="decimal" placeholder="0.00" autocomplete="off" aria-label="Tips">`
    : places.map((a) => `<label class="tips-into"><span>${esc(a.name)}</span><input name="amt-${esc(a.id)}" class="money-input small" inputmode="decimal" placeholder="0.00" autocomplete="off" aria-label="Tips in ${esc(a.name)}"></label>`).join('');
  return asks.map((s) => `<form class="tips-ask" data-form="tips-quick" data-key="${esc(s.key)}" data-date="${s.date}" novalidate>
    <div class="tips-q"><span>Tips from your shift ${esc(shiftLabel(s, ctx.today))}?</span>${boxes}</div>
    <button type="submit" class="btn small primary">Add</button>
    <button type="button" class="btn small ghost" data-action="tips-none" data-key="${esc(s.key)}">No tips</button>
  </form>`).join('');
}

onAction('form:tips-quick', async (form) => {
  const got = tipList().map((a) => ({ a, c: parseMoney(form.elements[`amt-${a.id}`]?.value || '') })).filter((x) => x.c);
  if (!got.length) return form.querySelector('input')?.focus();
  const typed = [...form.querySelectorAll('input')].map((i) => [i.name, i.value]);
  await withUndo(async () => {
    for (const { a, c } of got) await addTips(Math.abs(c), form.dataset.date, form.dataset.key, a.id);
    const total = got.reduce((n, x) => n + Math.abs(x.c), 0);
    return got.length === 1 ? `Added ${fmtMoney(total)} in tips${tipList().length > 1 ? ` to ${got[0].a.name}` : ''}` : `Added ${fmtMoney(total)} in tips: ${got.map((x) => `${fmtMoney(Math.abs(x.c))} ${x.a.name}`).join(', ')}`;
  }).catch((err) => {
    // Today was drawn again: what you typed goes back in, to try again.
    const again = document.querySelector(`.tips-ask[data-key="${CSS.escape(form.dataset.key)}"]`);
    for (const [name, value] of typed) if (again?.elements[name]) again.elements[name].value = value;
    again?.querySelector('input')?.focus();
    throw err;
  });
});

onAction('tips-none', async (el) => {
  const key = el.dataset.key;
  await withUndo(async () => {
    await save('moneyPlans', { id: await stableId('notips', key), kind: 'noTips', key });
    return 'No tips for that shift';
  });
});

