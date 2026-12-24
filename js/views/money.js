// Money: your accounts, the files you import from your banks, and the transactions in them.
// Files are read here on the device; only each transaction's date, amount and description are kept.

import { state, save, saveMany, live, stableId, onTopOf } from '../store.js';
import { reconcile } from '../alerts.js';
import {
  KINDS, kindName, fmtMoney, fmtSigned, parseMoney, readCsv, findHeader, guessColumns, guessFromRows, csvItems,
  isOfx, readOfx, idTexts, planImport, csvBalance, dateSpan,
} from '../money.js';
import { esc, onAction, openDialog, toast, readFile, errorText, rerender } from '../ui.js';
import { icon } from '../icons.js';
import { withUndo } from '../undo.js';
import { todayKey, fmtShortDate, DAY_SHORT, weekday, diffDays } from '../dates.js';
import { TRANSFER, currentBalance, guessOtherAccount, sortKey, followPair } from '../budget.js';
import { budgetBlock, catById, catOptions, setCategory, sortAll } from './budget.js';
import { cashBlock } from './cash.js';
import { billsBlock, savingBlock } from './plans.js';
import { plural, account, txnsOf, shortDate, amountValue, closeButton, wireClose, showError, wireDelete } from './money-bits.js';

const PAGE = 100;
let filter = 'all'; // 'all' or an account id
let shown = PAGE;

const newest = (a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0));

