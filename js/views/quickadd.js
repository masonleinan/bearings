// The quick add box on Today and Tasks. One line is read into a task or event (js/quick.js), and what
// it would add shows in plain words under the box before it's added. Anything it isn't sure of stays in
// the name, with its guesses beside it to tap: nothing is set until one is.
//
// The half-typed line is kept here, in memory only, so a redraw, another screen or Bearings locking
// doesn't lose it.

import { save, live, category, state, subscribe, getStatus } from '../store.js';
import { colorOf } from '../palette.js';
import { esc, onAction, focusAfterRender, rerender, toast, errorText } from '../ui.js';
import { icon } from '../icons.js';
import { todayKey, nowMinutes, parseTime, timeValue } from '../dates.js';
import { nextOn } from '../repeat.js';
import { overlapsOn, overlapNote } from '../plan.js';
import { shortDate } from './money-bits.js';
import { withUndo } from '../undo.js';
import { openTaskEditor, openEventEditor } from '../editors.js';
import { readQuick, readingKey, sayReading, asTyped, asKind, atTime, unfit, toTask, toEvent } from '../quick.js';

//   literal  "Keep as typed" is on       pick  the guess that was tapped: { key, when }
//   kind     'task' or 'event', switched by hand
//   time     the time picked for a day, in minutes; timing: its field is open
const blank = () => ({ text: '', literal: false, pick: null, kind: null, time: null, timing: false });
let draft = blank();
export const halfTyped = () => !!draft.text.trim();
let into = null; // the category the screen is showing, for lines that don't name one
let shown = null; // what the box last said it would add: { line, key }
let untyped = true; // nothing has been typed since the last add, so Ctrl+Z in the empty box undoes that

const byId = (id) => document.getElementById(id);
const clock = () => ({ today: todayKey(), nowMin: nowMinutes() });
const whenKey = (r) => readingKey({ ...r, name: '' });
const touch = () => matchMedia('(pointer: coarse)').matches;
const short = (text) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);

// Puts the cursor in the box: where it was, or after the text in one that was just drawn.
function toBox() {
  const input = byId('quick-input');
  if (!input) return;
  if (input !== document.activeElement) {
    input.focus({ preventScroll: true });
    if (!input.selectionStart && !input.selectionEnd) input.setSelectionRange(input.value.length, input.value.length);
  }
  input.scrollIntoView({ block: 'nearest' });
}

/* ---------- What it would add ---------- */

// Reads the line afresh, with whatever was tapped. Null when the box is empty.
function look(now = clock()) {
  const line = draft.text.trim();
  if (!line) return null;
  const got = readQuick(line, { ...now, categories: live('categories') });
  const { offers } = got;
  // Typing more after tapping a guess changes the name: it's still the same guess if one has the same day and time.
  const alike = draft.pick ? offers.filter((o) => whenKey(o) === draft.pick.when) : [];
  const picked = draft.pick && (offers.find((o) => readingKey(o) === draft.pick.key) || (alike.length === 1 ? alike[0] : null));
  let r = draft.literal ? asTyped(line) : picked || got.reading;
  let note = draft.literal || picked ? '' : got.note;
  if (unfit(r, now.today)) { // it shouldn't be, but nothing that can't be saved is ever shown as if it could
    r = asTyped(line);
    note = 'unsure';
  }
  const canTime = r.start == null && !!(r.repeat || (r.due && r.due.min == null));
  if (canTime && draft.time != null) {
    const timed = atTime(r, draft.time, now);
    if (typeof timed === 'string') note = timed;
    else r = timed;
  }
  const canSwitch = r.start != null && !r.due;
  if (canSwitch && draft.kind) r = asKind(r, draft.kind);
  r = { ...r, categoryId: r.categoryId ?? into };
  return {
    line, r, note, picked, canTime, canSwitch, left: got.left, sure: got.sure,
    offers: draft.literal ? [] : offers,
    when: sayReading(r, now.today),
    changed: got.sure && (r !== got.reading) && (draft.literal || got.reading.name !== line || !!sayReading(got.reading, now.today)),
  };
}

const record = ({ line, r }) => ({ ...(r.kind === 'event' ? toEvent(r) : toTask(r)), ...(r.name === line ? {} : { typed: line }) });

