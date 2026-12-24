// Plans: your life on one line, left to right. What's behind you, Now, what's ahead, Someday.
// The stops and what's in them come from js/tree.js. Pressing a plan opens its editor
// (planedit.js); opening a stop shows everything in it below the line.

import { state, subscribe, getStatus } from '../store.js';
import {
  livePieces, statusOf, periodLabel, periodEnded, carriedPeriod, activePlans, taskProgress, changedUnder, moveWords,
} from '../life.js';
import { SHOW, treeStops, pastShown, stopOf, standing, findInTree, treeText, markWhen, whenUnder, whenWords, hitWords, pastWord, servesWords, endedByOf } from '../tree.js';
import { ruleOf } from '../repeat.js';
import { fmtMoney } from '../money.js';
import { goalShares, goalSaved, plannedHeld } from '../plans.js';
import { currentBalance } from '../budget.js';
import { todayKey } from '../dates.js';
import { esc, onAction, rerender, focusAfterRender } from '../ui.js';
import { icon } from '../icons.js';
import { origins, onArrive } from '../jump.js';
import { planTabs, needsBlock } from './planning.js';
import { practicesBlock } from './life.js';
import { onPlanSaved } from './planedit.js';
import { onPastSaved, hitLines } from './pastedit.js';

// Where you are on this screen. Kept while Bearings is unlocked, so a save doesn't move you.
//   open  the stop shown below the line: its key, null for none, undefined until you've chosen
//   at    the first stop in view, and how far past its start: { key, off }
//   find  what's typed in Find; null when it's closed
//   look  whether What needs you is open
const fresh = () => ({ open: undefined, at: null, find: null, text: false, look: false });
let view = fresh();
subscribe(() => { if (getStatus() !== 'open') view = fresh(); });

const paras = (text) => text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const stops = () => treeStops(state.life, todayKey());
const nameOf = (s) => (s.type === 'now' ? `Now, ${s.sub}` : s.label);
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const byId = (id) => document.getElementById(id);
// With room beside it, this month starts out open; on a phone it's one press away.
const openKey = (list) => {
  const key = view.open === undefined ? (matchMedia('(min-width: 761px)').matches ? 'now' : null) : view.open;
  return list.some((s) => s.key === key) ? key : null;
};

/* ---------- The line ---------- */

// What holds each thing to the line. It repeats in shape what's written beside it.
const TWIGS = {
  moving: '<path d="M0 6h14"/><circle cx="17" cy="6" r="4" class="full"/>',
  behind: '<path d="M0 6h9M9 1v10"/>',
  notStarted: '<path d="M0 6h12" class="dots"/><circle cx="17" cy="6" r="3.5"/>',
  unknown: '<path d="M0 6h20" class="dots"/>',
  past: '<path d="M0 6h14"/><circle cx="16" cy="6" r="3" class="full"/>',
  change: '<path d="M0 6h11"/><path d="m16 1 5 5-5 5-5-5Z"/>',
};
const twig = (key) => `<svg class="twig" viewBox="0 0 22 12" aria-hidden="true" focusable="false">${TWIGS[key]}</svg>`;

// One thing hanging from a stop: its name, then a line about it, all one button.
const hang = ({ id, action, twigKey, title, word = '', line = '', after = '' }) => `<li class="${isQuiet(twigKey)}">${twig(twigKey)}
    <button type="button" class="hang" id="t-${esc(id)}" data-action="${action}" data-id="${esc(id)}">
      <span class="hang-title">${esc(title)}</span><span class="sr-only">. </span>
      <span class="hang-line">${word ? `<b>${esc(word)}.</b> ` : ''}${esc(line)}</span></button>${after}</li>`;
// "Not known" stays quiet, so what is known stands out.
const isQuiet = (key) => (key === 'unknown' ? ' is-quiet' : '');

