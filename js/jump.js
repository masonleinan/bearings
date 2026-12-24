// Links from a task, a plan or a practice to what it comes from, and the way back: the Back link there, and
// the browser's own Back, return to the same place, with the same form open as it was.
//
// Each trip is kept only in memory. The browser's history, which is saved unencrypted, gets a random number.

import { state, uid, subscribe, getStatus } from './store.js';
import { originsOf, linksOf, pieceHome, statusOf } from './life.js';
import { esc, onAction, runAction, rerender, toast, dialog, isDirty, closeDialog, setAside, putBack, focusKey } from './ui.js';
import { leave, isBack, isWaiting, forget, quietly } from './aside.js';
import { icon } from './icons.js';

/* ---------- The links ---------- */

const find = (id) => [...state.life, ...state.tasks].find((r) => r.id === id && !r.deleted) || null;
const nameOf = (r) => r.title || r.name;
// The action that opens each kind of thing.
const OPENS = { task: 'edit-task', plan: 'lifeplan-edit', piece: 'fw-edit' };
const openerOf = ({ kind, id }) => [OPENS[kind], 'open-block'].map((a) => `[data-action="${a}"][data-id="${CSS.escape(id)}"]`).join(', ');

// Where a plan or a piece is: its screen, and what to go to there.
function placeOf(r) {
  return r.kind === 'plan' ? { page: 'plans', plan: r.id, el: `c-${r.id}` } : { page: pieceHome(r), el: `p-${r.id}` };
}

// A link to a plan or a piece, r, from the thing it's shown on (kind and id).
export function jumpLink(r, kind, id, cls = 'jump') {
  const out = statusOf(r) === 'retired' ? ' (taken out)' : '';
  return `<a class="${cls}" href="#${placeOf(r).page}" data-action="jump" data-id="${esc(r.id)}" data-value="${esc(`${kind} ${id}`)}"><span>${esc(nameOf(r))}${out}</span>${icon('right')}</a>`;
}

// What a task, a plan or a practice comes from, each a link, in rows that say what they are to it. Empty
// when it's linked to nothing.
let rowsMade = 0; // the same rows can be on the page and in a form in front of it
export function origins(kind, rec) {
  let rows;
  if (kind === 'piece') {
    const l = linksOf(state.life, rec.id);
    rows = [['Rests on', l.restsOn], ['Comes from', l.sources]];
  } else {
    const o = originsOf(state.life, kind === 'plan' ? { pieceIds: rec.frameworkIds } : rec);
    rows = [['Serves', o.plans], ['Lives out', o.practices], ['Comes from', o.beliefs]];
  }
  rows = rows.filter(([, list]) => list.length).map((r) => [...r, `from-${++rowsMade}`]);
  if (!rows.length) return '';
  return `<div class="origins" data-of="${esc(`${kind} ${rec.id}`)}">${rows.map(([label, list, id]) =>
    `<p role="group" aria-labelledby="${id}"><span class="label" id="${id}">${label}</span><span class="origin-links">${list.map((r) => jumpLink(r, kind, rec.id)).join('')}</span></p>`).join('')}</div>`;
}

/* ---------- Going there, and back ---------- */

const trips = new Map(); // by the number in the browser's history
const prepare = {}; // what a screen does before it's drawn for a trip to it
export const onArrive = (page, fn) => { prepare[page] = fn; };
const here = () => location.hash.slice(1) || 'today';
const byId = (id) => document.getElementById(id);
const view = () => byId('view');
const folds = () => [...view().querySelectorAll('details')];

// Locking lets go of the forms that were only being looked at. One with something typed in it is kept
// (aside.js), as when it's open while Bearings locks.
subscribe(() => {
  if (getStatus() === 'open') return;
  for (const t of trips.values()) if (t.form) t.form = { dirty: t.form.dirty };
});

// What the way back is called when it isn't to one thing.
const PLACES = { needs: 'What needs you', magnetism: 'Magnetism', plans: 'Plans' };

// to: { page, el, plan, needs }; from: { kind, id } of what you leave, for the way back; link: a selector for what
// was pressed, which gets the keyboard back.
export function travel(to, from, link = null) {
  const n = uid();
  const trip = { to, from, link, page: here(), scroll: window.scrollY, folds: folds().map((d) => d.open), form: setAside(), until: 0 };
  if (trip.form) {
    leave(from.kind, from.id, trip.form);
    // Closed, it gave the keyboard back to what opened it, unless that was drawn again meanwhile.
    trip.opener = focusKey(document.activeElement) || openerOf(from);
  }
  trips.set(n, trip);
  history.replaceState({ ...history.state, trip: n }, '');
  history.pushState({ from: n }, '', `#${to.page}`);
  prepare[to.page]?.(to);
  rerender();
}