function dayHead(key, today) {
  const d = diffDays(key, today);
  if (d === 0) return 'Today';
  if (d === 1) return 'Yesterday';
  return `${DAY_SHORT[weekday(key)]}, ${fmtShortDate(key)}${key.slice(0, 4) === today.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`}`;
}


/* ---------- The screen ---------- */

function accountItem(a, today) {
  const n = txnsOf(a.id).length;
  const sub = [kindName(a.kind), n ? plural(n, 'transaction') : 'No transactions yet'];
  if (a.lastImportAt) sub.push(`imported ${shortDate(todayKey(new Date(a.lastImportAt)), today)}`);
  const bal = currentBalance(a, state.transactions);
  return `<li class="acct">
    <div class="acct-main"><b>${esc(a.name)}</b><span class="acct-sub">${sub.join(' · ')}</span></div>
    <div class="acct-bal">${bal
      ? `<span class="acct-amt">${a.kind === 'loan' && bal.amount < 0 ? `${fmtMoney(-bal.amount)} owed` : fmtMoney(bal.amount)}</span><span class="acct-asof">as of ${shortDate(bal.asOf, today)}</span>`
      : '<span class="acct-asof">No balance yet</span>'}</div>
    <button class="btn ghost small" data-action="money-edit-account" data-id="${esc(a.id)}" aria-label="${esc(`Edit ${a.name}`)}">Edit</button>
  </li>`;
}

function txnRow(t, showAccount) {
  const a = account(t.accountId);
  const c = catById(t.categoryId);
  return `<button type="button" class="txn" data-action="money-edit-txn" data-id="${esc(t.id)}">
    <span class="txn-desc">${esc(t.description || 'No description')}</span>
    <span class="txn-acct">${c ? esc(c.name) : '<span class="is-unsorted">Not sorted</span>'}${showAccount && a ? ` · ${esc(a.name)}` : ''}</span>
    <span class="txn-amt${t.amount > 0 ? ' is-in' : ''}">${fmtSigned(t.amount)}</span>
  </button>`;
}

function transactionsBlock(accounts, today) {
  if (filter !== 'all' && !account(filter)) filter = 'all';
  const all = live('transactions').filter((t) => account(t.accountId) && (filter === 'all' || t.accountId === filter)).sort(newest);
  const list = all.slice(0, shown);
  const groups = [];
  for (const t of list) {
    const g = groups[groups.length - 1];
    if (g && g.date === t.date) g.items.push(t);
    else groups.push({ date: t.date, items: [t] });
  }
  const chip = (value, label) =>
    `<button class="filter" data-action="money-filter" data-value="${esc(value)}" aria-pressed="${filter === value}">${esc(label)}</button>`;
  const showAccount = filter === 'all' && accounts.length > 1;
  return `<section class="block" aria-labelledby="h-txns">
    <div class="block-head">
      <h2 id="h-txns">Transactions <span class="count">${all.length.toLocaleString('en-US')}</span></h2>
      <button class="btn small" data-action="money-add-txn">${icon('plus')}Add by hand</button>
    </div>
    ${accounts.length > 1 ? `<div class="filters" role="group" aria-label="Show transactions from">${chip('all', 'All accounts')}${accounts.map((a) => chip(a.id, a.name)).join('')}</div>` : ''}
    ${groups.length
      ? groups.map((g) => `<div class="txn-day"><h3 class="txn-date">${dayHead(g.date, today)}</h3>
          <div class="txn-list">${g.items.map((t) => txnRow(t, showAccount)).join('')}</div></div>`).join('')
      : `<p class="empty-line">No transactions yet. Import a file from your bank, or add one by hand.</p>`}
    ${all.length > shown ? `<button class="btn" data-action="money-more">Show ${Math.min(PAGE, all.length - shown)} more</button>` : ''}
  </section>`;
}

const reminder = () => live('tasks').find((t) => t.moneyReminder && !t.doneAt);

function howTo() {
  return `<ol class="steps">
    <li>On your bank's website, open the account's transactions and look for <b>Download</b> or <b>Export</b>.</li>
    <li>Pick <b>CSV</b>, or <b>Quicken (QFX)</b> or <b>OFX</b> if it's offered. Quicken and OFX files leave out pending transactions, which change before they settle.</li>
    <li>Choose <b>Import a bank file</b> here and pick the file. It's read on this device, and Bearings keeps only each transaction's date, amount and description.</li>
  </ol>`;
}

export function render(ctx) {
  const accounts = live('accounts');
  const today = ctx.today;
  const lastImport = Math.max(0, ...accounts.map((a) => a.lastImportAt || 0));
  const lede = accounts.length
    ? `${plural(accounts.length, 'account')}${lastImport ? `, last import ${shortDate(todayKey(new Date(lastImport)), today)}` : ''}`
    : 'Your accounts and what comes in and goes out, from files you download from your banks.';
  return `<section class="page page-money">
    <header class="page-head">
      <div>
        <h1>Money</h1>
        <p class="lede">${lede}</p>
      </div>
      <div class="head-actions">
        <button class="btn primary" data-action="money-import">${icon('upload')}Import a bank file</button>
        <button class="btn" data-action="money-add-account">${icon('plus')}Add account</button>
      </div>
    </header>
    <input type="file" id="money-file" accept=".csv,.ofx,.qfx,.qbo,text/csv" hidden data-change="money-file">
    ${accounts.length
      ? `${budgetBlock(ctx)}
        ${billsBlock(ctx)}
        ${savingBlock(ctx)}
        ${cashBlock(ctx)}
        <section class="block" aria-labelledby="h-accts">
          <h2 id="h-accts">Accounts</h2>
          <ul class="acct-list">${accounts.map((a) => accountItem(a, today)).join('')}</ul>
          ${reminder() ? '' : `<p class="hint">Bank files don't update on their own. <button class="link" data-action="money-reminder">Add a weekly task to download them</button></p>`}
        </section>
        ${transactionsBlock(accounts, today)}
        <details class="block how-to"><summary><h2>How to get a file from your bank</h2></summary>${howTo()}</details>`
      : `<div class="empty money-start">
          <p><b>Start with a file from your bank.</b></p>
          ${howTo()}
          <div class="empty-actions">
            <button class="btn primary" data-action="money-import">${icon('upload')}Import a bank file</button>
            <button class="btn" data-action="money-add-account">Add an account by hand</button>
          </div>
        </div>`}
  </section>`;
}

