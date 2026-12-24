// Forms left half typed through a link (jump.js). Opening the same thing again, wherever that is, brings
// what was typed back. Kept in memory only, and never opened by itself.

import { state, subscribe, getStatus } from './store.js';
import { dialog, closeDialog, putBack, fieldsOf, fieldKey, fieldValues, typedIn, startFrom, isDirty } from './ui.js';

const waiting = new Map(); // 'task <id>' to what setAside() gave, and `at`: when the thing was last saved as the form showed it
let drawn = null; // the thing whose form was opened last: { key, at }
let quiet = false; // on the way back, where a form is expected
const keyOf = (kind, id) => `${kind} ${id}`;

// Another Bearings on this device: these were the last one's.
subscribe(() => { if (getStatus() === 'setup') waiting.clear(); });

// Notes a form that was set aside. One with nothing typed in it isn't kept here.
export function leave(kind, id, form) {
  const key = keyOf(kind, id);
  form.at = drawn?.key === key ? drawn.at : null;
  if (form.dirty) waiting.set(key, form);
}
// A form that was only being looked at is back in front, without being drawn again.
export const isBack = (kind, id, form) => { drawn = { key: keyOf(kind, id), at: form.at }; };
export const isWaiting = (kind, id) => waiting.has(keyOf(kind, id));
export const forget = (kind, id) => waiting.delete(keyOf(kind, id));
export const forgetAll = () => waiting.clear();
// The ids of the things with something typed that isn't saved. One that was deleted doesn't count, as far as
// that can be told: while Bearings is locked it can't.
export function unsaved() {
  const ids = [...waiting.keys()].map((key) => key.split(' ')[1]);
  if (getStatus() !== 'open') return ids;
  return ids.filter((id) => [...state.life, ...state.tasks].some((r) => r.id === id && !r.deleted));
}
export function quietly(open) {
  quiet = true;
  try {
    open();
  } finally {
    quiet = false;
  }
}

/* ---------- What was typed, on top of what was saved since ---------- */

// The fields that are one thing between them, and what to call each. A list of boxes to tick isn't here:
// each box is on its own, so what's ticked in both places adds up.
const FIELDS = {
  task: [
    ['name', 'title'], ['category', 'categoryId'], ['length', 'minutes'], ['days it can be done', 'day'],
    ['time window', 'hasWindow', 'wStart', 'wEnd'], ['due date', 'hasDeadline', 'dDate', 'dTime'],
    ['"until done" choice', 'untilDone'], ['"time sensitive" choice', 'timeSensitive'],
    ['repeat', 'hasRepeat', 'rOn', 'rEvery', 'rUnit', 'rAfter', 'rDay', 'rMonthBy', 'rHasUntil', 'rUntil'],
    ['schedule', 'sched', 'sDate', 'sTime'], ['overlap choice', 'overlapOk'],
  ],
  plan: [
    ['name', 'title'], ['time it\'s for', 'horizon', 'period', 'why'], ['"done looks like" text', 'done'], ['bigger plan it serves', 'parentId'],
    ['status', 'status', 'closedYear', 'closedMonth', 'closedDay'],
  ],
  event: [
    ['name', 'title'], ['category', 'categoryId'], ['date', 'date'], ['time', 'start', 'end'], ['overlap choice', 'overlapOk'],
    ['repeat', 'repeat', 'startDate', 'rEvery', 'rUnit', 'rDay', 'rMonthBy', 'rHasUntil', 'rUntil'], ['choice of days', 'scope'],
  ],
  piece: [
    ['layer', 'layer'], ['status', 'status'], ['name', 'name'], ['"what it says" text', 'meaning'], ['"why I hold it" text', 'why'], ['"how it shows up" text', 'inLife'],
  ],
};
const fieldOf = (kind, key) => FIELDS[kind].find((f) => f.slice(1).includes(key.split('|')[0]));

// was: what the form said when it was drawn; now: with what was typed; fresh: what it says drawn again.
// Each is a Map by field. saved: whether the thing was saved since. Returns what to put in the fresh one,
// and the fields changed in both places.
export function onTop(kind, { was, now, fresh, saved }) {
  const together = new Map();
  for (const key of now.keys()) {
    const f = fieldOf(kind, key) || [null, key];
    if (!together.has(f[1])) together.set(f[1], { words: f[0], keys: [] });
    together.get(f[1]).keys.push(key);
  }
  const set = new Map();
  const both = [];
  for (const { words, keys } of together.values()) {
    if (keys.every((k) => now.get(k) === was.get(k))) continue;
    keys.forEach((k) => set.set(k, now.get(k)));
    const has = keys.filter((k) => fresh.has(k));
    if (saved && words && has.some((k) => fresh.get(k) !== was.get(k)) && has.some((k) => fresh.get(k) !== now.get(k))) both.push(words);
  }
  return { set, both };
}