onAction('jump', (el, e) => {
  if (e?.ctrlKey || e?.metaKey || e?.shiftKey) return; // to a new tab or window
  e?.preventDefault();
  const r = find(el.dataset.id);
  if (!r) return toast('That was deleted.');
  const [kind, id] = el.dataset.value.split(' ');
  travel(placeOf(r), { kind, id }, `[data-action="jump"][data-id="${CSS.escape(r.id)}"][data-value="${CSS.escape(el.dataset.value)}"]`);
});
onAction('trip-back', (el, e) => {
  if (e?.ctrlKey || e?.metaKey || e?.shiftKey) return;
  e?.preventDefault();
  if (trips.has(history.state?.from)) history.back();
});

// Whether this spot in the browser's history is one end of a trip.
export const onTrip = () => trips.has(history.state?.trip) || trips.has(history.state?.from);

// After each redraw: finishes a trip there or back, and keeps the Back link on the screen.
export function arrive() {
  if (getStatus() !== 'open' || document.body.classList.contains('gated')) return; // nothing opens over the lock screen
  const n = history.state?.trip;
  const back = trips.get(n);
  showWayBack(trips.get(history.state?.from)); // where one trip began can be where another led
  if (!back) return;
  // Something is half typed in a form opened over there: that comes first.
  if (isDirty()) return dialog().addEventListener('close', arrive, { once: true });
  trips.delete(n);
  comeBack(back);
}

function showWayBack(trip) {
  if (!trip || trip.to.page !== here() || view().querySelector('.trip-back')) return;
  const name = PLACES[trip.from.id] || nameOf(find(trip.from.id) || {});
  const words = name ? `Back to ${name}` : 'Back';
  const link = (cls) => `<a class="btn ${cls}" href="#${trip.page}" data-action="trip-back">${icon('left')}<span>${esc(words)}</span></a>`;
  view().querySelector('.page')?.insertAdjacentHTML('afterbegin', `<div class="trip-back">${link('')}</div>`);
  const el = byId(trip.to.el);
  if (!el) return;
  const box = el.closest('li') || el;
  // By keyboard the way back is also the next stop, not only at the top of the page.
  if (!el.matches('summary')) box.insertAdjacentHTML('afterbegin', link('trip-next'));
  if (trip.until && performance.now() > trip.until) return;
  for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  box.classList.add('is-here');
  if (!trip.until) {
    trip.until = performance.now() + 2500;
    box.scrollIntoView({ block: 'start', behavior: 'instant' });
    el.focus({ preventScroll: true });
  }
  setTimeout(() => box.classList.remove('is-here'), Math.max(0, trip.until - performance.now()));
}

function comeBack({ from, link, opener, scroll, folds: open, form }) {
  closeDialog();
  const now = folds();
  if (now.length === open.length) now.forEach((d, i) => { d.open = open[i]; });
  window.scrollTo({ top: scroll, behavior: 'instant' });
  if (!form) {
    if (link) view().querySelector(link)?.focus({ preventScroll: true });
    return;
  }
  const rec = find(from.id);
  if (!rec) {
    forget(from.kind, from.id);
    return toast('What you had open was deleted.');
  }
  // First what opened the form, so the keyboard is there again once it closes.
  view().querySelector(opener)?.focus({ preventScroll: true });
  const typed = isWaiting(from.kind, from.id);
  if (form.dirty && !typed) return; // what was typed was saved or dropped since, somewhere else
  // A task's form keeps how it was opened, so it's put back. The others are drawn again, as what they
  // list may have changed over there.
  if (!typed && form.nodes && from.kind === 'task' && form.at === rec.updatedAt) {
    putBack(form);
    isBack(from.kind, from.id, form);
  } else quietly(() => runAction(OPENS[from.kind], { dataset: { id: from.id } }));
  const block = dialog().querySelector('.origins');
  if (block) block.outerHTML = origins(from.kind, rec);
  if (link) dialog().querySelector(link)?.focus({ preventScroll: true });
}
