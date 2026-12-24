// "Can I afford it?" and the money line on Today and the budget. Shows how far short a purchase
// is and ways to make it fit. Nothing changes until you pick one.

import { state, save, saveMany, live } from '../store.js';
import { moneyPicture, checkPurchase, fitsOn, findPay, suggestWeekly, nextMonthOf } from '../afford.js';
import { budgetFor } from '../budget.js';
import { plannedHeld, plannedFor, monthsAfter, weeklyReady } from '../plans.js';
import { fmtMoney, parseMoney } from '../money.js';
import { esc, onAction, openDialog, setError } from '../ui.js';
import { withUndo } from '../undo.js';
import { todayKey, dayWord } from '../dates.js';
import { cats, catById } from './budget.js';
import { plural, shortDate, amountValue, closeButton, wireClose } from './money-bits.js';

const SHOPPING = 'mc-9';
let lastCat = null;

const data = () => ({ accounts: state.accounts, txns: state.transactions, plans: state.moneyPlans, cats: cats(), tasks: state.tasks });
const when = (day, today) => (day === today ? 'today' : `${dayWord(day, today)}${day.slice(0, 4) !== today.slice(0, 4) ? `, ${day.slice(0, 4)}` : ''}`);

// "$212 left to spend this month, 2 bills due this week", with the button.
export function moneyLine(ctx, { today: onToday = false } = {}) {
  if (!live('accounts').length) return '';
  const pic = moneyPicture(data(), ctx.today);
  const parts = [];
  if (pic.leftToSpend != null) {
    parts.push(pic.leftToSpend >= 0
      ? `<b>${fmtMoney(pic.leftToSpend)}</b> left to spend this month`
      : `<b>${fmtMoney(-pic.leftToSpend)}</b> over for this month`);
  }
  if (pic.cash != null) parts.push(`${fmtMoney(pic.cash)} in cash`);
  if (onToday && pic.dueThisWeek) parts.push(`${plural(pic.dueThisWeek, 'bill')} due this week`);
  const text = parts.length
    ? parts.join(', ')
    : 'Set budgets or account balances, and Bearings shows what\'s left to spend.';
  return `<div class="money-line${pic.leftToSpend != null && pic.leftToSpend < 0 ? ' is-over' : ''}">
    <span>${onToday ? `<a href="#money">${text}</a>` : text}</span>
    <button class="btn small" data-action="afford">Can I afford it?</button>
  </div>`;
}

onAction('afford', () => affordDialog());

/* ---------- The check ---------- */

function spareText(pic) {
  if (pic.balance == null) return 'Bearings doesn\'t know your account balances yet, so only the budget is checked.';
  const less = [];
  if (pic.billsDue) less.push(`${fmtMoney(pic.billsDue)} in bills still due this month`);
  if (pic.planned) less.push(`${fmtMoney(pic.planned)} set aside for planned expenses`);
  if (pic.toGoals) less.push(`${fmtMoney(pic.toGoals)} toward goals this month`);
  return `To spare: ${fmtMoney(pic.spare)}. That's ${fmtMoney(pic.balance)} in checking and cards${less.length ? `, less ${less.join(', ')}` : ''}. Pay that hasn't come in isn't counted.${pic.cash != null ? ` Cash is separate: you have ${fmtMoney(pic.cash)} on hand.` : ''}`;
}