function planHang(p, today) {
  const s = standing(p, state, today);
  return hang({
    id: p.id, action: 'lifeplan-edit', twigKey: s.key, title: p.title, word: s.word, line: s.why,
    after: periodEnded(p, today) ? `<button type="button" class="btn hang-act" data-action="tree-go" data-id="${esc(p.id)}" aria-label="${esc(`Close or carry on: ${p.title}`)}">Close or carry on</button>` : '',
  });
}
function pastHang(x, s) {
  const when = s.type === 'decade' ? markWhen : whenUnder;
  if (x.type === 'change') return hang({ id: x.rec.id, action: 'change-edit', twigKey: 'change', title: x.rec.title, word: 'Something changed', line: when(x.rec) });
  if (x.type === 'mark') return hang({ id: x.rec.id, action: 'mark-edit', twigKey: 'past', title: x.rec.title, line: when(x.rec) });
  return hang({ id: x.rec.id, action: 'lifeplan-edit', twigKey: 'past', title: x.rec.title, word: pastWord(x), line: when({ on: x.on }) });
}

// alone: the only stop, with nothing in it to open yet.
function stopItem(s, open, today, alone) {
  const isPast = ['decade', 'year', 'sofar'].includes(s.type);
  const more = (words) => `<li class="hang-more"><button type="button" class="btn" id="m-${s.key}" data-action="tree-show" data-id="${s.key}" aria-label="${esc(`${words}, ${nameOf(s)}`)}">${esc(words)}</button></li>`;
  let items;
  if (isPast) {
    const { named, counts } = pastShown(s);
    items = named.map((x) => pastHang(x, s)).join('') + (counts.length ? more(counts.join(', ')) : '');
  } else {
    const max = s.type === 'now' ? SHOW.now : SHOW.stop;
    // "1 more" takes as much room as the one it hides.
    const shown = s.plans.length === max + 1 ? s.plans : s.plans.slice(0, max);
    items = shown.map((p) => planHang(p, today)).join('') + (s.plans.length > shown.length ? more(`${s.plans.length - shown.length} more`) : '');
  }
  const name = `<span><b>${esc(s.label)}</b>${s.sub ? `<span class="sr-only">, </span><span class="stop-sub">${esc(s.sub)}</span>` : ''}</span>`;
  return `<li class="stop-col is-${s.type}${isPast ? ' is-lived' : ''}${open ? ' is-open' : ''}" data-stop="${s.key}">
    <h3>${items || !alone ? `<button type="button" class="stop-name" id="s-${s.key}" data-action="tree-open" data-id="${s.key}" aria-expanded="${open}">${name}${icon('down')}</button>` : `<span class="stop-name">${name}</span>`}</h3>
    <span class="line" aria-hidden="true"><span class="node"></span></span>
    ${items ? `<ul role="list" class="hangs">${items}</ul>` : '<p class="hang-none">Nothing planned for this month.</p>'}
  </li>`;
}

function trunk(list, open, today) {
  const cols = [];
  const items = [];
  for (const s of list) {
    if (s.gap) {
      cols.push('var(--gap-col)');
      items.push(`<li class="gap-col${s.gap.behind ? ' is-lived' : ''}"><span class="line" aria-hidden="true"></span><p>${esc(s.gap.words)}</p></li>`);
    }
    cols.push('minmax(var(--stop-col), 1fr)');
    items.push(stopItem(s, s.key === open, today, list.length === 1));
  }
  return `<h2 class="sr-only">Your plans in time order</h2>
    <div class="trunk-box"><ol role="list" class="trunk" style="grid-template-columns: ${cols.join(' ')}">${items.join('')}</ol></div>`;
}

/* ---------- Everything in one stop, below the line ---------- */

// Linked money goals and planned expenses, with how far along each is.
function moneyProgress(planId, month) {
  const goals = state.moneyPlans.filter((m) => !m.deleted && m.kind === 'goal');
  const shares = goalShares(goals);
  const out = [];
  for (const m of state.moneyPlans.filter((x) => !x.deleted && (x.planIds || []).includes(planId))) {
    if (m.kind === 'goal') {
      const a = state.accounts.find((x) => x.id === m.accountId && !x.deleted);
      const b = a ? currentBalance(a, state.transactions) : null;
      const saved = goalSaved(b ? b.amount : null, shares.get(m.id) || 0);
      out.push({ title: m.name, line: saved == null ? `Goal: ${fmtMoney(m.target)}` : `${fmtMoney(saved)} of ${fmtMoney(m.target)} saved` });
    } else if (m.kind === 'planned') {
      out.push({ title: m.name, line: m.doneAt ? 'Paid' : `${fmtMoney(plannedHeld(m, month))} of ${fmtMoney(m.amount)} set aside` });
    }
  }
  return out;
}

