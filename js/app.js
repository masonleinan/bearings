// Starts Bearings: shows the lock screen until it's unlocked, then draws the current screen
// and redraws on change. Locks itself after a stretch of not being used.

import './common.js';
import * as today from './views/today.js';
import * as week from './views/week.js';
import * as month from './views/month.js';
import * as year from './views/year.js';
import * as tasks from './views/tasks.js';
import * as money from './views/money.js';
import { keepUp } from './views/plans.js';
import * as categories from './views/categories.js';
import * as plans from './views/life.js';
import * as records from './views/records.js';
import * as settings from './views/settings.js';
import * as gate from './views/lock.js';
import { init, subscribe, getStatus, lock, state } from './store.js';
import * as sync from './sync.js';
import * as google from './google.js';
import * as notify from './notify.js';
import { esc, runAction, setRenderer, takePendingFocus, dialog, closeDialog } from './ui.js';
import { icon } from './icons.js';
import { todayKey, nowMinutes } from './dates.js';

const VIEWS = { today, week, month, year, tasks, money, plans, records, categories, settings };
const TITLES = { today: 'Today', week: 'Week', month: 'Month', year: 'Year', tasks: 'Tasks', money: 'Money', plans: 'Plans', records: 'Records', categories: 'Categories', settings: 'Settings' };
// Week, Month and Year sit under one item in the main menu.
const NAV_OF = { month: 'week', year: 'week' };
const main = document.getElementById('view');
let current = null;
let stamp = '';

const routeName = () => {
  const r = location.hash.slice(1);
  return VIEWS[r] ? r : 'today';
};

document.querySelectorAll('[data-icon]').forEach((a) => a.insertAdjacentHTML('afterbegin', icon(a.dataset.icon)));

// A selector that finds the same control again after the screen is redrawn.
function focusKey(el) {
  if (!el || el === main || !main.contains(el)) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.name && el.value) return `[name="${CSS.escape(el.name)}"][value="${CSS.escape(el.value)}"]`;
  const { action, id, value, date } = el.dataset;
  if (!action) return null;
  let sel = `[data-action="${action}"]`;
  if (id) sel += `[data-id="${CSS.escape(id)}"]`;
  if (date) sel += `[data-date="${CSS.escape(date)}"]`;
  if (value) sel += `[data-value="${CSS.escape(value)}"]`;
  return sel;
}

function renderGate() {
  if (dlg.open) closeDialog();
  document.body.classList.add('gated');
  main.innerHTML = gate.render();
  gate.after(main);
  document.title = 'Bearings';
  current = 'gate';
}

let askedToPersist = false;

function render() {
  if (getStatus() === 'loading') return;
  if (gate.active()) return renderGate();
  if (current === 'gate') lastActive = Date.now(); // just unlocked
  document.body.classList.remove('gated');
  if (!askedToPersist) {
    // Asks the browser not to clear Bearings' storage when space runs low.
    askedToPersist = true;
    navigator.storage?.persist?.().catch(() => {});
  }
  if (week.isDragging()) return;
  const name = routeName();
  const changed = name !== current;
  const key = changed ? null : focusKey(document.activeElement);
  const ctx = { today: todayKey(), nowMin: nowMinutes() };
  stamp = `${ctx.today} ${ctx.nowMin}`;

  main.innerHTML = VIEWS[name].render(ctx);
  VIEWS[name].after?.(main, ctx);
  keepUp(); // reminder tasks for bills and planned expenses

  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === (NAV_OF[name] || name)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = `${TITLES[name]}, Bearings`;

  const pending = takePendingFocus();
  const target = (pending && document.getElementById(pending)) || (key && main.querySelector(key));
  if (target) {
    target.focus({ preventScroll: !pending });
    if (pending && target.select && target.value) target.select();
  } else if (changed && current !== null) {
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
  current = name;
}

/* ---------- Events ---------- */

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  runAction(el.dataset.action, el, e);
});