function affordDialog() {
  const spend = cats().filter((c) => c.kind === 'spend');
  const start = (lastCat && spend.some((c) => c.id === lastCat) && lastCat) || (spend.some((c) => c.id === SHOPPING) ? SHOPPING : spend[0]?.id);
  const d = openDialog(`<form class="editor afford" novalidate data-no-draft>
    <header class="editor-head"><h2 id="dlg-title">Can I afford it?</h2>${closeButton}</header>
    <label class="field"><span class="label">What</span>
      <input name="what" class="title-input" placeholder="New shoes" maxlength="60" autocomplete="off"></label>
    <div class="afford-inputs">
      <label class="field field-inline"><span class="label">Price</span>
        <input name="price" class="money-input" inputmode="decimal" placeholder="0.00" autocomplete="off"></label>
      <label class="field field-inline"><span class="label">Category</span>
        <select name="cat">${spend.map((c) => `<option value="${esc(c.id)}" ${c.id === start ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    </div>
    <div class="afford-result" aria-live="polite"></div>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn primary" data-role="close">Done</button>
    </footer>
  </form>`);
  const form = d.querySelector('form');
  const f = form.elements;
  wireClose(d);
  form.addEventListener('submit', (e) => e.preventDefault());

  let ways = {};
  const draw = () => {
    setError(form, ''); // about the last answer, not this one
    const today = todayKey();
    const pic = moneyPicture(data(), today);
    const out = form.querySelector('.afford-result');
    const cents = parseMoney(f.price.value);
    const price = cents ? Math.abs(cents) : 0;
    const cat = catById(f.cat.value);
    lastCat = cat?.id || null;
    if (!price) {
      out.innerHTML = `<p class="hint">${spareText(pic)}</p>`;
      return;
    }
    const r = checkPurchase(pic, cat, price);
    const catLine = r.left == null
      ? `${esc(cat?.name || 'That category')} has no budget, so only what you have to spare counts.`
      : `${esc(cat.name)} has ${r.left >= 0 ? `${fmtMoney(r.left)} left` : `${fmtMoney(-r.left)} over`} this month.`;
    if (r.fits) {
      const after = [];
      if (r.left != null) after.push(`${fmtMoney(r.left - price)} left in ${esc(cat.name)}`);
      if (pic.spare != null) after.push(`${fmtMoney(pic.spare - price)} to spare`);
      out.innerHTML = `<p class="afford-answer is-yes">Yes, it fits.</p>
        ${after.length ? `<p>After it: ${after.join(' and ')} this month.</p>` : ''}
        <p class="hint">${spareText(pic)} Nothing is saved: when you buy it, it comes in with your next bank file.</p>`;
      return;
    }
    const why = [];
    if (r.catShort) why.push(`${catLine} That's ${fmtMoney(r.catShort)} short.`);
    if (r.cashShort) why.push(`You have ${fmtMoney(Math.max(0, pic.spare))} to spare after bills and setting aside. That's ${fmtMoney(r.cashShort)} short.`);
    ways = {};
    const opts = [];
    const name = f.what.value.trim();

    // Pay with cash: it covers what the bank is short, but not a budget.
    if (r.cashShort && !r.catShort && pic.cash != null && pic.cash >= price) {
      opts.push(`<div class="way"><p><b>Pay with cash.</b> You have ${fmtMoney(pic.cash)} on hand, ${fmtMoney(pic.cash - price)} after it.</p></div>`);
    }

    // Wait.
    const day = fitsOn(pic, data(), cat, price, findPay(state.transactions, state.accounts, today));
    if (day) {
      ways.wait = day;
      opts.push(`<div class="way"><p><b>Wait until ${when(day, today)}.</b> ${r.cashShort ? 'Counting the pay Bearings expects by then' : `${esc(cat.name)}'s budget starts over`}${r.cashShort && r.catShort ? `, and ${esc(cat.name)}'s budget starting over` : ''}.</p>
        <button type="button" class="btn small" data-way="wait">Remind me then</button></div>`);
    }

    // Set aside each week.
    const weekly = suggestWeekly(price);
    opts.push(`<div class="way"><p><b>Set aside</b> <input name="weekly" class="money-input small" inputmode="decimal" value="${amountValue(weekly)}" aria-label="Amount a week"> <b>a week</b> <span class="weekly-when"></span></p>
      <button type="button" class="btn small" data-way="weekly">Plan it</button></div>`);

    // Take from another category, this month.
    if (r.catShort) {
      const from = cats().filter((c) => c.kind === 'spend' && c.id !== cat.id && (pic.catLeft.get(c.id) || 0) > 0);
      if (from.length) {
        opts.push(`<div class="way"><p><b>Take from</b> <select name="fromCat" aria-label="Category to take it from">${from.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${fmtMoney(pic.catLeft.get(c.id))} left)</option>`).join('')}</select> <b>this month.</b> <span class="from-note"></span></p>
          <button type="button" class="btn small" data-way="cat">Move it</button></div>`);
      }
    }

    // Take from a planned expense.
    if (r.cashShort) {
      const from = live('moneyPlans').filter((p) => p.kind === 'planned' && plannedHeld(p, pic.month) > 0 && monthsAfter(p, pic.month) > 0);
      if (from.length) {
        opts.push(`<div class="way"><p><b>Take from</b> <select name="fromPlan" aria-label="Planned expense to take it from">${from.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${fmtMoney(plannedHeld(p, pic.month))} set aside)</option>`).join('')}</select> <span class="plan-note"></span></p>
          <button type="button" class="btn small" data-way="plan">Take it</button></div>`);
      }
    }

    out.innerHTML = `<p class="afford-answer is-no">Not yet: ${fmtMoney(r.short)} short.</p>
      ${why.map((w) => `<p>${w}</p>`).join('')}
      <h3 class="sub-head">Ways to make it fit</h3>
      <div class="ways">${opts.join('')}</div>
      <p class="hint">Nothing changes until you pick one. ${spareText(pic)}</p>
      <p class="afford-done" aria-live="polite"></p>`;
    ways.price = price;
    ways.cat = cat;
    ways.name = name || 'it';
    ways.r = r;
    ways.pic = pic;
    notes();
  };

  // The small print that follows a choice in a way.
  const notes = () => {
    const today = todayKey();
    const w = form.querySelector('.weekly-when');
    if (w) {
      const v = parseMoney(f.weekly.value);
      w.textContent = v && v > 0 ? `You'd have it ${when(weeklyReady(today, ways.price, Math.abs(v)), today)}.` : '';
    }
    const fc = form.querySelector('.from-note');
    if (fc && f.fromCat) {
      const left = ways.pic.catLeft.get(f.fromCat.value) || 0;
      fc.textContent = left < ways.r.catShort ? `That covers ${fmtMoney(left)} of it.` : `Moves ${fmtMoney(ways.r.catShort)}; next month both are back to their usual budgets.`;
    }
    const pn = form.querySelector('.plan-note');
    if (pn && f.fromPlan) {
      const p = live('moneyPlans').find((x) => x.id === f.fromPlan.value);
      if (p) {
        const amt = Math.min(ways.r.cashShort, plannedHeld(p, ways.pic.month));
        const after = { ...p, taken: (p.taken || 0) + amt, takenIn: ways.pic.month };
        const next = nextMonthOf(ways.pic.month);
        pn.textContent = `${amt < ways.r.cashShort ? `That covers ${fmtMoney(amt)} of it.` : `${fmtMoney(amt)} now.`} It then needs ${fmtMoney(plannedFor(after, next))} a month instead of ${fmtMoney(plannedFor(p, next))}, to be ready by ${shortDate(p.date, today)}.`;
      }
    }
  };

  form.addEventListener('input', (e) => {
    if (['weekly'].includes(e.target.name)) notes();
    else draw();
  });
  form.addEventListener('change', (e) => {
    if (['fromCat', 'fromPlan'].includes(e.target.name)) notes();
    else if (e.target.name === 'cat') draw();
  });

  form.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-way]');
    if (!b) return;
    const was = form.querySelector('.afford-done');
    if (was) was.textContent = '';
    const today = todayKey();
    const done = (msg) => {
      const el = form.querySelector('.afford-done');
      if (el) el.textContent = `${msg}.`;
    };
    if (b.dataset.way === 'wait') {
      await withUndo(async () => {
        await save('tasks', {
          title: `Buy ${ways.name}`, categoryId: null, minutes: 30, days: [], window: null, deadline: null, untilDone: false,
          timeSensitive: false, scheduled: null, doneAt: null, repeat: null, on: ways.wait,
        });
        return `"Buy ${ways.name}" comes up ${when(ways.wait, today)}`;
      });
      done(`A task to buy it comes up ${when(ways.wait, today)}`);
    } else if (b.dataset.way === 'weekly') {
      const v = parseMoney(f.weekly.value);
      if (!v || v <= 0) return;
      const weekly = Math.abs(v);
      const ready = weeklyReady(today, ways.price, weekly);
      await withUndo(async () => {
        await save('moneyPlans', {
          kind: 'planned', name: ways.name === 'it' ? 'Purchase' : ways.name, amount: ways.price, date: ready,
          from: today.slice(0, 7), weekly, start: today, doneAt: null,
        });
        return `Planned: ${fmtMoney(weekly)} a week until ${shortDate(ready, today)}`;
      });
      done(`Added to Saving up. You'd have it ${when(ready, today)}`);
    } else if (b.dataset.way === 'cat') {
      const from = catById(f.fromCat.value);
      const amt = Math.min(ways.r.catShort, ways.pic.catLeft.get(from.id) || 0);
      await withUndo(async () => {
        await moveBudget(from, ways.cat, amt, ways.pic.month);
        return `Moved ${fmtMoney(amt)} from ${from.name} to ${ways.cat.name} this month`;
      });
      draw();
      done(`Moved ${fmtMoney(amt)} from ${from.name} this month`);
    } else if (b.dataset.way === 'plan') {
      const p = live('moneyPlans').find((x) => x.id === f.fromPlan.value);
      if (!p) return;
      const amt = Math.min(ways.r.cashShort, plannedHeld(p, ways.pic.month));
      await withUndo(async () => {
        await save('moneyPlans', { ...p, taken: (p.taken || 0) + amt, takenIn: ways.pic.month });
        return `Took ${fmtMoney(amt)} from ${p.name}`;
      });
      draw();
      done(`Took ${fmtMoney(amt)} from ${p.name}`);
    }
  });

  draw();
  f.price.focus();
}

// Moves part of one category's budget to another for this month only: next month, both are
// back to what they were.
async function moveBudget(from, to, amount, month) {
  const next = nextMonthOf(month);
  const recs = [];
  for (const [shown, delta] of [[from, -amount], [to, amount]]) {
    const c = { ...shown, ...state.moneyCats.find((x) => x.id === shown.id) }; // another device may have changed it since
    const budgets = { ...(c.budgets || {}) };
    if (!(next in budgets)) budgets[next] = budgetFor(c, next);
    budgets[month] = (budgetFor(c, month) || 0) + delta;
    recs.push({ ...c, budgets });
  }
  await saveMany('moneyCats', recs);
}
