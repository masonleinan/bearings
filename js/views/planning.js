// What the Tasks and Plans screens share, as the two sides of Tasks & Planning: the switch between them,
// and what needs you (js/needs.js), all of it on Plans and in a line on Tasks.

import { state, subscribe, getStatus } from '../store.js';
import { needsYou, needWords, waitingFor, listed } from '../needs.js';
import { moneyCategories } from '../budget.js';
import { fmtMoney } from '../money.js';
import { esc, onAction, rerender } from '../ui.js';
import { icon } from '../icons.js';
import { jumpLink } from '../jump.js';

export const planTabs = (current) => `<nav class="seg plan-tabs" aria-label="Tasks and Plans">${[['tasks', 'Tasks'], ['plans', 'Plans']].map(([id, label]) =>
  `<a href="#${id}"${id === current ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;

const needs = (today) => needsYou(state, moneyCategories(state.moneyCats), today);

// On Tasks: a line that leads to it, when something is waiting.
export function needsLine(today) {
  const words = needWords(needs(today));
  return words ? `<a class="needs-line" href="#plans" data-action="needs-open"><span><b>What needs you:</b> ${esc(words)}</span>${icon('right')}</a>` : '';
}

// "Gym was missed 5 of the last 28 times", with the ones you skipped on purpose said apart.
function routineWords(r) {
  if (r.expected == null) return `${r.title} is ${r.lateDays} days past its day.`;
  return r.skipped
    ? `${r.title} was missed ${r.skipped} of the last ${r.expected} times${r.onPurpose ? `, and you skipped ${r.onPurpose} on purpose` : ''}.`
    : `You skipped ${r.title} on purpose ${r.onPurpose} of the last ${r.expected} times. Does it still fit?`;
}
const driftWords = (d) => [
  ...d.routines.map(routineWords),
  ...(d.spending ? [`Spending against it is ${fmtMoney(d.spending.recent)} in the last 30 days, against about ${fmtMoney(d.spending.usual)} a month before.`] : []),
].join(' ');

// Which lists of plans were asked to show all of them. Forgotten when Bearings locks.
const SHOWN = 3;
let whole = new Set();
subscribe(() => { if (getStatus() !== 'open') whole = new Set(); });
onAction('needs-more', (el) => {
  const { id } = el.dataset;
  whole.add(id);
  rerender();
  document.querySelectorAll(`#tree-look [data-list="${CSS.escape(id)}"] .btn`)[SHOWN]?.focus(); // the first that wasn't there
});

// On Plans: all of it, folded away until it's opened, so your plans stay on the first screen.
export function needsBlock(today, open) {
  const n = needs(today);
  const jump = (r) => jumpLink(r, 'page', 'needs', 'btn');
  // "1 more" takes as much room as the one it hides.
  const go = (plans, action, list) => {
    const shown = whole.has(list) || plans.length === SHOWN + 1 ? plans : plans.slice(0, SHOWN);
    const left = plans.length - shown.length;
    return `<span class="look-plans" data-list="${list}">${shown.map((p) =>
      `<button type="button" class="btn" data-action="${action}" data-id="${esc(p.id)}" data-value="look">${esc(p.title)}</button>`).join('')}${left
      ? `<button type="button" class="btn ghost" data-action="needs-more" data-id="${list}">Show ${left} more</button>` : ''}</span>`;
  };
  const notes = [];
  const q = n.question;
  if (q) {
    const noted = q.done && !q.done.skipped;
    notes.push(`<p><b>This week's question:</b> ${esc(q.piece.name)}${q.done ? ` <span class="hint">${noted ? 'Noted this week' : 'Skipped this week'}</span>` : ''}</p>
      <span class="look-plans"><button type="button" class="btn" data-action="reflect-open">${noted ? 'Edit note' : 'Write a note'}</button>
      ${q.done ? '' : '<button type="button" class="btn" data-action="reflect-skip">Not this week</button>'}</span>`);
  }
  const over = n.ended.length;
  if (over) notes.push(`<p>${over} plan${over === 1 ? '\'s' : 's\''} time is over: mark ${over === 1 ? 'it' : 'each'} done, carry it on, or drop it.</p>${go(n.ended, 'tree-go', 'ended')}`);
  const r = n.recheck.length;
  if (r) notes.push(`<p>${r} plan${r === 1 ? ' is' : 's are'} built on something you changed: check ${r === 1 ? 'it still fits' : 'each still fits'}.</p>${go(n.recheck.map((x) => x.plan), 'tree-go', 'recheck')}`);
  if (n.drifting.length) {
    notes.push(`<p><b>Drifting</b></p><ul role="list" class="look-each">${n.drifting.map((d) =>
      `<li><p>${esc(driftWords(d))}</p>${jump(d.piece)}</li>`).join('')}</ul>`);
  }
  const s = n.stalled.length;
  if (s) notes.push(`<p>${s} plan${s === 1 ? ' hasn\'t' : 's haven\'t'} moved in a month.</p>${go(n.stalled, 'tree-go', 'stalled')}`);
  if (n.pairs.length) {
    notes.push(`<p><b>Beliefs that pull against each other</b></p><ul role="list" class="look-each">${n.pairs.map(([a, b]) =>
      `<li class="look-plans">${jump(a)}<span>and</span>${jump(b)}</li>`).join('')}</ul>`);
  }
  const w = n.noFramework.length;
  if (w) notes.push(`<p>${w} plan${w === 1 ? ' isn\'t' : 's aren\'t'} built on a belief or practice yet.</p>${go(n.noFramework, 'lifeplan-edit', 'loose')}`);
  const unused = listed(n.unused.map((f) => f.name));
  if (unused) notes.push(`<p>Not used by any plan yet: ${esc(unused)}${/[.!?…]$/.test(unused) ? '' : '.'}</p>`);
  if (!notes.length) return '';
  const waiting = waitingFor(n).length; // a question already noted stays here to change, but isn't
  return `<details class="tree-look" id="tree-look" ${open ? 'open' : ''}><summary id="tree-look-s">${waiting ? `What needs you (${waiting})` : 'Nothing needs you now'}</summary>
    <ul role="list">${notes.map((x) => `<li>${x}</li>`).join('')}</ul></details>`;
}