// Puts values in the open form, by field. Returns the ones that have no place in it.
function fill(set) {
  const d = dialog();
  const fresh = fieldValues();
  const put = (key, value) => {
    const same = fieldsOf(d).filter((e) => fieldKey(e) === key);
    const el = same[0]?.type === 'radio' ? same.find((e) => e.value === value) : same[0];
    if (!el) return null;
    if (/checkbox|radio/.test(el.type)) el.checked = el.type === 'radio' || value;
    else {
      const had = el.value;
      el.value = value;
      if (el.value !== value) { // a list without it
        el.value = had;
        return null;
      }
    }
    return el;
  };
  const say = (el) => ['input', 'change'].forEach((type) => el.dispatchEvent(new Event(type, { bubbles: true })));
  // As if typed, so the parts of the form that go with a choice show and its lists are drawn.
  for (const [key, value] of set) {
    const el = put(key, value);
    if (!el) continue;
    say(el);
    for (let box = el.closest('details'); box; box = box.parentElement.closest('details')) box.open = true;
  }
  // One field can move another. Each ends as it was typed, or else as it's saved.
  for (const [key, value] of new Map([...fresh, ...set])) put(key, value);
  say(d.querySelector('form'));
  const got = fieldValues();
  return [...set].filter(([key, value]) => got.get(key) !== value && key !== 'rMonthBy').map(([key]) => key); // that one's list goes with the day
}

const listed = (words) => words.join(', ').replace(/, ([^,]*)$/, ' and $1');

// Says it in the form, where a screen reader hears it too.
function tell(text) {
  const d = dialog();
  d.querySelector('.back-line')?.remove();
  if (!text) return;
  d.querySelector('.editor-head').insertAdjacentHTML('afterend', '<p class="back-line" role="status"></p>');
  d.querySelector('.back-line').textContent = text;
}

const alsoChanged = (words) => `The ${listed(words)} ${words.length === 1 ? 'was also changed since: yours is' : 'were also changed since: yours are'} kept`;

// Puts what was typed (was and now, by field) in the form just drawn again. Returns the names of the fields
// changed in both places, and of the ones that have no place in it now.
function layOver(kind, { was, now }, saved) {
  startFrom();
  const { set, both } = onTop(kind, { was, now, fresh: fieldValues(), saved });
  const lost = [...new Set(fill(set).map((k) => fieldOf(kind, k)?.[0]).filter(Boolean))];
  return { both, lost };
}
const leftOut = (lost) => (lost.length ? `This no longer fits, so it's left out: ${listed(lost)}.` : '');

// For a form that stayed open while its thing was saved somewhere else, as through sync, when it's about to
// be saved. draw() draws it again as it is now, and what was typed goes on top, so nothing is wiped and
// what's saved is what the form shows. Returns { words, lost }: what to add to the message, and
// whether something typed has no place in it any more, to be looked at before it's saved.
// drawOld: for a form with a choice in it that changes what the rest says. It draws the form as it opened but
// with that choice made, so only what was really typed counts as that.
export function catchUp(kind, draw, drawOld = null) {
  const d = dialog();
  const typed = typedIn();
  const top = d.scrollTop;
  if (drawOld) {
    drawOld();
    typed.was = fieldValues();
  }
  draw();
  const fresh = fieldValues();
  const { both, lost } = layOver(kind, typed, true);
  const theirs = [...fresh].some(([k, v]) => typed.was.get(k) !== v);
  tell(['This was changed somewhere else since you opened it. What you changed is on top of that.', both.length ? `${alsoChanged(both)} here.` : '', leftOut(lost)].filter(Boolean).join(' '));
  d.querySelector('[type="submit"]')?.focus({ preventScroll: true });
  d.scrollTop = lost.length ? 0 : top;
  return { words: both.length ? `${alsoChanged(both)}.` : theirs ? 'What was changed somewhere else since is kept too.' : '', lost: lost.length > 0 };
}

// Called by each form that can be left through a link, before it opens for something already saved. draw()
// opens it. True when something typed was waiting: the form is then open with it. asItWas: false when the
// form is opened in another way than it was, so it's always drawn again.
export function bringBack(kind, rec, draw, { asItWas = true } = {}) {
  const key = keyOf(kind, rec.id);
  const form = waiting.get(key);
  drawn = { key, at: rec.updatedAt };
  if (!form) return false;
  waiting.delete(key);
  const expected = quiet;
  draw();
  startFrom();
  const saved = form.at !== rec.updatedAt;
  const fresh = fieldValues();
  const same = kind === 'task' || (fresh.size === form.was.size && [...fresh].every(([k, v]) => form.was.get(k) === v));
  if (!saved && same && asItWas) {
    const links = dialog().querySelector('.origins'); // as they're called now
    closeDialog();
    putBack(expected ? form : { ...form, scroll: 0 });
    dialog().querySelector('.origins')?.replaceWith(links || '');
    tell(expected ? '' : 'Your unsaved changes are back.');
    return true;
  }
  const { both, lost } = layOver(kind, form, saved);
  if (!isDirty()) return true; // it was saved just as typed since
  tell([
    expected && !saved ? '' : 'Your unsaved changes are back.',
    both.length ? `${alsoChanged(both)} here.` : '',
    leftOut(lost),
  ].filter(Boolean).join(' '));
  return true;
}