onAction('money-filter', (el) => {
  filter = el.dataset.value;
  shown = PAGE;
  rerender();
});

onAction('money-more', () => {
  shown += PAGE;
  rerender();
});

onAction('money-reminder', async () => {
  const bills = live('categories').find((c) => /^bills$/i.test(c.name));
  const today = todayKey();
  await withUndo(async () => {
    await save('tasks', {
      title: 'Download bank files for Bearings',
      categoryId: bills ? bills.id : null,
      minutes: 15,
      days: [],
      window: null,
      deadline: null,
      untilDone: false,
      timeSensitive: false,
      scheduled: null,
      doneAt: null,
      repeat: { unit: 'week', every: 1, until: null, after: 'done' },
      on: today,
      repeatFrom: today,
      moneyReminder: true,
    });
    return 'Added a weekly task. The next one comes up a week after you check it off.';
  });
});

/* ---------- Dialog bits ---------- */

const kindOptions = (selected) => KINDS.map((k) => `<option value="${k.id}" ${k.id === selected ? 'selected' : ''}>${k.name}</option>`).join('');

/* ---------- Accounts ---------- */

function accountDialog(a) {
  const n = a ? txnsOf(a.id).length : 0;
  const bal = a?.balance;
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${a ? 'Edit account' : 'Add account'}</h2>${closeButton}</header>
    <label class="field"><span class="label">Name</span>
      <input name="name" class="title-input" value="${esc(a?.name || '')}" placeholder="Main Checking" maxlength="60" autocomplete="off"></label>
    <label class="field field-inline"><span class="label">Kind</span><select name="kind">${kindOptions(a?.kind || 'checking')}</select></label>
    <fieldset class="field">
      <legend class="label">Balance</legend>
      <div class="opt">
        <select name="sign" aria-label="Plus or minus"><option value="1">$</option><option value="-1" ${bal && bal.amount < 0 ? 'selected' : ''}>&minus;$</option></select>
        <input name="balance" class="money-input" inputmode="decimal" value="${esc(amountValue(bal?.amount))}" placeholder="0.00" aria-label="Balance" autocomplete="off">
        <span>as of</span>
        <input type="date" name="asOf" value="${esc(bal?.asOf || todayKey())}" aria-label="Balance as of">
      </div>
      <p class="hint">Bank files that include the balance update it when you import them. If yours don't, type it here. A credit card's or loan's balance owed goes in as minus.</p>
    </fieldset>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${a ? '<button type="button" class="btn ghost danger" data-role="delete">Delete account</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${a ? 'Save' : 'Add account'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return showError(form, 'Give the account a name.');
    let balance = a?.balance || null;
    if (f.balance.value.trim()) {
      const cents = parseMoney(f.balance.value);
      if (cents == null) return showError(form, "That balance isn't an amount. Type it like 1250.00.");
      const amount = Math.abs(cents) * Number(f.sign.value);
      const asOf = f.asOf.value || todayKey();
      if (!bal || amount !== bal.amount || asOf !== bal.asOf) balance = { amount, asOf, by: 'hand', setAt: Date.now() };
    } else {
      balance = null;
    }
    await withUndo(async (close) => {
      await save('accounts', onTopOf('accounts', a, { ...(a || { lastImportAt: null, fileKeys: [], csv: null }), name, kind: f.kind.value, balance }));
      close();
      return a ? 'Account saved' : `Added ${name}`;
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      await save('accounts', onTopOf('accounts', a, { ...a, deleted: true }), { quiet: true });
      await saveMany('transactions', txnsOf(a.id).map((t) => ({ ...t, deleted: true })));
      close();
      return `Deleted ${a.name}${n ? ` and ${plural(n, 'transaction')}` : ''}`;
    });
  });
  const del = d.querySelector('[data-role="delete"]');
  if (del && n) del.title = `Also deletes its ${plural(n, 'transaction')}`;
  if (!a) f.name.focus();
}