// What it shares a time with. For a repeating event, the first of its next 8 days that does.
function clash({ r }) {
  if (r.start == null || state.settings.overlapWarnings === false) return '';
  const days = r.repeat && r.kind === 'event' ? 8 : 1;
  for (let n = 0, date = r.date; n < days && date; n++) {
    const list = overlapsOn(state, date, r.start, r.start + r.minutes, { kind: r.kind, id: null });
    if (list.length) return `${overlapNote(list)}${n ? ` on ${shortDate(date, todayKey())}` : ''}`;
    date = days > 1 ? nextOn(r.repeat, r.on, date) : null;
  }
  return '';
}

/* ---------- Drawing it ---------- */

const quoted = (words) => words.slice(0, 2).map((w) => `"${w}"`).join(' or ');

function noteText(v) {
  switch (v.note) {
    case 'past': return "That time has already passed, so it'll be added without a time.";
    case 'late': return "That would run past midnight, which Bearings can't save yet. It'll be added without a time.";
    case 'overnight': return "This runs past midnight, which Bearings can't save yet. It'll be added as just a name.";
    case 'name': return "That's only a day or time. Add what it's for.";
    case 'failed': return "Couldn't read this one, so it'll be added just as typed.";
    case 'category': {
      const cat = category(v.r.categoryId);
      return cat ? `More than one category fits, so it goes in ${cat.name}.` : 'More than one category fits, so none is set.';
    }
    case 'left': return v.offers.length ? '' : `Couldn't read ${quoted(v.left)}.`;
    case 'unsure': return v.offers.length ? '' : 'Not sure which day or time this means.';
    default: return '';
  }
}

const PIECES = {
  'quick-said': (v) => {
    const cat = category(v.r.categoryId);
    const when = v.when || (v.sure || v.picked ? 'Goes in To be scheduled' : 'No day or time set');
    const over = clash(v);
    return `<b>${esc(v.r.name)}</b> <span class="quick-when">${esc(when)}</span>${cat ? ` <span class="quick-cat" style="--bg:${colorOf(cat).bg}">${esc(cat.name)}</span>` : ''}${over ? ` <span class="quick-clash">${esc(over)}</span>` : ''}`;
  },
  'quick-choices': (v) => {
    const note = noteText(v);
    const names = new Set(v.offers.map((o) => o.name));
    const today = todayKey();
    const one = (o) => {
      const on = v.picked && readingKey(o) === readingKey(v.picked);
      return `<button type="button" class="quick-offer" data-action="quick-pick" data-value="${esc(readingKey(o))}" aria-pressed="${!!on}"><span class="quick-offer-when">${on ? icon('check') : ''}<b>${esc(sayReading(o, today))}</b></span>${names.size > 1 ? `<span>${esc(o.name)}</span>` : ''}</button>`;
    };
    return `${note ? `<p class="quick-note">${esc(note)}</p>` : ''}${v.offers.length ? `<div class="quick-offers" role="group" aria-labelledby="quick-ask"><p id="quick-ask">${v.sure ? 'Or:' : 'Did you mean:'}</p>${v.offers.map(one).join('')}</div>` : ''}`;
  },
  'quick-kind': (v) => {
    const one = (value, label) => `<button type="button" data-action="quick-kind" data-value="${value}" aria-pressed="${v.r.kind === value}">${label}</button>`;
    return v.canSwitch ? `<div class="quick-switch" role="group" aria-label="Add it as">${one('task', 'Task')}${one('event', 'Event')}</div>` : '';
  },
  'quick-at': (v) => {
    if (!v.canTime) return '';
    if (!draft.timing) return `<button type="button" class="btn" data-action="quick-time">${icon('clock')}Pick a time</button>`;
    return `<label class="quick-time"><span>At</span><input type="time" id="quick-time" step="60" form="quick-form"></label>
      <button type="button" class="btn icon ghost" data-action="quick-no-time" aria-label="No time after all">${icon('x')}</button>`;
  },
  'quick-keep': (v) => (v.changed || draft.literal
    ? `<button type="button" class="btn ghost" data-action="quick-literal" aria-pressed="${draft.literal}">${draft.literal ? icon('check') : ''}Keep as typed</button>` : ''),
};

// Puts a piece on screen if it's different, keeping the place of whatever is focused in it.
const drawn = new WeakMap();
function put(id, html) {
  const el = byId(id);
  if (!el || drawn.get(el) === html) return;
  const at = el.contains(document.activeElement) ? document.activeElement : null;
  drawn.set(el, html);
  el.innerHTML = html;
  if (!at) return;
  const same = [...el.querySelectorAll('button, input')].find((b) => (at.id ? b.id === at.id : b.dataset.action === at.dataset.action && b.dataset.value === at.dataset.value));
  if (same) same.focus({ preventScroll: true });
  else if (touch()) el.querySelector('button')?.focus({ preventScroll: true }); // the box would bring the keyboard up
  else toBox();
}

