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
import * as magnetism from './views/life.js';
import * as records from './views/records.js';
import * as settings from './views/settings.js';
import * as gate from './views/lock.js';
import { init, subscribe, getStatus, lock, onLockElsewhere, state } from './store.js';
import * as sync from './sync.js';
import * as google from './google.js';
import * as notify from './notify.js';
import {
  esc, runAction, setRenderer, takePendingFocus, dialog, closeDialog, requestClose, keepEditing, isDirty, parkDialog, unparkDialog,
  toast, clearToast, setOnProblem, sayProblem,
} from './ui.js';
import { icon } from './icons.js';
import { todayKey, nowMinutes } from './dates.js';
import { useSchoolDays } from './holidays.js';

const VIEWS = { today, week, month, year, tasks, money, magnetism, records, categories, settings };
const TITLES = { today: 'Today', week: 'Week', month: 'Month', year: 'Year', tasks: 'Tasks', money: 'Money', magnetism: 'Magnetism', records: 'Records', categories: 'Categories', settings: 'Settings' };
// Week, Month and Year sit under one item in the main menu.
const NAV_OF = { month: 'week', year: 'week' };
const main = document.getElementById('view');
let current = null;
let stamp = '';

// The Magnetism tab was called Plans; old links still land on it.
const MOVED = { plans: 'magnetism' };

const routeName = () => {
  let r = location.hash.slice(1);
  if (MOVED[r]) {
    r = MOVED[r];
    history.replaceState(null, '', `#${r}`);
  }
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
  if (current !== 'gate') clearToast(); // it can name what was just added
  if (dlg.open) {
    parkDialog();
    closeDialog();
  }
  document.body.classList.add('gated');
  main.innerHTML = gate.render();
  gate.after(main);
  document.title = 'Bearings';
  current = 'gate';
}

// One saved thing in a shape Bearings can't read mustn't keep you out of the rest: the other screens,
// and Settings with its backup, still open.
function brokenScreen(name, err) {
  return `<section class="page">
    <header class="page-head"><div><h1>${TITLES[name]}</h1></div></header>
    <p class="set-note is-warn">Something saved in Bearings can't be shown, so this screen didn't open. Nothing was deleted.</p>
    <p>Your other screens still work.${name === 'settings' ? '' : ' You can download a backup in <a href="#settings">Settings</a>.'}</p>
    <p class="hint">What went wrong: ${esc(err?.message || String(err))}</p>
  </section>`;
}

let askedToPersist = false;

function render() {
  if (getStatus() === 'loading') return;
  useSchoolDays(gate.active() ? null : state.settings.schoolDays);
  if (gate.active()) return renderGate();
  const unlocked = current === 'gate';
  if (unlocked) lastActive = Date.now();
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

  try {
    main.innerHTML = VIEWS[name].render(ctx);
    VIEWS[name].after?.(main, ctx);
  } catch (err) {
    console.error(err);
    main.innerHTML = brokenScreen(name, err);
  }
  try {
    keepUp(); // reminder tasks for bills and planned expenses
  } catch (err) {
    console.error(err);
  }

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
  // Something was half typed when it locked: open it again as it was.
  if (unlocked && unparkDialog()) toast('Picked up where you left off');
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

// Close the dialog on a click outside it (press and release both on the backdrop), or Esc.
// Either one asks first if something was changed and not saved.
const dlg = dialog();
let downOnBackdrop = false;
dlg.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === dlg; });
dlg.addEventListener('click', (e) => {
  if (e.target === dlg && downOnBackdrop) requestClose();
});
// Esc is caught as a key press: the browser lets a page stop a dialog's own close only once
// in a row, so a second Esc would otherwise throw the changes away.
const escClose = () => {
  if (dlg.querySelector('.discard-bar')) keepEditing(); // Esc again backs out of the question
  else requestClose();
};
dlg.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !isDirty()) return;
  e.preventDefault();
  e.stopPropagation();
  escClose();
});
// Other ways of closing it, like the Back gesture.
dlg.addEventListener('cancel', (e) => {
  if (!isDirty()) return;
  e.preventDefault();
  escClose();
});
// Tab to a long text box brings only its first line into view: bring all of it.
dlg.addEventListener('keyup', (e) => {
  if (e.key === 'Tab' && e.target.matches('textarea')) e.target.scrollIntoView({ block: 'nearest' });
});
// The browser says so a moment late, so leave it alone if another editor has opened since.
dlg.addEventListener('close', () => { if (!dlg.open) closeDialog(); });

/* ---------- Locking after a stretch of not using it ---------- */

let lastActive = Date.now();
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  // The first touch after a long while finds it locked: timers stop while a computer sleeps, so the
  // time is checked here too, before this counts as using it.
  document.addEventListener(type, (e) => {
    if (lockIfIdle()) {
      e.stopImmediatePropagation();
      if (e.cancelable) e.preventDefault();
    }
    lastActive = Date.now();
  }, { capture: true, passive: type === 'wheel' || type === 'touchstart' });
}

function lockIfIdle() {
  if (getStatus() !== 'open') return false;
  const minutes = Number(state.settings.lockAfter) || 15;
  if (Date.now() - lastActive < minutes * 60000) return false;
  setAsideAndLock();
  return true;
}
function setAsideAndLock() {
  parkDialog();
  closeDialog();
  lock();
}
setInterval(lockIfIdle, 15000);
window.addEventListener('focus', lockIfIdle);
window.addEventListener('pageshow', lockIfIdle);
// Lock now locks Bearings in every tab and window on this device.
onLockElsewhere(() => { if (getStatus() === 'open' && !gate.active()) setAsideAndLock(); });

// Whether a field is in use that a redraw would disturb. The quick add box keeps the cursor after each
// add, so an empty one doesn't count, except on a phone, where a redraw could close the keyboard.
const inUse = () => {
  const a = document.activeElement;
  if (!a || !main.contains(a) || !a.matches('input, select, textarea')) return false;
  return !(a.id === 'quick-input' && !a.value && !matchMedia('(pointer: coarse)').matches);
};

// Keep "now" current on the screens that show it, without disturbing typing.
setInterval(() => {
  if (gate.active() || dlg.open || !['today', 'week', 'month'].includes(routeName())) return;
  if (inUse()) return;
  if (`${todayKey()} ${nowMinutes()}` !== stamp) render();
}, 30000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || lockIfIdle()) return;
  if (!gate.active() && !dlg.open) render();
});

window.addEventListener('hashchange', render);
setRenderer(render);
setOnProblem((err) => {
  console.error(err);
  if (getStatus() === 'open') sayProblem(err);
});
subscribe(render);

// Settings shows how sync is going. Redraw it when that changes, unless something there is in use.
let syncText = '';
const redrawSettings = () => {
  if (routeName() !== 'settings' || gate.active() || dlg.open) return;
  const n = notify.status();
  const text = `${sync.describe()}|${google.describe()}|${google.describeAlerts()}|${google.describeSchool()}|${n.on}|${n.problem}|${JSON.stringify(n.delivery)}`;
  if (text === syncText) return;
  syncText = text;
  if (inUse()) return;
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
  if (inUse()) return;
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