onAction('money-add-account', () => accountDialog(null));
onAction('money-edit-account', (el) => {
  const a = account(el.dataset.id);
  if (a) accountDialog(a);
});

/* ---------- Transactions by hand ---------- */

function txnDialog(t) {
  const accounts = live('accounts');
  if (!accounts.length) {
    toast('Add an account first, so the transaction has somewhere to go.');
    return;
  }
  const accountId = t?.accountId || (filter !== 'all' && account(filter) ? filter : accounts[0].id);
  const out = t ? t.amount <= 0 : true;
  const d = openDialog(`<form class="editor" novalidate>
    <header class="editor-head"><h2 id="dlg-title">${t ? 'Edit transaction' : 'Add a transaction'}</h2>${closeButton}</header>
    <label class="field"><span class="label">Description</span>
      <input name="description" class="title-input" value="${esc(t?.description || '')}" placeholder="Groceries" maxlength="200" autocomplete="off"></label>
    <div class="field"><span class="label">Amount</span>
      <div class="opt">
        <label class="opt"><input type="radio" name="dir" value="out" ${out ? 'checked' : ''}><span>Money out</span></label>
        <label class="opt"><input type="radio" name="dir" value="in" ${out ? '' : 'checked'}><span>Money in</span></label>
        <input name="amount" class="money-input" inputmode="decimal" value="${esc(amountValue(t?.amount))}" placeholder="0.00" aria-label="Amount" autocomplete="off">
      </div></div>
    <label class="field field-inline"><span class="label">Date</span><input type="date" name="date" value="${esc(t?.date || todayKey())}"></label>
    <label class="field field-inline"><span class="label">Account</span>
      <select name="account">${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    <label class="field field-inline"><span class="label">Category</span><select name="cat">${catOptions(t?.categoryId || null)}</select></label>
    <label class="field field-inline" data-show="transfer"><span class="label">Other account</span><select name="other"></select></label>
    <p class="hint" data-show="transfer">Transfers between your accounts count as neither income nor spending.</p>
    <label class="opt" data-show="learn"><input type="checkbox" name="learn" checked><span class="learn-text"></span></label>
    ${t && t.source === 'auto' ? `<p class="hint">Added for you as the other side of a transfer.</p>` : ''}
    ${t && t.source === 'alert' ? `<p class="hint">From your bank's email alert. When you import a bank file, its copy of this purchase replaces this one and keeps the category.</p>` : ''}
    ${t && t.source && t.source !== 'hand' && t.source !== 'auto' && t.source !== 'alert' ? `<p class="hint">From a bank file. Importing the same file again won't bring back a deleted one or undo your edits.</p>` : ''}
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${t ? '<button type="button" class="btn ghost danger" data-role="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${t ? 'Save' : 'Add'}</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  const startCat = t?.categoryId || '';
  const startOther = t?.otherAccountId || '';
  const fillOther = () => {
    const keep = f.other.value || startOther || guessOtherAccount(f.description.value, accounts, f.account.value) || '';
    f.other.innerHTML = `<option value="">Not one I keep here</option>${accounts.filter((a) => a.id !== f.account.value)
      .map((a) => `<option value="${esc(a.id)}" ${a.id === keep ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}`;
  };
  const showParts = () => {
    const transfer = f.cat.value === TRANSFER;
    form.querySelectorAll('[data-show="transfer"]').forEach((el) => { el.hidden = !transfer; });
    const key = sortKey(f.description.value);
    const changed = f.cat.value !== startCat;
    form.querySelector('[data-show="learn"]').hidden = !key || !changed;
    form.querySelector('.learn-text').textContent = f.cat.value
      ? `Sort others like "${key}" the same way`
      : `Stop sorting others like "${key}" automatically`;
  };
  fillOther();
  showParts();
  form.addEventListener('input', showParts);
  form.addEventListener('change', (e) => {
    if (e.target.name === 'account') fillOther();
    showParts();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cents = parseMoney(f.amount.value);
    if (cents == null || cents === 0) return showError(form, 'Type the amount, like 42.10.');
    if (!f.date.value) return showError(form, 'Pick the date.');
    const amount = Math.abs(cents) * (form.querySelector('input[name="dir"]:checked').value === 'in' ? 1 : -1);
    const categoryId = f.cat.value || null;
    const otherAccountId = categoryId === TRANSFER ? f.other.value || null : null;
    await withUndo(async (close) => {
      const saved = await save('transactions', onTopOf('transactions', t, {
        ...(t || { source: 'hand', categoryId: null, sortedBy: null, note: '' }),
        accountId: f.account.value,
        date: f.date.value,
        description: f.description.value.trim().slice(0, 200),
        amount,
      }));
      const learnIt = !form.querySelector('[data-show="learn"]').hidden && f.learn.checked;
      if ((categoryId || '') !== startCat || (otherAccountId || '') !== (categoryId === TRANSFER ? startOther : '')) {
        await setCategory(saved, categoryId, { otherAccountId, learnIt });
      } else {
        // A transfer's other side, if Bearings added it, follows the new amount and date.
        const partner = saved.pairId ? state.transactions.find((x) => x.id === saved.pairId) : null;
        const follow = followPair(saved, partner, account(saved.accountId), partner && account(partner.accountId));
        if (follow) await save('transactions', follow);
        await sortAll();
      }
      close();
      return t ? 'Transaction saved' : 'Transaction added';
    });
  });
  wireDelete(d.querySelector('[data-role="delete"]'), async () => {
    await withUndo(async (close) => {
      const now = onTopOf('transactions', t, t);
      const partner = now.pairId ? state.transactions.find((x) => x.id === now.pairId && !x.deleted) : null;
      const gone = [{ ...now, deleted: true }];
      if (partner?.source === 'auto') gone.push({ ...partner, deleted: true });
      else if (now.source === 'auto' && partner) gone.push({ ...partner, pairId: null, noPair: true });
      await saveMany('transactions', gone);
      close();
      return partner?.source === 'auto' ? `Transaction deleted, with its other side in ${account(partner.accountId)?.name || 'the other account'}` : 'Transaction deleted';
    });
  });
  if (!t) f.description.focus();
}

onAction('money-add-txn', () => txnDialog(null));
onAction('money-edit-txn', (el) => {
  const t = state.transactions.find((x) => x.id === el.dataset.id && !x.deleted);
  if (t) txnDialog(t);
});

/* ---------- Importing a file ---------- */

const MAX_FILE = 5 * 1024 * 1024;

onAction('money-import', () => {
  const input = document.getElementById('money-file');
  input.value = '';
  input.click();
});

onAction('change:money-file', async (input) => {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > MAX_FILE) {
    toast("That file is too big to be a bank download. Pick a shorter date range and try again.");
    return;
  }
  let text;
  try {
    text = await readFile(file);
  } catch (err) {
    toast(errorText(err));
    return;
  }
  const read = readBankFile(text);
  if (read.error) {
    toast(read.error);
    return;
  }
  importDialog(file.name, read);
});

// Works out what kind of file it is. For a CSV, also which row holds the column names.
function readBankFile(text) {
  if (isOfx(text)) {
    const statements = readOfx(text).filter((s) => s.items.length);
    if (!statements.length) return { error: "That file doesn't have any transactions in it." };
    return { source: 'ofx', statements };
  }
  const rows = readCsv(text);
  if (!rows.length) return { error: "That file is empty, or it isn't a bank file Bearings can read." };
  const head = findHeader(rows);
  const header = head >= 0 ? rows[head] : rows[0].map((_, i) => `Column ${i + 1}`);
  const map = head >= 0 ? guessColumns(header) : guessFromRows(rows);
  if (!header.length || header.length < 2) return { error: "That isn't a bank file Bearings can read. Try the CSV, QFX or OFX download." };
  return { source: 'csv', rows, start: head + 1, header, map, sig: header.map((h) => h.toLowerCase()).join('|') };
}

function importDialog(fileName, read) {
  const accounts = live('accounts');
  const csv = read.source === 'csv';
  let map = csv ? { ...read.map } : null;
  // An account this file matched before: same column names, or the same account in a Quicken/OFX file.
  // A bank's checking and savings files often have the same columns, so when more than one
  // account does, you pick (the columns are still remembered).
  const sameColumns = csv
    ? accounts.filter((a) => a.csv?.sig === read.sig).sort((a, b) => (b.lastImportAt || 0) - (a.lastImportAt || 0))
    : [];
  const remembered = sameColumns.length === 1 ? sameColumns[0] : null;
  const mustPick = sameColumns.length > 1;
  if (sameColumns[0]) map = { ...map, ...sameColumns[0].csv.map };
  const columns = csv ? read.header : [];
  const colOptions = (selected, none) =>
    `${none ? `<option value="-1">${none}</option>` : ''}${columns.map((h, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${esc(h || `Column ${i + 1}`)}</option>`).join('')}`;

  const d = openDialog(`<form class="editor import" novalidate>
    <header class="editor-head"><h2 id="dlg-title">Import a bank file</h2>${closeButton}</header>
    <p class="import-file"><b>${esc(fileName)}</b><span class="import-sum"></span></p>
    ${!csv && read.statements.length > 1 ? `<label class="field"><span class="label">Account in this file</span>
      <select name="stmt">${read.statements.map((s, i) => `<option value="${i}">Ending ${esc(s.account.slice(-4))} (${plural(s.items.length, 'transaction')})</option>`).join('')}</select></label>` : ''}
    <label class="field"><span class="label">Add them to</span>
      <select name="account">
        ${mustPick ? '<option value="" disabled>Pick the account</option>' : ''}
        ${accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
        <option value="new">A new account</option>
      </select></label>
    <div class="new-acct">
      <label class="field"><span class="label">New account's name</span>
        <input name="newName" placeholder="Bank and account, like Main Checking" maxlength="60" autocomplete="off"></label>
      <label class="field field-inline"><span class="label">Kind</span><select name="newKind">${kindOptions('checking')}</select></label>
    </div>
    ${csv ? `<fieldset class="field">
      <legend class="label">Which column is which</legend>
      <div class="col-map">
        <label for="c-date">Date</label><select id="c-date" name="cDate">${colOptions(map.date, 'Pick a column')}</select>
        <label for="c-desc">Description</label><select id="c-desc" name="cDesc">${colOptions(map.desc, 'None')}</select>
        <span>Amounts</span>
        <div class="choice-row">
          <label class="opt"><input type="radio" name="cMode" value="amount" ${map.mode === 'split' ? '' : 'checked'}><span>In one column</span></label>
          <label class="opt"><input type="radio" name="cMode" value="split" ${map.mode === 'split' ? 'checked' : ''}><span>Money out and in apart</span></label>
        </div>
        <label for="c-amt" data-mode="amount">Amount</label><select id="c-amt" name="cAmount" data-mode="amount">${colOptions(map.amount, 'Pick a column')}</select>
        <label for="c-out" data-mode="split">Money out</label><select id="c-out" name="cOut" data-mode="split">${colOptions(map.out, 'None')}</select>
        <label for="c-in" data-mode="split">Money in</label><select id="c-in" name="cIn" data-mode="split">${colOptions(map.in, 'None')}</select>
        <label for="c-bal">Balance</label><select id="c-bal" name="cBal">${colOptions(map.balance, 'None')}</select>
      </div>
      <label class="opt" data-mode="amount"><input type="checkbox" name="cFlip" ${map.flip ? 'checked' : ''}><span>Spending shows as positive numbers</span>
        <small>Some card files list purchases as positive. Turn this on if spending shows as money in below.</small></label>
    </fieldset>` : ''}
    <div class="field"><span class="label">First few</span><div class="import-preview"></div></div>
    <p class="import-plan" aria-live="polite"></p>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">Import</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);

  const statement = () => (csv ? null : read.statements[Number(f.stmt?.value || 0)]);
  const readMap = () => ({
    date: Number(f.cDate.value),
    desc: Number(f.cDesc.value),
    amount: Number(f.cAmount.value),
    out: Number(f.cOut.value),
    in: Number(f.cIn.value),
    balance: Number(f.cBal.value),
    mode: form.querySelector('input[name="cMode"]:checked').value,
    flip: form.querySelector('input[name="cMode"]:checked').value === 'amount' && f.cFlip.checked,
  });
  const current = () => {
    if (!csv) {
      const s = statement();
      return { items: s.items, problems: s.problems ? Array(s.problems).fill(0) : [], balance: s.balance };
    }
    map = readMap();
    const ok = map.date >= 0 && (map.mode === 'split' ? map.out >= 0 || map.in >= 0 : map.amount >= 0);
    if (!ok) return { items: [], problems: [], balance: null, incomplete: true };
    const r = csvItems(read.rows, read.start, map);
    return { ...r, balance: csvBalance(r.items) };
  };

  // Picks the account this file came from last time, if Bearings knows it.
  const preselect = async () => {
    let match = remembered;
    if (!csv) {
      const key = await stableId('file', statement().account);
      match = accounts.find((a) => (a.fileKeys || []).includes(key));
    }
    // A file Bearings hasn't seen goes to a new account unless you pick one, so it can't land in the wrong one.
    f.account.value = match ? match.id : mustPick ? '' : 'new';
    if (!match && !csv) f.newKind.value = statement().kind;
  };

  let plan = null;
  let version = 0;
  const refresh = async () => {
    const mine = ++version;
    const isNew = f.account.value === 'new';
    form.querySelector('.new-acct').hidden = !isNew;
    if (!f.account.value) {
      form.querySelector('.import-plan').textContent = 'More than one of your accounts uses files like this. Pick which one this file is for.';
      form.querySelector('[type="submit"]').disabled = true;
      return;
    }
    if (csv) {
      const mode = form.querySelector('input[name="cMode"]:checked').value;
      form.querySelectorAll('[data-mode]').forEach((el) => { el.hidden = el.dataset.mode !== mode; });
    }
    const r = current();
    const span = dateSpan(r.items);
    form.querySelector('.import-sum').textContent = r.incomplete
      ? ' Pick the date and amount columns.'
      : ` ${plural(r.items.length, 'transaction')}${span ? `, ${span.from === span.to ? shortDate(span.from, todayKey()) : `${shortDate(span.from, todayKey())} to ${shortDate(span.to, todayKey())}`}` : ''}`;
    form.querySelector('.import-preview').innerHTML = r.items.length
      ? `<div class="txn-list">${r.items.slice(0, 4).map((t) => `<div class="txn is-static">
          <span class="txn-desc">${esc(t.description || 'No description')}</span>
          <span class="txn-acct">${shortDate(t.date, todayKey())}</span>
          <span class="txn-amt${t.amount > 0 ? ' is-in' : ''}">${fmtSigned(t.amount)}</span></div>`).join('')}</div>`
      : '<p class="empty-line">Nothing to show with these columns.</p>';
    let ids = [];
    let existing = [];
    if (!isNew && r.items.length) {
      const accountId = f.account.value;
      ids = await Promise.all(idTexts(accountId, r.items, read.source).map((x) => stableId('tx', x)));
      existing = state.transactions.filter((t) => t.accountId === accountId && t.source !== 'alert');
    }
    if (mine !== version) return;
    plan = isNew ? { add: r.items, already: 0 } : planImport(r.items, ids, existing);
    const parts = [];
    if (r.items.length) parts.push(plan.add.length ? `${plural(plan.add.length, 'new transaction')} to add.` : 'Nothing new: they\'re all in Bearings already.');
    if (plan.already && plan.add.length) parts.push(`${plan.already.toLocaleString('en-US')} already in Bearings will be skipped.`);
    if (r.problems.length) {
      const rows = csv ? ` (row${r.problems.length === 1 ? '' : 's'} ${r.problems.slice(0, 5).join(', ')}${r.problems.length > 5 ? ' and more' : ''})` : '';
      parts.push(`${plural(r.problems.length, 'line')} couldn't be read and will be left out${rows}.`);
    }
    form.querySelector('.import-plan').textContent = parts.join(' ');
    const button = form.querySelector('[type="submit"]');
    button.textContent = plan.add.length ? `Import ${plan.add.length.toLocaleString('en-US')}` : 'Import';
    button.disabled = !plan.add.length;
    showError(form, '');
  };

  form.addEventListener('change', (e) => {
    if (e.target.name === 'stmt') preselect().then(refresh);
    else refresh();
  });
  f.newName.addEventListener('input', () => showError(form, ''));
  preselect().then(refresh);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = current();
    if (!r.items.length) return showError(form, 'There are no transactions to import with these columns.');
    if (!f.account.value) return showError(form, 'Pick which account this file is for.');
    const isNew = f.account.value === 'new';
    const name = f.newName.value.trim();
    if (isNew && !name) return showError(form, 'Give the new account a name.');
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    button.textContent = 'Importing...';
    try {
      await withUndo(async (close) => {
        let acct = isNew ? null : account(f.account.value);
        if (isNew) acct = await save('accounts', { name, kind: f.newKind.value, balance: null, lastImportAt: null, fileKeys: [], csv: null }, { quiet: true });
        const ids = await Promise.all(idTexts(acct.id, r.items, read.source).map((x) => stableId('tx', x)));
        const { add, already } = planImport(r.items, ids, state.transactions.filter((t) => t.accountId === acct.id && t.source !== 'alert'));
        const now = Date.now();
        await saveMany('transactions', add.map((t) => ({
          id: t.id, accountId: acct.id, date: t.date, amount: t.amount, description: t.description,
          source: read.source, importedAt: now, categoryId: null, note: '',
        })));
        const next = { ...acct, lastImportAt: now };
        if (r.balance && (!acct.balance || r.balance.asOf >= acct.balance.asOf)) next.balance = { ...r.balance, by: 'file', setAt: now };
        if (csv) next.csv = { sig: read.sig, map };
        else {
          const key = await stableId('file', statement().account);
          next.fileKeys = [...new Set([...(acct.fileKeys || []), key])];
        }
        await save('accounts', next);
        await sortAll();
        // The bank's copy of a purchase replaces the copy from its email alert.
        const { remove, update } = reconcile(state.transactions);
        if (remove.length) {
          await saveMany('transactions', [...remove, ...update]);
          await sortAll();
        }
        close();
        if (!add.length) return `Nothing new for ${acct.name}: all ${plural(already, 'transaction')} were already there`;
        const newIds = new Set(add.map((t) => t.id));
        const sorted = state.transactions.filter((t) => newIds.has(t.id) && t.categoryId).length;
        return `Added ${plural(add.length, 'transaction')} to ${acct.name}${already ? `, skipped ${already.toLocaleString('en-US')} already there` : ''}${sorted ? `. Sorted ${sorted.toLocaleString('en-US')} like before` : ''}`;
      });
    } catch (err) {
      showError(form, errorText(err));
      button.disabled = false;
      button.textContent = 'Import';
    }
  });
}