// What the guesses come to, apart from the name. While that's the same they stay put as you type.
const asked = (v) => (v ? [noteText(v), v.sure, ...v.offers.map(whenKey)].join('\n') : '');
let onShow = '';

let settling = 0;
// typing: new guesses wait until the typing pauses, so they don't jump about on every letter.
function draw({ typing = false } = {}) {
  const panel = byId('quick-panel');
  if (!panel) return;
  clearTimeout(settling);
  const v = look();
  shown = v && { line: v.line, key: readingKey(v.r) };
  panel.hidden = !v;
  for (const [id, piece] of Object.entries(PIECES)) {
    const html = v ? piece(v) : '';
    if (typing && html && id === 'quick-choices' && asked(v) !== onShow) {
      put(id, '');
      onShow = '';
      settling = setTimeout(draw, 300);
    } else {
      put(id, html);
      if (id === 'quick-choices') onShow = asked(v);
    }
  }
  const time = byId('quick-time');
  if (time && document.activeElement !== time) time.value = draft.time != null ? timeValue(draft.time) : '';
}

// Says what it would add to a screen reader, once the typing stops.
let saying = 0;
function announce() {
  clearTimeout(saying);
  saying = setTimeout(() => {
    const el = byId('quick-live');
    if (!el) return;
    const v = look();
    if (!v) {
      el.textContent = '';
      return;
    }
    const cat = category(v.r.categoryId);
    const guesses = v.offers.length && !v.picked ? `${v.offers.length} ${v.offers.length === 1 ? 'guess' : 'guesses'} below.` : '';
    el.textContent = [`${v.r.name}.`, v.when ? `${v.when}.` : 'No day or time.', cat ? `In ${cat.name}.` : '', v.canSwitch ? `${v.r.kind === 'event' ? 'Event' : 'Task'}.` : '', noteText(v), clash(v) && `${clash(v)}.`, guesses].filter(Boolean).join(' ');
  }, 900);
}

// opts.categoryId: where a line goes when it doesn't name a category; opts.name: that category's name.
let caret = null;
export function quickBox({ categoryId = null, name = '' } = {}) {
  into = categoryId;
  if (!draft.text) untyped = true; // the box is drawn anew, so there's no typing left in it to undo
  const old = byId('quick-input');
  caret = old && old === document.activeElement && old.value === draft.text ? [old.selectionStart, old.selectionEnd] : null;
  return `<div class="quick-add">
    <form class="quick" id="quick-form" data-form="quick-add" autocomplete="off">
      <label class="sr-only" for="quick-input">${name ? `Add a task or event to ${esc(name)}` : 'Add a task or event'}</label>
      <input id="quick-input" name="title" value="${esc(draft.text)}" placeholder="${name ? `Add to ${esc(name)}` : 'Try: dentist Fri 3pm'}" maxlength="200"${untyped ? ' data-undo' : ''} enterkeyhint="done" aria-describedby="quick-said">
      <button class="btn primary" id="quick-submit" type="submit">Add</button>
      <button class="btn ghost quick-more" type="button" data-action="quick-more" aria-label="More options"><span>More options</span>${icon('more')}</button>
    </form>
    <div class="quick-panel" id="quick-panel" hidden>
      <p class="quick-said" id="quick-said"></p>
      <div id="quick-choices"></div>
      <div class="quick-tools"><div id="quick-at"></div><div id="quick-kind"></div><div id="quick-keep"></div></div>
    </div>
    <p class="sr-only" id="quick-live" aria-live="polite"></p>
  </div>`;
}

// After the screen is drawn: fills in the panel, and puts the cursor back where it was.
export function afterQuickBox() {
  draw();
  const at = caret;
  caret = null;
  if (at) queueMicrotask(() => {
    const input = byId('quick-input');
    if (input && input === document.activeElement) input.setSelectionRange(...at);
  });
}

/* ---------- Typing and tapping ---------- */

