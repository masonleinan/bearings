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
import * as plans from './views/tree.js';
import * as records from './views/records.js';
import * as settings from './views/settings.js';
import * as gate from './views/lock.js';
import { init, subscribe, getStatus, lock, onLockElsewhere, onSwapped, allSaved, behind, state, Problem } from './store.js';
import { onTaken } from './db.js';
import * as sync from './sync.js';
import * as google from './google.js';
import * as notify from './notify.js';
import {
  esc, onAction, runAction, setRenderer, takePendingFocus, dialog, closeDialog, requestClose, keepEditing, isDirty, parkDialog, unparkDialog, dropParked, isParked,
  toast, clearToast, setOnProblem, sayProblem, focusKey,
} from './ui.js';
import { arrive, onTrip } from './jump.js';
import { unsaved, forgetAll } from './aside.js';
import { icon } from './icons.js';
import { BEHIND, BEHIND_HELD } from './format.js';
import { halfTyped } from './views/quickadd.js';
import { keepUpToDate, isHeld } from './update.js';
import { todayKey, nowMinutes } from './dates.js';
import { useSchoolDays } from './holidays.js';

const VIEWS = { today, week, month, year, tasks, money, magnetism, plans, records, categories, settings };
const TITLES = { today: 'Today', week: 'Week', month: 'Month', year: 'Year', tasks: 'Tasks & Planning', money: 'Money', magnetism: 'Magnetism', plans: 'Tasks & Planning', records: 'Records', categories: 'Categories', settings: 'Settings' };
// Week, Month and Year sit under one item in the main menu, and so do Tasks and Plans.
const NAV_OF = { month: 'week', year: 'week', plans: 'tasks' };
const main = document.getElementById('view');
let current = null;
let stamp = '';

const routeName = () => {
  const r = location.hash.slice(1);
  return Object.hasOwn(VIEWS, r) ? r : 'today';
};

document.querySelectorAll('[data-icon]').forEach((a) => a.insertAdjacentHTML('afterbegin', icon(a.dataset.icon)));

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
  startAgain();
}

// One saved thing in a shape Bearings can't read mustn't keep you out of the rest: the other screens,
// and Settings with its backup, still open.
function brokenScreen(name, err) {
  return `<section class="page">
    <header class="page-head"><div><h1>${esc(TITLES[name])}</h1></div></header>
    <p class="set-note is-warn">Something saved in Bearings can't be shown, so this screen didn't open. Nothing was deleted.</p>
    <p>Your other screens still work.${name === 'settings' ? '' : ' You can download a backup in <a href="#settings">Settings</a>.'}</p>
    <p class="hint">What went wrong: ${esc(err?.message || String(err))}</p>
  </section>`;
}

// Lets Bearings open offline and install to the home screen (needs https or localhost), and takes in new
// versions. A page starts again with a new one only while it's locked with nothing typed or put aside.
const putAside = () => isParked() || unsaved().length > 0 || halfTyped();
const startAgain = keepUpToDate(() => ['locked', 'setup'].includes(getStatus()) && gate.resting() && !putAside(), allSaved, () => {
  if (getStatus() !== 'loading' && !gate.active() && !dlg.open && !inUse()) render();
});

let askedToPersist = false;

// One redraw at a time. Taking a box with something typed in it off the page can save it, which asks for a
// redraw in the middle of this one: that one comes after.
let drawing = false;
let drawAgain = false;
function render() {
  drawAgain = drawing;
  if (drawing) return;
  drawing = true;
  try {
    draw();
  } finally {
    drawing = false;
  }
  if (drawAgain) render();
}

function draw() {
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
  if (behind()) {
    main.insertAdjacentHTML('afterbegin', `<div class="link-line" id="behind" role="status"><span>${esc(isHeld() ? BEHIND_HELD : BEHIND)}</span><button class="btn" data-action="reload">Reload</button></div>`);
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
  document.title = `${name === 'plans' ? 'Plans, ' : ''}${TITLES[name]}, Bearings`;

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
  arrive();
}

onAction('reload', () => allSaved().then(() => location.reload()));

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

// Another tab put another Bearings here: what's half typed is for the old one.
onSwapped(() => {
  closeDialog();
  dropParked();
  forgetAll();
});

// Whether a field is in use that a redraw would disturb, or has something typed in it that isn't saved.
// The quick add box keeps the cursor after each add, so an empty one doesn't count, except on a phone,
// where a redraw could close the keyboard.
const inUse = () => {
  // These two are drawn again with what was typed in them.
  const typed = [...main.querySelectorAll('input:not([type="checkbox"], [type="radio"], [type="file"], #quick-input, #tree-find), textarea')];
  if (typed.some((el) => el.value !== el.defaultValue)) return true;
  const a = document.activeElement;
  if (!a || !main.contains(a) || !a.matches('input, select, textarea')) return false;
  return !(a.id === 'quick-input' && !a.value && !matchMedia('(pointer: coarse)').matches);
};

// A newer Bearings in another tab has to change the storage first, and waits until this page lets go of it.
// So whatever is half typed here can still be finished and saved.
const halfDone = () => (gate.active() ? !gate.resting() || putAside() : isDirty() || inUse() || unsaved().length > 0 || halfTyped());
onTaken((go) => {
  if (halfDone()) {
    const id = gate.active() || isDirty() || inUse() ? null : unsaved()[0];
    const left = id && [...state.life, ...state.tasks].find((r) => r.id === id);
    const what = left ? `"${left.title || left.name}" has changes you didn't save. Open it and save or close it`
      : !gate.active() && !isDirty() && !inUse() && halfTyped() ? 'Add or clear the line in the quick add box' : 'Save or close what you have open here';
    sayProblem(new Problem(`A newer Bearings is waiting in another tab. ${what}, and it carries on.`));
  }
  const look = async () => {
    if (!halfDone()) await allSaved();
    if (halfDone()) return void setTimeout(look, 500);
    go();
  };
  look();
});

// Keep "now" current on the screens that show it, without disturbing typing.
setInterval(() => {
  if (gate.active() || dlg.open || !['today', 'week', 'month'].includes(routeName())) return;
  if (inUse()) return;
  if (`${todayKey()} ${nowMinutes()}` !== stamp) render();
}, 30000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || lockIfIdle()) return;
  if (gate.active() || dlg.open) return;
  if (inUse()) late = true; // half typed: once that's done
  else render();
});

window.addEventListener('hashchange', render);
// Back from a jump link that led somewhere on the same screen: the address stays the same, so only this tells.
window.addEventListener('popstate', () => { if (onTrip() && routeName() === current) render(); });
setRenderer(render);
setOnProblem((err) => {
  console.error(err);
  if (getStatus() === 'open') sayProblem(err);
});
// What another tab or device changed can wait until nothing is being typed; what's done here can't.
let late = false;
subscribe((outside) => {
  late = !!outside && !gate.active() && current !== 'gate' && inUse();
  if (!late) render();
});
main.addEventListener('focusout', () => setTimeout(() => {
  if (!late || gate.active() || inUse()) return;
  late = false;
  render();
}));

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