function linkedList(p, month) {
  const tasks = taskProgress(p.id, state.tasks, month, (t) => !!ruleOf(t)).map((g) => ({
    title: g.title,
    line: g.repeating ? `${g.doneThisMonth} done this month` : g.done && !g.open ? 'Done' : 'To do',
  }));
  const items = [...tasks, ...moneyProgress(p.id, month)];
  if (!items.length) return '<p class="hint">Edit it to link its tasks and money goals, so this can tell how it\'s going.</p>';
  return `<ul role="list" class="plan-links">${items.map((i) => `<li><span>${esc(i.title)}</span><span class="hint">${esc(i.line)}</span></li>`).join('')}</ul>`;
}

function planCard(p, today) {
  const parent = servesWords(p, state.life);
  const under = activePlans(state.life).filter((x) => x.parentId === p.id);
  const ended = periodEnded(p, today);
  const changed = changedUnder(p, livePieces(state.life));
  const s = standing(p, state, today);
  return `<li class="plan-card" id="c-${esc(p.id)}" tabindex="-1">
    <header class="plan-head">
      <div><h3>${esc(p.title)}</h3><span class="plan-when">${esc(periodLabel(p))}</span></div>
      <button type="button" class="btn" data-action="lifeplan-edit" data-id="${esc(p.id)}" id="e-${esc(p.id)}" aria-label="${esc(`Edit ${p.title}`)}">Edit</button>
    </header>
    <p class="plan-stand${isQuiet(s.key)}">${twig(s.key)}<span><b>${s.word}.</b> ${esc(s.why)}</span></p>
    ${p.done ? `<div class="plan-done"><span class="label">Done looks like</span><div class="life-text">${paras(p.done)}</div></div>` : ''}
    ${parent ? `<p class="plan-meta"><span class="label">Serves</span> ${esc(parent)}</p>` : ''}
    ${under.length ? `<p class="plan-meta"><span class="label">Served by</span> ${under.map((x) => esc(x.title)).join(', ')}</p>` : ''}
    ${origins('plan', p) || '<p class="plan-meta">Not built on a belief or practice yet</p>'}
    ${moveWords(p) ? `<p class="plan-meta">${esc(moveWords(p))}</p>` : ''}
    ${linkedList(p, today.slice(0, 7))}
    ${changed.length ? `<div class="plan-review" role="group" aria-label="${esc(`Check it still fits: ${p.title}`)}">
      <span>${changed.every((f) => statusOf(f) === 'retired') ? 'You took out' : 'You changed'} ${esc(changed.map((f) => f.name).join(' and '))}. Does this plan still fit?</span>
      <button type="button" class="btn" data-action="plan-fits" data-id="${esc(p.id)}">Still fits</button>
      <button type="button" class="btn" data-action="lifeplan-edit" data-id="${esc(p.id)}" data-value="review">Edit it</button>
    </div>` : ''}
    ${ended ? `<div class="plan-review" role="group" aria-label="${esc(`Its time is over: ${p.title}`)}">
      <button type="button" class="btn" data-action="plan-close" data-id="${esc(p.id)}" data-value="done">Mark done</button>
      <button type="button" class="btn" data-action="plan-carry" data-id="${esc(p.id)}">Carry on to ${esc(periodLabel({ ...p, period: carriedPeriod(p, today) }).replace(/^By /, ''))}</button>
      <button type="button" class="btn" data-action="plan-close" data-id="${esc(p.id)}" data-value="dropped">Drop it</button>
    </div>` : ''}
  </li>`;
}