// One edit that takes out most of the line starts a new one: what was tapped for the old one goes too.
function replaced(was, now) {
  let same = 0;
  while (same < was.length && same < now.length && was[same] === now[same]) same++;
  let end = 0;
  while (end < was.length - same && end < now.length - same && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  const gone = was.length - same - end;
  return gone > 3 && gone > was.length * 0.7;
}

let whole = false; // all of the line is selected, so the next edit replaces it
document.addEventListener('beforeinput', (e) => {
  const input = e.target;
  if (input.id === 'quick-input') whole = !!input.value && input.selectionStart === 0 && input.selectionEnd === input.value.length;
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'quick-input') {
    const text = e.target.value;
    draft = !text.trim() || whole || replaced(draft.text, text) ? { ...blank(), text } : { ...draft, text };
    whole = false;
    untyped = false;
    e.target.removeAttribute('data-undo');
    draw({ typing: true });
    announce();
  } else if (e.target.id === 'quick-time') {
    draft.time = parseTime(e.target.value);
    draw();
    announce();
  }
});

// With a keyboard or mouse, back to the box, where Enter adds it. On a phone that would bring the keyboard up.
function changed(e) {
  draw();
  announce();
  if (!e.detail || !touch()) toBox();
}

onAction('quick-pick', (el, e) => {
  const o = look()?.offers.find((x) => readingKey(x) === el.dataset.value);
  const off = el.getAttribute('aria-pressed') === 'true';
  draft = { ...draft, pick: o && !off ? { key: readingKey(o), when: whenKey(o) } : null, kind: null, time: null, timing: false };
  changed(e);
});

onAction('quick-kind', (el) => {
  draft.kind = el.dataset.value;
  draw();
  announce();
});

onAction('quick-literal', (el, e) => {
  draft = { ...draft, literal: !draft.literal, pick: null, kind: null, time: null, timing: false };
  changed(e);
});

onAction('quick-time', () => {
  draft.timing = true;
  draw();
  const time = byId('quick-time');
  time?.focus();
  if (touch()) try { time?.showPicker?.(); } catch { /* it opens on the next tap */ }
});

onAction('quick-no-time', (el, e) => {
  draft = { ...draft, time: null, timing: false, kind: null };
  changed(e);
});

// Undo puts the line back too, as it was before it was added, unless something new has been typed. The
// box may be on another screen by then: it's there when you go back.
function bringBack(was) {
  if (draft.text) return;
  draft = was;
  if (!byId('quick-input')) return;
  rerender();
  if (touch()) return;
  toBox();
  byId('quick-input').setSelectionRange(was.text.length, was.text.length);
}

function clearBox() {
  draft = blank();
  untyped = true;
}

onAction('quick-more', () => {
  const v = look();
  const was = draft;
  // Once it's saved, not before: until then the line stays in the box.
  const saved = () => {
    if (v) clearBox();
    rerender();
    if (touch()) document.querySelector('.quick-more')?.focus({ preventScroll: true });
    else toBox();
  };
  if (!v) return openTaskEditor(null, { categoryId: into, saved });
  const open = v.r.kind === 'event' ? openEventEditor : openTaskEditor;
  return open(null, { fields: record(v), from: v.r.from, saved, undone: () => bringBack(was) });
});

function added(v) {
  const cat = category(v.r.categoryId);
  const when = v.when || (v.sure || v.picked ? '' : 'No day or time set.');
  const name = short(v.r.name);
  return `Added${cat ? ` to ${cat.name}` : ''}: ${name}${when ? `${/[.!?…]$/.test(name) ? '' : '.'} ${when}` : ''}`;
}

onAction('form:quick-add', async (form) => {
  const input = form.elements.title;
  draft.text = input.value;
  const v = look();
  if (!v) return;
  // The clock moved while it sat there, so "3pm" is now tomorrow's: show that before adding it.
  if (shown?.line === v.line && shown.key !== readingKey(v.r)) {
    draw();
    toast('The time has moved on. Check it and press Add again.');
    return;
  }
  const was = draft;
  clearBox();
  input.value = '';
  input.setAttribute('data-undo', '');
  draw();
  if (document.activeElement === input || !touch()) focusAfterRender('quick-input');
  try {
    await withUndo(async () => {
      await save(v.r.kind === 'event' ? 'events' : 'tasks', record(v));
      return added(v);
    }, { undone: () => bringBack(was) });
  } catch (err) {
    // Nothing typed is lost: it goes back in the box, or is named if there's a new line there already.
    if (!draft.text) bringBack(was);
    else if (getStatus() === 'open') toast(`Couldn't add "${short(v.line)}". ${errorText(err)}`);
  }
});

// Bearings erased from this device: so is the line.
subscribe(() => {
  if (getStatus() === 'setup') draft = blank();
});