document.addEventListener('keydown', (e) => {
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t.matches?.('[role="button"][data-action]')) {
    e.preventDefault();
    runAction(t.dataset.action, t, e);
  } else if (e.key === 'Enter' && t.matches?.('.cat-name')) {
    e.preventDefault();
    t.blur();
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!form.dataset.form) return;
  e.preventDefault();
  runAction(`form:${form.dataset.form}`, form, e);
});

document.addEventListener('change', (e) => {
  const el = e.target.closest?.('[data-change]');
  if (el) runAction(`change:${el.dataset.change}`, el, e);
});

// Close the dialog on a click outside it (press and release both on the backdrop).
const dlg = dialog();
let downOnBackdrop = false;
dlg.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === dlg; });
dlg.addEventListener('click', (e) => {
  if (e.target === dlg && downOnBackdrop) closeDialog();
});
dlg.addEventListener('close', () => { dlg.innerHTML = ''; });

/* ---------- Locking after a stretch of not using it ---------- */

let lastActive = Date.now();
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  document.addEventListener(type, () => { lastActive = Date.now(); }, { capture: true, passive: true });
}

function lockIfIdle() {
  if (getStatus() !== 'open') return false;
  const minutes = Number(state.settings.lockAfter) || 15;
  if (Date.now() - lastActive < minutes * 60000) return false;
  closeDialog();
  lock();
  return true;
}
setInterval(lockIfIdle, 15000);

// Keep "now" current on the screens that show it, without disturbing typing.
setInterval(() => {
  if (gate.active() || dlg.open || !['today', 'week', 'month'].includes(routeName())) return;
  const a = document.activeElement;
  if (a && main.contains(a) && a.matches('input, select, textarea')) return;
  if (`${todayKey()} ${nowMinutes()}` !== stamp) render();
}, 30000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || lockIfIdle()) return;
  if (!gate.active() && !dlg.open) render();
});

window.addEventListener('hashchange', render);
setRenderer(render);
subscribe(render);

// Settings shows how sync is going. Redraw it when that changes, unless something there is in use.
let syncText = '';
const redrawSettings = () => {
  if (routeName() !== 'settings' || gate.active() || dlg.open) return;
  const n = notify.status();
  const text = `${sync.describe()}|${google.describe()}|${google.describeAlerts()}|${google.describeSchool()}|${n.on}|${n.problem}|${JSON.stringify(n.delivery)}`;
  if (text === syncText) return;
  syncText = text;
  const a = document.activeElement;
  if (a && main.contains(a) && a.matches('input, select, textarea')) return;
  render();
};
sync.subscribe(redrawSettings);
google.subscribe(redrawSettings);
notify.subscribe(redrawSettings);

// Today shows unread school email. Redraw it when that changes, unless something there is in use.
let schoolText = '';
google.subscribe(() => {
  const s = google.schoolInfo();
  const text = s ? `${s.unread}|${s.items.map((i) => i.id).join(',')}` : '';
  if (text === schoolText) return;
  schoolText = text;
  if (routeName() !== 'today' || gate.active() || dlg.open) return;
  const a = document.activeElement;
  if (a && main.contains(a) && a.matches('input, select, textarea')) return;
  render();
});

// If storage takes a while (an older copy open in another tab or window), say why.
const slow = setTimeout(() => {
  if (getStatus() !== 'loading') return;
  main.innerHTML = `<section class="gate"><h1>Bearings is waiting</h1>
    <p class="lede">An older copy of Bearings is open in another tab or window. Close it, and this one will open.</p></section>`;
  document.body.classList.add('gated');
}, 2500);

init()
  .then(() => sync.init())
  .then(() => notify.init())
  .then(() => google.init())
  .then(() => {
    clearTimeout(slow);
    render();
  })
  .catch((err) => {
    clearTimeout(slow);
    main.innerHTML = `<section class="page"><h1>Bearings couldn't open its storage</h1>
      <p class="lede">${esc(err?.message || String(err))}</p>
      <p>Private browsing windows can block storage. Try a normal window.</p></section>`;
  });

// Lets Bearings open offline and install to the home screen (needs https or localhost).
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