function pastRow(x) {
  const r = x.rec;
  const isPlan = x.type === 'done' || x.type === 'dropped';
  const ender = endedByOf(r) ? state.life.find((c) => c.id === endedByOf(r) && !c.deleted)?.title : null;
  const did = x.type === 'change' ? hitLines(r) : [];
  const action = isPlan ? 'lifeplan-edit' : x.type === 'change' ? 'change-edit' : 'mark-edit';
  return `<li class="past-row" id="c-${esc(r.id)}" tabindex="-1">
    ${twig(x.type === 'change' ? 'change' : 'past')}
    <div><b>${esc(r.title)}</b>
      <span class="past-when">${x.type === 'mark' ? '' : `${pastWord(x)}, `}${esc(isPlan ? `${whenWords(x.on)}.` : markWhen(r))}</span>
      ${r.note ? `<div class="life-text">${paras(r.note)}</div>` : ''}
      ${did.length ? `<ul class="change-did">${did.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      ${x.type === 'change' && hitWords(r) ? `<p class="past-when">${esc(hitWords(r))}</p>` : ''}
      ${isPlan ? `<span class="past-when">It was for ${esc(periodLabel(r).replace(/^By /, '').replace('Someday', 'someday'))}.${ender ? ` What changed: ${esc(ender)}.` : ''} ${esc(moveWords(r))}</span>` : ''}</div>
    <button type="button" class="btn" id="e-${esc(r.id)}" data-action="${action}" data-id="${esc(r.id)}" aria-label="${esc(`Edit ${r.title}`)}">Edit</button>
  </li>`;
}

function panel(s, today) {
  const isPast = ['decade', 'year', 'sofar'].includes(s.type);
  let body = '';
  if (s.type === 'decade') {
    const years = [...new Set(s.past.map((x) => String(x.on).slice(0, 4)))];
    body = years.map((y) => `<h3 class="past-year">${esc(y)}</h3><ul role="list" class="past-list">${s.past.filter((x) => String(x.on).startsWith(y)).map(pastRow).join('')}</ul>`).join('');
  } else if (isPast) body = `<ul role="list" class="past-list">${s.past.map(pastRow).join('')}</ul>`;
  else if (s.plans.length) body = `<ul role="list" class="plan-list">${s.plans.map((p) => planCard(p, today)).join('')}</ul>`;
  else body = '<p class="hint">Nothing planned for this month.</p>';
  return `<section class="stop-panel" id="tree-panel" aria-labelledby="tree-panel-h">
    <header><h2 id="tree-panel-h" tabindex="-1">${esc(nameOf(s))}</h2>
      <span class="stop-count">${plural(isPast ? s.past.length : s.plans.length, isPast ? 'thing' : 'plan')}</span>
      ${isPast && s.type !== 'decade' ? `<button type="button" class="btn" data-action="mark-add" data-value="${s.from}">${icon('plus')}Add to ${s.from}</button>` : ''}
      <button type="button" class="btn" data-action="tree-close">Close</button></header>
    ${body}
  </section>`;
}

/* ---------- Above the line ---------- */

function results(list) {
  if (!view.find?.trim()) return '<p class="hint" role="status">Finds plans, your past and what changed, by any word or year.</p>';
  const found = findInTree(list, view.find);
  if (!found.length) return `<p class="hint" role="status">Nothing has "${esc(view.find.trim())}" in it.</p>`;
  const shown = found.slice(0, 8);
  return `<p class="hint" role="status">${found.length === 1 ? '1 match' : `${found.length} matches`}${found.length > shown.length ? `, the first ${shown.length} shown. Add a word to narrow it.` : ''}</p>
    <ul role="list">${shown.map((f) => `<li><button type="button" class="find-hit" data-action="tree-go" data-id="${esc(f.id)}" data-value="find"><b>${esc(f.title)}</b><span class="sr-only">. </span><span>${esc(f.when)}</span></button></li>`).join('')}</ul>`;
}

function textBlock(list, today) {
  return `<section class="tree-text" aria-labelledby="tree-text-h"><h2 id="tree-text-h">Your plans as text</h2>
    ${treeText(list, state, today).map((s) => `${s.gap ? `<p class="hint">${esc(s.gap)}</p>` : ''}<h3>${esc(s.heading)}</h3>
      ${s.lines.length ? `<ul>${s.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p>Nothing planned for this month.</p>'}`).join('')}
  </section>`;
}

export function render(ctx) {
  const list = stops();
  const empty = list.length === 1 && !list[0].plans.length;
  const open = openKey(list);
  const add = `<button type="button" class="btn primary" data-action="lifeplan-add">${icon('plus')}Add a plan</button>`;
  const past = `<button type="button" class="btn" data-action="mark-add">${icon('plus')}From your past</button>
      <button type="button" class="btn" data-action="change-add">${icon('plus')}Something changed</button>`;
  return `<section class="page page-plans">
    <header class="page-head">
      <div><h1>Tasks &amp; Planning</h1><p class="lede">Your life in time order: what's behind you, now, and what's ahead.</p></div>
      ${planTabs('plans')}
    </header>
    ${needsBlock(ctx.today, view.look)}
    ${empty ? `<div class="tree-empty">
      ${trunk(list, null, ctx.today)}
      <p>This line starts with one plan, or one thing from your past. Everything you add finds its own place on it.</p>
      <div class="tree-acts">${add}${past}</div>
    </div>` : `
    <div class="tree-bar">
      ${view.text ? '' : `<div class="tree-moves" role="group" aria-label="Move along the line">
        <button type="button" class="btn" id="tree-back" data-action="tree-step" data-value="-1">${icon('left')}Earlier</button>
        <button type="button" class="btn" id="tree-now" data-action="tree-now">Now</button>
        <button type="button" class="btn" id="tree-on" data-action="tree-step" data-value="1">Later${icon('right')}</button>
      </div>`}
      <div class="tree-tools">
        <button type="button" class="btn" id="tree-find-b" data-action="tree-find" aria-expanded="${view.find !== null}">${icon('search')}Find</button>
        <button type="button" class="btn" id="tree-text-b" data-action="tree-text" aria-pressed="${view.text}">Read as text</button>
      </div>
    </div>
    ${view.find === null ? '' : `<div class="tree-find" role="search">
      <label for="tree-find">Find in your plans and your past</label>
      <input id="tree-find" type="search" autocomplete="off" value="${esc(view.find)}">
      <div id="tree-found">${results(list)}</div>
    </div>`}
    ${view.text ? textBlock(list, ctx.today) : `
      <p class="tree-where" id="tree-where"></p><p class="sr-only" role="status" id="tree-said"></p>
      <div class="tree-jumps">${[list[0].key === 'now' ? null : ['past', 'Go to your past'], ['now', 'Go to Now'], ['after', 'Go past the line']]
        .filter(Boolean).map(([v, l]) => `<button type="button" class="btn" data-action="tree-jump" data-value="${v}">${l}</button>`).join('')}</div>
      ${trunk(list, open, ctx.today)}
      <p class="tree-key">Solid line: lived. Dashed line: planned. Press a name to change it, or a time to see all of it.</p>`}
    <div class="tree-acts" id="tree-acts">${add}${past}</div>
    ${open && !view.text ? panel(list.find((s) => s.key === open), ctx.today) : ''}`}
    ${practicesBlock()}
  </section>`;
}

/* ---------- Moving along the line ---------- */

const box = () => document.querySelector('.trunk-box');
const cols = () => [...document.querySelectorAll('.stop-col')];
const inset = (b) => parseFloat(getComputedStyle(b).paddingLeft) || 0;
const placeOf = (b, col) => Math.max(0, Math.min(col.offsetLeft - inset(b), b.scrollWidth - b.clientWidth));

// The stops in view when the line is scrolled to left: [first, last], by number.
function inView(b, left, list) {
  const from = left + inset(b) - 4;
  const to = left + b.clientWidth;
  const seen = list.map((c, i) => (c.offsetLeft >= from && c.offsetLeft + Math.min(c.offsetWidth, 160) <= to ? i : -1)).filter((i) => i >= 0);
  if (seen.length) return [seen[0], seen.at(-1)];
  const near = Math.max(0, list.findLastIndex((c) => c.offsetLeft <= from + 4));
  return [near, near];
}
const colName = (c) => c.querySelector('.stop-name b').textContent;
function whereWords(b, left, list) {
  const [a, z] = inView(b, left, list);
  const rest = [a ? `${plural(a, 'stop')} earlier` : '', list.length - 1 - z ? `${plural(list.length - 1 - z, 'stop')} later` : ''].filter(Boolean).join(', ');
  return `Showing ${colName(list[a])}${z > a ? ` through ${colName(list[z])}` : ''}. ${rest ? `${rest}.` : 'That\'s all of it.'}`;
}

function showWhere(left) {
  const b = box();
  if (!b) return;
  const at = left ?? b.scrollLeft;
  const list = cols();
  byId('tree-where')?.replaceChildren(whereWords(b, at, list));
  const end = b.scrollWidth - b.clientWidth;
  byId('tree-back')?.setAttribute('aria-disabled', String(at <= 2));
  byId('tree-on')?.setAttribute('aria-disabled', String(at >= end - 2));
}

// Where a smooth move is headed, so a quick second press counts from there and not from partway.
let goal = null;
const leftNow = (b) => (goal && performance.now() < goal.until ? goal.left : b.scrollLeft);

function scrollTo(left, { say = false, jump = false } = {}) {
  const b = box();
  goal = { left, until: performance.now() + 700 };
  b.scrollTo({ left, behavior: jump || calm() ? 'instant' : 'smooth' });
  showWhere(left);
  if (say) byId('tree-said').textContent = whereWords(b, left, cols());
}

// Now, with the stop before it still in view when there's room for both.
function nowPlace(b) {
  const list = cols();
  const i = list.findIndex((c) => c.dataset.stop === 'now');
  const back = i > 0 && b.clientWidth >= list[i].offsetWidth * 2.5 ? list[i - 1] : list[i];
  return placeOf(b, back);
}

export function after() {
  goal = null;
  const find = byId('tree-find');
  if (find) {
    find.addEventListener('input', () => {
      view.find = find.value;
      byId('tree-found').innerHTML = results(stops());
    });
    find.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      closeFind();
    });
  }
  byId('tree-panel')?.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeStop(); } });
  byId('tree-look')?.addEventListener('toggle', (e) => { view.look = e.target.open; });
  const b = box();
  if (!b) return;
  const col = view.at && cols().find((c) => c.dataset.stop === view.at.key);
  b.scrollLeft = col ? col.offsetLeft + view.at.off : nowPlace(b);
  showWhere();
  b.addEventListener('scroll', () => {
    if (!b.isConnected) return;
    const near = cols().findLast((c) => c.offsetLeft <= b.scrollLeft + inset(b) + 4) || cols()[0];
    view.at = { key: near.dataset.stop, off: b.scrollLeft - near.offsetLeft };
    showWhere(leftNow(b));
  }, { passive: true });
  // By keyboard, a time that's partly past the edge comes all the way in, so its name can be read.
  b.addEventListener('focusin', (e) => {
    if (!e.target.matches(':focus-visible')) return;
    const r = e.target.getBoundingClientRect();
    const v = b.getBoundingClientRect();
    if (r.left < v.left || r.right > v.right) scrollTo(placeOf(b, e.target.closest('.stop-col')), { jump: true });
  });
  // Moving it by hand is no longer headed anywhere.
  for (const type of ['pointerdown', 'wheel', 'touchstart']) b.addEventListener(type, () => { goal = null; }, { passive: true });
}

onAction('tree-step', (el) => {
  if (el.getAttribute('aria-disabled') === 'true') {
    byId('tree-said').textContent = el.dataset.value === '1' ? 'Nothing later than this.' : 'Nothing earlier than this.';
    return;
  }
  const b = box();
  const list = cols();
  const [a, z] = inView(b, leftNow(b), list);
  // On by as many as show, less one, so there's always something you've already seen.
  const by = Math.max(1, z - a) * Number(el.dataset.value);
  scrollTo(placeOf(b, list[Math.max(0, Math.min(list.length - 1, a + by))]), { say: true });
});
onAction('tree-now', () => scrollTo(nowPlace(box()), { say: true }));
// By keyboard: straight to Now or the latest of your past, not through every stop on the way.
onAction('tree-jump', (el) => {
  if (el.dataset.value === 'after') return document.querySelector('#tree-acts button').focus();
  const list = cols();
  const now = list.findIndex((c) => c.dataset.stop === 'now');
  const col = list[el.dataset.value === 'now' ? now : Math.max(0, now - 1)];
  bringIn(col.dataset.stop);
  land(col.querySelector('.stop-name'));
});

/* ---------- Opening a stop, and going to one thing ---------- */

// Brings a heading or a card into view when it's off screen or near the bottom, and moves the keyboard
// to it. Something on the line comes in with its time's name above it, when both fit.
function land(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  const r = el.getBoundingClientRect();
  const name = el.closest('.stop-col')?.querySelector('.stop-name');
  if (name) {
    const top = name.getBoundingClientRect().top - 12;
    const below = r.bottom + 12 - innerHeight + (parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0);
    if (top < 0 || below > 0) window.scrollBy({ top: Math.min(Math.max(top, below), r.top - 12), behavior: calm() ? 'instant' : 'smooth' });
    return;
  }
  if (r.top < 12 || r.top > innerHeight * 0.55) el.scrollIntoView({ block: 'start', behavior: calm() ? 'instant' : 'smooth' });
}
function bringIn(key) {
  const b = box();
  const col = cols().find((c) => c.dataset.stop === key);
  if (!b || !col) return;
  const [a, z] = inView(b, leftNow(b), cols());
  const i = cols().indexOf(col);
  if (i < a || i > z) scrollTo(placeOf(b, col), { jump: true });
}
function openStop(key, target = 'tree-panel-h') {
  view.open = key;
  view.text = false;
  rerender();
  bringIn(key);
  land(byId(target) || byId('tree-panel-h'));
}

onAction('tree-open', (el) => {
  const key = el.dataset.id;
  if (openKey(stops()) !== key) return openStop(key);
  view.open = null;
  rerender();
});
onAction('tree-show', (el) => openStop(el.dataset.id));
function closeStop() {
  const key = openKey(stops());
  view.open = null;
  rerender();
  bringIn(key);
  land(byId(`s-${key}`));
}
onAction('tree-close', closeStop);
// To one plan, mark or change, with its stop opened.
onAction('tree-go', (el) => {
  const s = stopOf(stops(), el.dataset.id);
  if (s) openStop(s.key, `c-${el.dataset.id}`);
});

// Coming here through a link: to one plan, with its stop opened, or to what needs you.
onArrive('plans', (to) => {
  if (to.needs) view.look = true;
  const s = to.plan && stopOf(stops(), to.plan);
  if (!s) return;
  view.open = s.key;
  view.text = false;
  view.at = { key: s.key, off: 0 };
});
onAction('needs-open', (el, e) => {
  if (e?.ctrlKey || e?.metaKey || e?.shiftKey) return;
  view.look = true;
  focusAfterRender('tree-look-s');
});

function closeFind() {
  view.find = null;
  rerender();
  byId('tree-find-b')?.focus();
}
onAction('tree-find', () => {
  if (view.find !== null) return closeFind();
  view.find = '';
  rerender();
  byId('tree-find')?.focus();
});
onAction('tree-text', () => {
  view.text = !view.text;
  rerender();
});

// After a save or an undo, the keyboard goes to the thing itself, wherever it now is on the line. Once
// it's gone, to the time it was in, or Now when that's gone too.
function settle(id, how) {
  if (location.hash !== '#plans') return;
  const list = stops();
  const s = stopOf(list, id);
  if (view.text && byId('tree-text-b')) return byId('tree-text-b').focus();
  if (how === 'acted') return land(byId(`c-${id}`) || byId('tree-panel-h') || byId('s-now'));
  if (!s) {
    const was = stopOf(treeStops(state.life.map((r) => (r.id === id ? { ...r, deleted: false } : r)), todayKey()), id)?.key;
    const key = list.some((x) => x.key === was) ? was : 'now';
    if (openKey(list) === key && byId('tree-panel-h')) return land(byId('tree-panel-h'));
    bringIn(key);
    return land(byId(`s-${key}`) || document.querySelector('.tree-acts button'));
  }
  bringIn(s.key);
  if (openKey(list) === s.key && byId(`e-${id}`)) return land(byId(`e-${id}`));
  land(byId(`t-${id}`) || byId(`m-${s.key}`) || byId(`s-${s.key}`));
}
onPlanSaved(settle);
onPastSaved(settle);
