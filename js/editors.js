// Add and edit dialogs for tasks and events.

import { save, remove, live, category, state, findTask, findEvent } from './store.js';
import { colorOf } from './palette.js';
import { esc, openDialog, dialog, closeFor, isDirty, lowerFirst, setError, roomFor } from './ui.js';
import {
  DAY_SHORT, DAY_LONG, WEEK_ORDER, todayKey, nowMinutes, parseTime, timeValue, parseEnd, endValue, fmtTime, fmtLong, weekday, defaultStart, keepLength, addDays,
} from './dates.js';
import { timingLabel, daysLabel, checkPlacement, deadlineState } from './timing.js';
import { UNITS, ruleOf, sameRule, anchorOf, describeRule, monthChoices, usualOf, keepUsual, isMovedOnce, nextTask } from './repeat.js';
import { icon } from './icons.js';
import { withUndo } from './undo.js';
import { changeDone, skipTask } from './done.js';
import { origins } from './jump.js';
import { bringBack, catchUp } from './aside.js';
import { dayChange, followSeries, withDayChange, scopeSwap, movedDays, eventOccurrences } from './plan.js';

const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
const lengthLabel = (m) =>
  m === 1 ? '1 minute' : m < 60 ? `${m} minutes` : m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : m === 60 ? '1 hour' : `${m / 60} hours`;

function categoryChips(selected) {
  const chip = (id, label, c) =>
    `<label class="cat-chip" style="--bg:${c.bg};--fg:${c.fg}"><input type="radio" name="categoryId" value="${esc(id)}" ${String(selected ?? '') === id ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  return live('categories').map((c) => chip(c.id, c.name, colorOf(c))).join('') + chip('', 'None', colorOf(null));
}

function dayChips(days, name = 'day') {
  return WEEK_ORDER.map(
    (d) => `<label class="day-chip"><input type="checkbox" name="${name}" value="${d}" ${days.includes(d) ? 'checked' : ''}><span aria-label="${DAY_SHORT[d]}">${DAY_SHORT[d].slice(0, 2)}</span></label>`,
  ).join('');
}

const checkedValue = (form, name) => form.querySelector(`input[name="${name}"]:checked`)?.value;
const checkedDays = (form, name = 'day') => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => Number(i.value));

/* ---------- Repeating, for events and tasks ---------- */

// Every N days, weeks, months or years; which weekdays; which day of the month; an end date.
// Tasks also choose whether the next one follows the schedule or counts from check-off.
function repeatFields(rule, anchor, isTask) {
  const r = rule || { unit: 'week', every: 1, days: [], monthBy: 'date', until: null, after: 'schedule' };
  const n = r.every || 1;
  const days = r.days?.length ? r.days : [weekday(anchor)];
  return `<div class="rep">
    <div class="opt"><span>Every</span>
      <input type="number" class="num" name="rEvery" min="1" max="99" step="1" value="${esc(n)}" inputmode="numeric" aria-label="How many">
      <select name="rUnit" aria-label="Days, weeks, months or years">${UNITS.map((u) => `<option value="${u}" ${r.unit === u ? 'selected' : ''}>${u}${n > 1 ? 's' : ''}</option>`).join('')}</select></div>
    ${isTask ? `<div class="choice-col">
      <label class="opt"><input type="radio" name="rAfter" value="schedule" ${r.after === 'done' ? '' : 'checked'}><span>On its schedule</span>
        <small>The next one comes up on its day, done or not</small></label>
      <label class="opt"><input type="radio" name="rAfter" value="done" ${r.after === 'done' ? 'checked' : ''}><span>Counted from when it's done</span>
        <small>The next one comes up that long after you check it off</small></label>
    </div>` : ''}
    <div class="day-chips" role="group" aria-label="Days of the week" data-rep="week">${dayChips(days, 'rDay')}</div>
    <label class="opt" data-rep="month"><span>On</span><select name="rMonthBy" aria-label="Which day of the month" data-value="${esc(r.monthBy || 'date')}"></select></label>
    <label class="opt"><input type="checkbox" name="rHasUntil" ${r.until ? 'checked' : ''}><span>Ends on</span>
      <input type="date" name="rUntil" value="${esc(r.until || '')}" aria-label="Last day it repeats"></label>
    <p class="hint rep-sum" aria-live="polite"></p>
  </div>`;
}

function readRule(form, isTask) {
  const f = form.elements;
  const every = Math.min(99, Math.max(1, Math.floor(Number(f.rEvery.value) || 1)));
  const unit = UNITS.includes(f.rUnit.value) ? f.rUnit.value : 'week';
  const after = isTask && checkedValue(form, 'rAfter') === 'done' ? 'done' : 'schedule';
  const rule = { unit, every, until: f.rHasUntil.checked && f.rUntil.value ? f.rUntil.value : null };
  if (unit === 'week' && after === 'schedule') rule.days = checkedDays(form, 'rDay');
  if (unit === 'month' && after === 'schedule') rule.monthBy = f.rMonthBy.value === 'kept' ? 'date' : f.rMonthBy.value || 'date';
  if (isTask) rule.after = after;
  return rule;
}

function ruleError(rule, anchor) {
  if (rule.unit === 'week' && rule.after !== 'done' && !rule.days.length) return 'Pick at least one day for it to repeat on.';
  if (rule.until && anchor && rule.until < anchor) return 'Set the end date on or after the day it starts.';
  return '';
}

// Shows the parts that apply, keeps the labels right, and says the rule in words.
// kept: the day a task's repeat goes on counting from, if that isn't the day this one comes up. A task on
// the 31st comes up on Feb 28: the 31st is then a choice of its own, and stays chosen until another is.
function wireRepeat(form, isTask, anchor, active, kept = () => null) {
  const f = form.elements;
  let keeping = true;
  f.rMonthBy.addEventListener('input', () => { keeping = f.rMonthBy.value === 'kept'; });
  const sync = () => {
    const done = isTask && checkedValue(form, 'rAfter') === 'done';
    const n = Math.max(1, Math.floor(Number(f.rEvery.value) || 1));
    [...f.rUnit.options].forEach((o) => { o.textContent = `${o.value}${n > 1 ? 's' : ''}`; });
    const a = anchor() || todayKey();
    const from = kept();
    const choices = monthChoices(a);
    const own = from && f.rUnit.value === 'month' && monthChoices(from).find((c) => c.value === 'date').label;
    if (own && own !== choices[0].label) choices.unshift({ value: 'kept', label: own });
    const keep = choices[0].value === 'kept' && keeping ? 'kept' : f.rMonthBy.value || f.rMonthBy.dataset.value;
    f.rMonthBy.innerHTML = choices.map((c) => `<option value="${c.value}">${esc(c.label)}</option>`).join('');
    f.rMonthBy.value = [...f.rMonthBy.options].some((o) => o.value === keep) ? keep : 'date';
    form.querySelector('[data-rep="week"]').hidden = f.rUnit.value !== 'week' || done;
    form.querySelector('[data-rep="month"]').hidden = f.rUnit.value !== 'month' || done;
    const counts = from && (f.rUnit.value === 'year' || f.rMonthBy.value === 'kept') ? from : a;
    form.querySelector('.rep-sum').textContent = active() ? describeRule(readRule(form, isTask), counts) : '';
  };
  f.rUntil.addEventListener('input', () => { f.rHasUntil.checked = true; });
  form.addEventListener('input', sync);
  form.addEventListener('change', sync);
  sync();
}

// What was typed in quick add, when some of it was read as a day, time and so on.
const typedLine = (rec) => (rec.typed ? `<p class="typed-line">Typed as "${esc(rec.typed)}"</p>` : '');

// The cursor goes after a name that's already filled in.
function focusName(input) {
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function showError(form, message) {
  setError(form, message);
}

function wireClose(d) {
  d.querySelectorAll('[data-role="close"]').forEach((b) => b.addEventListener('click', () => closeFor(b)()));
}

// A delete button that asks for a second click before acting.
function wireDelete(button, label, onConfirm) {
  if (!button) return;
  roomFor(button, label());
  button.addEventListener('click', async () => {
    if (!button.dataset.armed) {
      button.dataset.armed = '1';
      button.textContent = label();
      return;
    }
    await onConfirm();
  });
}

// The record as it is now. A dialog left open while a change synced in from another device
// saves over that change's version, not the copy it opened with, so fields the dialog doesn't
// show (checked off, its next copy, a day's change) aren't put back. Saving brings back one
// deleted meanwhile.
export function latest(rec, find) {
  const cur = rec?.id ? find(rec.id) : null;
  if (!cur) return rec;
  const { deleted, ...rest } = cur;
  return rest;
}

/* ---------- Tasks ---------- */

export const windowFits = (w, minutes) => !w || w.end - w.start >= (minutes || 0);

// The first day on or after today that a weekly rule comes up on; null for other rules.
export function firstWeeklyDay(rule, today) {
  if (!rule || rule.unit !== 'week' || rule.after === 'done' || !rule.days?.length) return null;
  // Day by day, since "every 2 weeks" counts from the day this finds.
  let on = today;
  while (!rule.days.includes(weekday(on))) on = addDays(on, 1);
  return rule.until && on > rule.until ? null : on;
}

// onlyThis: whether its time and length are only this one's, or the later ones' too.
export function readTask(form, base, onlyThis = form.elements.onlyThis?.checked) {
  const f = form.elements;
  const days = checkedDays(form);
  const ws = parseTime(f.wStart.value);
  const we = parseEnd(f.wEnd.value);
  const scheduled =
    checkedValue(form, 'sched') === 'set' && f.sDate.value && f.sTime.value
      ? { date: f.sDate.value, start: parseTime(f.sTime.value) }
      : null;
  const t = {
    ...base,
    title: f.title.value.trim(),
    categoryId: checkedValue(form, 'categoryId') || null,
    minutes: Number(f.minutes.value),
    days: days.length === 7 ? [] : days,
    window: f.hasWindow.checked && ws != null && we != null ? { start: ws, end: we } : null,
    deadline: f.hasDeadline.checked && f.dDate.value ? { date: f.dDate.value, min: parseTime(f.dTime.value) } : null,
    untilDone: f.untilDone.checked,
    timeSensitive: f.timeSensitive.checked,
    scheduled,
    overlapOk: f.overlapOk.checked,
    ...readTaskRepeat(form, base),
  };
  return keepUsual(t, onlyThis ? usualOf(base) : {});
}

// What the form says about the next one, for `t` as it would be saved: { place, length }, each a sentence,
// or null when there's no next one. Only what's true whichever day this one is checked off.
//   onlyThis: the box is ticked; was: what the later ones usually do now ({ place, minutes }).
function nextWords(t, onlyThis, was, today) {
  const had = t.nextId ? findTask(t.nextId) : null;
  if (had && !had.deleted) return { place: "The next one has already come up. Saving here doesn't change it.", length: null };
  if (t.doneAt || !nextTask(t, today, today)) return null;
  const { place, minutes } = usualOf(t);
  const changed = isMovedOnce(keepUsual(t, was));
  const long = lengthLabel(minutes);
  const length = !onlyThis ? `The later ones ${minutes === was.minutes ? 'take' : 'change to'} ${long} too.`
    : t.minutes === minutes ? `The next one takes ${long} too.`
    : `Only this one. The next one goes back to ${long}. To change them all, turn off "Only this one" under Schedule.`;
  const wait = `${onlyThis ? 'waits' : 'wait'} in To be scheduled`;
  if (!place) return { place: onlyThis ? `The next one ${wait}, ${long}.` : `The later ones ${changed ? 'change too: they ' : ''}${wait}, ${long}.`, length };
  // The weekdays it can land on, when its rule says which.
  const rule = ruleOf(t);
  const weekdays = rule.unit === 'week' && rule.after !== 'done'
    ? (rule.days.length ? rule.days : [weekday(anchorOf(t))]).map((d) => (((d + place.day) % 7) + 7) % 7) : null;
  const label = weekdays?.length === 1 ? `${DAY_LONG[weekdays[0]]}s` : weekdays && daysLabel(weekdays).replace('Weekends', 'weekends');
  const n = Math.abs(place.day);
  const day = n ? `${n === 1 ? 'the day' : `${n} days`} ${place.day > 0 ? 'after' : 'before'}` : 'on the day';
  const time = fmtTime(place.start);
  const spot = label ? `${label} at ${time}` : `${time} ${day} ${onlyThis ? 'it' : 'each'} comes up`;
  // As in nextTask: a usual time that no longer fits the limits set here isn't used.
  const fits = (days) => checkPlacement({ ...t, minutes, days }, addDays(t.on, place.day), place.start).ok;
  let unless = place.day < 0 ? `, or ${wait} if that day has gone by` : '';
  if (isMovedOnce(t) && !fits(t.days)) {
    const lands = weekdays || WEEK_ORDER;
    const allowed = fits([]) ? lands.filter((d) => t.days.includes(d)) : [];
    if (!allowed.length) return { place: `The next one ${wait}, ${long}. Its usual time, ${spot}, doesn't fit the limits set here.`, length };
    if (allowed.length < lands.length) unless = `, or ${wait} if that doesn't fit the limits set here`;
  }
  const lead = onlyThis ? 'The next one goes back to' : changed ? 'The later ones change too:' : 'The later ones go to';
  return { place: `${lead} ${spot}, ${long}${unless}.`, length };
}

function readTaskRepeat(form, base) {
  const f = form.elements;
  if (!f.hasRepeat.checked) return { repeat: null, on: null, repeatFrom: null };
  const repeat = readRule(form, true);
  const on = f.rOn.value || todayKey();
  // Changing the rule or its first day starts the count again from that day.
  const moved = f.rMonthBy.options[0]?.value === 'kept' && f.rMonthBy.value !== 'kept';
  const same = !moved && base.on === on && sameRule(ruleOf(base), repeat);
  return { repeat, on, repeatFrom: same ? base.repeatFrom || on : on };
}

function validateTask(form, base, original) {
  const f = form.elements;
  const t = readTask(form, base);
  if (!t.title) return { error: 'Give the task a name.' };
  if (f.hasWindow.checked && (!t.window || t.window.end <= t.window.start)) {
    return { error: 'Set a time window that ends after it starts.' };
  }
  if (t.window && !windowFits(t.window, t.minutes)) {
    return { error: `The time window is shorter than the task. Make it at least ${lengthLabel(t.minutes)}, or the task shorter.` };
  }
  const usually = usualOf(t).minutes;
  if (t.window && !windowFits(t.window, usually)) {
    return { error: `The time window is shorter than the task's usual ${lengthLabel(usually)}. Make it at least that long, or turn off Only this one.` };
  }
  if (f.hasDeadline.checked && !t.deadline) return { error: 'Pick a due date, or turn off Due by.' };
  if (t.repeat) {
    const err = ruleError(t.repeat, t.on);
    if (err) return { error: err };
  }
  if (checkedValue(form, 'sched') === 'set' && !t.scheduled) {
    return { error: 'Pick a day and time, or leave it in To be scheduled.' };
  }
  if (t.scheduled) {
    const today = todayKey();
    const nowMin = nowMinutes();
    const moved =
      !original?.scheduled || original.scheduled.date !== t.scheduled.date || original.scheduled.start !== t.scheduled.start;
    const overdue = deadlineState({ ...t, doneAt: null }, today, nowMin) === 'overdue';
    const check = checkPlacement(t, t.scheduled.date, t.scheduled.start, {
      today,
      ignoreDeadline: overdue,
      notBefore: moved && !t.doneAt ? { date: today, min: nowMin } : null,
    });
    if (!check.ok) return { error: `That time doesn't fit: ${lowerFirst(check.reason)}.` };
  }
  return { task: t };
}

function previewRow(t, today) {
  const cat = category(t.categoryId);
  const c = colorOf(cat);
  return `<div class="row" style="--bg:${c.bg};--fg:${c.fg}">
    <span class="check" aria-hidden="true">${icon('check')}</span>
    <span class="row-main"><span class="row-title">${esc(t.title || 'Task name')}</span><span class="row-sub">${esc(cat ? cat.name : 'No category')}</span></span>
    <span class="row-tags"><span class="pill">${t.timeSensitive ? icon('clock') : ''}${esc(timingLabel(t, today))}</span></span>
  </div>`;
}

export function openTaskEditor(task, preset = {}) {
  if (task && bringBack('task', task, () => openTaskEditor(task, preset), { asItWas: !preset.focusSchedule })) return;
  const today = todayKey();
  const t = task
    ? { ...task }
    : {
        title: '',
        categoryId: preset.categoryId ?? null,
        minutes: 30,
        days: [],
        window: null,
        deadline: null,
        untilDone: false,
        timeSensitive: false,
        scheduled: preset.scheduled ?? null,
        doneAt: null,
        ...preset.fields, // from quick add, already filled in
      };
  const minutes = LENGTHS.includes(t.minutes) ? LENGTHS : [...LENGTHS, t.minutes].sort((a, b) => a - b);
  const rule = ruleOf(t);
  const d = openDialog(`
  <form class="editor" novalidate>
    <header class="editor-head">
      <h2 id="dlg-title">${task ? 'Edit task' : 'Add task'}</h2>
      <button type="button" class="btn icon ghost" data-role="close" aria-label="Close">${icon('x')}</button>
    </header>
    <label class="field"><span class="label">Task</span>
      <input name="title" class="title-input" value="${esc(t.title)}" placeholder="Call the dentist" autocomplete="off" maxlength="200"></label>
    ${typedLine(t)}
    ${task ? origins('task', task) : ''}
    <div class="field"><span class="label" id="tcat">Category</span>
      <div class="cat-chips" role="radiogroup" aria-labelledby="tcat">${categoryChips(t.categoryId)}</div></div>
    <label class="field field-inline"><span class="label">Takes about</span>
      <select name="minutes">${minutes.map((m) => `<option value="${esc(m)}" ${m === t.minutes ? 'selected' : ''}>${lengthLabel(m)}</option>`).join('')}</select></label>
    ${task && rule ? '<p class="hint" data-role="once-length" hidden></p>' : ''}
    <fieldset class="field">
      <legend class="label">When it can be done</legend>
      <div class="day-chips" role="group" aria-label="Days it can be done">${dayChips(t.days || [])}</div>
      <p class="hint">Leave every day off for any day.</p>
      <label class="opt"><input type="checkbox" name="hasWindow" ${t.window ? 'checked' : ''}><span>Between</span>
        <input type="time" name="wStart" step="900" value="${t.window ? timeValue(t.window.start) : ''}" aria-label="Window start">
        <span>and</span>
        <input type="time" name="wEnd" step="900" value="${t.window ? endValue(t.window.end) : ''}" aria-label="Window end"></label>
      <label class="opt"><input type="checkbox" name="hasDeadline" ${t.deadline ? 'checked' : ''}><span>Due by</span>
        <input type="date" name="dDate" value="${esc(t.deadline?.date)}" aria-label="Due date">
        <input type="time" name="dTime" step="900" value="${t.deadline?.min != null ? timeValue(t.deadline.min) : ''}" aria-label="Due time, optional"></label>
      <label class="opt"><input type="checkbox" name="untilDone" ${t.untilDone ? 'checked' : ''}><span>Until done</span>
        <small>Shows up every day until you check it off</small></label>
      <label class="opt"><input type="checkbox" name="timeSensitive" ${t.timeSensitive ? 'checked' : ''}><span>Time sensitive</span>
        <small>Gets an alert as it gets close, once notifications are on</small></label>
    </fieldset>
    <fieldset class="field">
      <legend class="label">Repeats</legend>
      <label class="opt"><input type="checkbox" name="hasRepeat" ${rule ? 'checked' : ''}><span>Repeats</span>
        <small>When you check it off, the next one comes up</small></label>
      <div class="rep-box" data-show="taskrule">
        <label class="opt"><span>${task && rule ? 'This one comes up' : 'First one comes up'}</span>
          <input type="date" name="rOn" value="${esc(t.on || today)}" aria-label="Day it comes up"></label>
        ${repeatFields(rule, t.on || today, true)}
      </div>
    </fieldset>
    <div class="field"><span class="label">Shows as</span><div class="preview"></div></div>
    <fieldset class="field">
      <legend class="label">Schedule</legend>
      <label class="opt"><input type="radio" name="sched" value="later" ${t.scheduled ? '' : 'checked'}><span>Leave in To be scheduled</span></label>
      <label class="opt"><input type="radio" name="sched" value="set" ${t.scheduled ? 'checked' : ''}><span>On</span>
        <input type="date" name="sDate" value="${esc(t.scheduled?.date)}" aria-label="Scheduled day">
        <span>at</span>
        <input type="time" name="sTime" step="900" value="${t.scheduled ? timeValue(t.scheduled.start) : ''}" aria-label="Scheduled time"></label>
      ${task && rule ? `<label class="opt"><input type="checkbox" name="onlyThis" ${preset.focusSchedule || isMovedOnce(t) ? 'checked' : ''}><span>Only this one</span>
        <small data-role="once-next"></small></label>` : ''}
      <label class="opt"><input type="checkbox" name="overlapOk" ${t.overlapOk ? 'checked' : ''}><span>Skip overlap warnings</span>
        <small>No warning when this and something else share a time</small></label>
    </fieldset>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${task ? `<button type="button" class="btn ghost danger" data-role="delete">Delete</button>` : ''}
      ${task ? `<button type="button" class="btn ghost" data-role="done">${task.doneAt ? 'Mark not done' : 'Mark done'}</button>` : ''}
      ${task && rule && !task.doneAt ? `<button type="button" class="btn ghost" data-role="skip">Skip this one</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${task ? 'Save' : 'Add task'}</button>
    </footer>
  </form>`);

  const form = d.querySelector('form');
  const f = form.elements;
  const preview = () => {
    form.querySelector('.preview').innerHTML = previewRow(readTask(form, t), today);
    if (f.onlyThis) sayOnce();
  };
  // What the next one will do, as things are set here now.
  const sayOnce = () => {
    const words = nextWords(readTask(form, t), f.onlyThis.checked, usualOf(t), today);
    form.querySelector('[data-role="once-next"]').textContent = words?.place || '';
    const length = form.querySelector('[data-role="once-length"]');
    length.hidden = !words?.length;
    length.textContent = words?.length || '';
  };
  // Typing into a sub-field turns its option on.
  const turnOn = (inputs, box) => inputs.forEach((i) => i.addEventListener('input', () => { box.checked = true; }));
  turnOn([f.wStart, f.wEnd], f.hasWindow);
  turnOn([f.dDate, f.dTime], f.hasDeadline);
  [f.sDate, f.sTime].forEach((i) => i.addEventListener('input', () => { form.querySelector('input[name="sched"][value="set"]').checked = true; }));
  f.hasWindow.addEventListener('change', () => {
    if (f.hasWindow.checked && !f.wStart.value) { f.wStart.value = '09:00'; f.wEnd.value = '17:00'; }
  });
  f.hasDeadline.addEventListener('change', () => {
    if (f.hasDeadline.checked && !f.dDate.value) f.dDate.value = today;
  });
  const repeatOn = () => f.hasRepeat.checked;
  const syncRepeat = () => { form.querySelector('[data-show="taskrule"]').hidden = !repeatOn(); };
  f.hasRepeat.addEventListener('change', syncRepeat);
  syncRepeat();
  // The day its repeat counts from, while neither the rule nor this one's day has been changed.
  const kept = () => {
    if (!rule || rule.after === 'done' || !t.repeatFrom || f.rOn.value !== t.on) return null;
    if (!(rule.unit === 'year' || (rule.unit === 'month' && (rule.monthBy || 'date') === 'date'))) return null;
    return sameRule(rule, { ...readRule(form, true), monthBy: rule.monthBy }) ? t.repeatFrom : null;
  };
  wireRepeat(form, true, () => f.rOn.value, repeatOn, kept);
  // A new weekly repeat comes up first on the first of its days, until you pick that day yourself.
  // Filled in from quick add, it already does: it moves only when the rule changes, never to a time that
  // has gone by today, and never before a first day that was asked for ("from Jan 4").
  if (!(task && rule)) {
    let picked = false;
    const from = preset.from > today ? preset.from : today;
    // Its scheduled day and due date move with it while they're on that same day.
    const onTime = () => rule && checkedValue(form, 'sched') === 'set' && f.sDate.value === f.rOn.value;
    const dueThen = () => f.hasDeadline.checked && f.dDate.value === f.rOn.value;
    const goneBy = () => rule && [
      onTime() ? parseTime(f.sTime.value) : null,
      dueThen() ? parseTime(f.dTime.value) : null,
      f.hasWindow.checked ? parseEnd(f.wEnd.value) : null,
    ].some((min) => min != null && min <= nowMinutes());
    // Changed and changed back, whatever else is different: the unit it was filled in with, on the same days.
    const isBack = () => rule && f.rUnit.value === rule.unit
      && (rule.unit !== 'week' || [...form.querySelectorAll('input[name="rDay"]')].every((i) => i.checked === i.defaultChecked));
    const firstDay = () => {
      const now = readRule(form, true);
      if (isBack()) return t.on;
      const first = firstWeeklyDay(now, from);
      return first === today && goneBy() ? firstWeeklyDay(now, addDays(today, 1)) : first;
    };
    f.rOn.addEventListener('input', () => { picked = true; });
    f.rMonthBy.addEventListener('input', () => { f.rMonthBy.dataset.value = f.rMonthBy.value; });
    form.addEventListener('change', (e) => {
      if (picked || !repeatOn() || e.target.name === 'rOn') return;
      if (rule && !['rDay', 'rUnit', 'rAfter'].includes(e.target.name)) return;
      const first = firstDay();
      // Back to months: which day of the month comes back with the first day it goes with.
      const months = rule?.unit === 'month' && e.target.name === 'rUnit' && isBack();
      if (months) f.rMonthBy.value = '';
      if (first && (months || first !== f.rOn.value)) {
        if (onTime()) f.sDate.value = first;
        if (dueThen()) f.dDate.value = first;
        f.rOn.value = first;
        f.rOn.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }
  form.addEventListener('input', preview);
  form.addEventListener('change', preview);
  preview();

  // The task to save, or null when the form says what's wrong. Saved somewhere else since it was opened,
  // the form first catches up with that. words: what to add to the message then.
  const check = () => {
    const now = task ? latest(task, findTask) : null;
    const since = task && now.updatedAt !== task.updatedAt ? catchUp('task', () => openTaskEditor(now, preset)) : null;
    const front = since ? dialog().querySelector('form') : form;
    const result = since?.lost ? { error: 'Check it, then save again.' } : validateTask(front, now || t, since ? now : task);
    if (!result.error) return { task: result.task, words: since?.words };
    showError(front, result.error);
    return null;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const result = check();
    if (!result) return;
    await withUndo(async (close) => {
      await save('tasks', result.task);
      close();
      preset.saved?.();
      return `${task ? 'Task saved' : 'Task added'}${result.words ? `. ${result.words}` : ''}`;
    }, { undone: preset.undone });
  });

  wireClose(d);
  // Deleting a repeating task ends the series, so the second click says so.
  wireDelete(d.querySelector('[data-role="delete"]'), () => (rule ? 'Delete all' : 'Confirm delete'), async () => {
    await withUndo(async (close) => {
      await remove('tasks', task.id);
      close();
      return rule ? 'Deleted. It won\'t come up again.' : 'Task deleted';
    });
  });
  // Both save what was typed too, so the next one has it as well, and one Undo takes back all of it.
  d.querySelector('[data-role="skip"]')?.addEventListener('click', async () => {
    const result = check();
    if (!result) return;
    await withUndo(async (close) => {
      const words = await skipTask(result.task);
      close();
      return words;
    });
  });
  d.querySelector('[data-role="done"]')?.addEventListener('click', async () => {
    const typed = isDirty();
    const current = typed ? check()?.task : latest(task, findTask);
    if (!current) return;
    await withUndo(async (close) => {
      let words = '';
      if (!!current.doneAt === !!task.doneAt) words = await changeDone(current);
      else if (typed) { // another device already did
        await save('tasks', current);
        words = 'Task saved';
      }
      close();
      return words;
    });
  });

  if (preset.focusSchedule) {
    form.querySelector('input[name="sched"][value="set"]').checked = true;
    f.sDate.focus();
  } else if (!task) {
    focusName(f.title);
  }
}

/* ---------- Events ---------- */

export function openEventEditor(ev, preset = {}) {
  const today = todayKey();
  const occ = ev && ruleOf(ev) ? preset.occurrenceDate || null : null;
  const all = !!occ && !!preset.all; // opened on a day, but for all of them
  const ex = occ ? ev.exceptions?.[occ] || {} : {};
  const startDefault = preset.start ?? defaultStart(preset.date || today, today, nowMinutes());
  const base = ev || {
    title: '',
    categoryId: null,
    repeat: 'once',
    date: preset.date || today,
    days: [weekday(preset.date || today)],
    startDate: preset.date || today,
    start: startDefault,
    end: preset.end ?? Math.min(startDefault + 60, 1440),
    exceptions: {},
    ...preset.fields, // from quick add, already filled in
  };
  const dayValues = { title: ex.title ?? base.title, categoryId: ('categoryId' in ex ? ex.categoryId : base.categoryId) ?? null, start: ex.start ?? base.start, end: ex.end ?? base.end };
  const seriesValues = { title: base.title, categoryId: base.categoryId ?? null, start: base.start, end: base.end };
  const v = { ...(all ? seriesValues : dayValues), rule: ruleOf(base) };
  const d = openDialog(`
  <form class="editor" novalidate>
    <header class="editor-head">
      <h2 id="dlg-title">${ev ? 'Edit event' : 'Add event'}</h2>
      <button type="button" class="btn icon ghost" data-role="close" aria-label="Close">${icon('x')}</button>
    </header>
    <label class="field"><span class="label">Event</span>
      <input name="title" class="title-input" value="${esc(v.title)}" placeholder="Shift" autocomplete="off" maxlength="200"></label>
    ${typedLine(base)}
    <div class="field"><span class="label" id="ecat">Category</span>
      <div class="cat-chips" role="radiogroup" aria-labelledby="ecat">${categoryChips(v.categoryId)}</div></div>
    ${occ ? `<fieldset class="field"><legend class="label">Change</legend>
      <label class="opt"><input type="radio" name="scope" value="one" ${all ? '' : 'checked'}><span>Only ${fmtLong(occ)}</span></label>
      <label class="opt"><input type="radio" name="scope" value="all" ${all ? 'checked' : ''}><span>All of them</span></label></fieldset>` : ''}
    <fieldset class="field" data-show="series">
      <legend class="label">Repeats</legend>
      <div class="choice-row">
        <label class="opt"><input type="radio" name="repeat" value="once" ${v.rule ? '' : 'checked'}><span>One time</span></label>
        <label class="opt"><input type="radio" name="repeat" value="repeats" ${v.rule ? 'checked' : ''}><span>Repeats</span></label>
      </div>
      <div class="rep-box" data-show="rule">
        <label class="opt"><span>Starting</span><input type="date" name="startDate" value="${esc(base.startDate || base.date || today)}" aria-label="Starting date"></label>
        ${repeatFields(v.rule, base.startDate || base.date || today, false)}
      </div>
    </fieldset>
    <label class="field field-inline" data-show="date"><span class="label">Date</span>
      <input type="date" name="date" value="${esc(occ || base.date || today)}"></label>
    <div class="field"><span class="label">Time</span>
      <div class="opt"><input type="time" name="start" step="900" value="${timeValue(v.start)}" aria-label="Start time"><span>to</span>
      <input type="time" name="end" step="900" value="${endValue(v.end)}" aria-label="End time">
      <small class="ev-length" aria-live="polite"></small></div>
      <label class="opt"><input type="checkbox" name="overlapOk" ${base.overlapOk ? 'checked' : ''}><span>Skip overlap warnings</span>
        <small>No warning when this and something else share a time</small></label></div>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${ev ? `<button type="button" class="btn ghost danger" data-role="delete">Delete</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${ev ? 'Save' : 'Add event'}</button>
    </footer>
  </form>`);

  const form = d.querySelector('form');
  const f = form.elements;
  const scope = () => checkedValue(form, 'scope') || 'all';
  const repeating = () => (!occ || scope() === 'all') && checkedValue(form, 'repeat') === 'repeats';
  const sync = () => {
    const series = !occ || scope() === 'all';
    form.querySelector('[data-show="series"]').hidden = !series;
    form.querySelector('[data-show="rule"]').hidden = !repeating();
    form.querySelector('[data-show="date"]').hidden = repeating();
  };
  form.addEventListener('change', sync);
  sync();
  wireRepeat(form, false, () => f.startDate.value, repeating);

  // Moving the start moves the end with it, keeping the length last set with the end time,
  // even if the end of the day squeezed it on the way. The length shows beside the times.
  const length = () => {
    const s = parseTime(f.start.value);
    const e = parseEnd(f.end.value);
    return s != null && e != null && e > s ? e - s : null;
  };
  let wanted = length() ?? 60;
  const showLength = () => {
    const n = length();
    form.querySelector('.ev-length').textContent = n ? lengthLabel(n) : '';
  };
  f.start.addEventListener('input', () => {
    const s = parseTime(f.start.value);
    if (s != null) f.end.value = endValue(keepLength(s, s + wanted, s, 1440));
    showLength();
  });
  f.end.addEventListener('input', () => {
    wanted = length() ?? wanted;
    showLength();
  });
  showLength();

  // Switching between "Only this day" and "All of them" shows that choice's title, category and
  // times, so saving all of them doesn't copy one day's changes onto every day.
  if (occ) {
    form.addEventListener('change', (e) => {
      if (e.target.name !== 'scope') return;
      const shown = { title: f.title.value, categoryId: checkedValue(form, 'categoryId') || null, start: parseTime(f.start.value), end: parseEnd(f.end.value) };
      const [from, to] = scope() === 'all' ? [dayValues, seriesValues] : [seriesValues, dayValues];
      const next = scopeSwap(shown, from, to);
      if (next.title !== shown.title) f.title.value = next.title;
      if (next.categoryId !== shown.categoryId) {
        const chip = form.querySelector(`input[name="categoryId"][value="${CSS.escape(next.categoryId ?? '')}"]`);
        if (chip) chip.checked = true;
      }
      if (next.start !== shown.start) f.start.value = timeValue(next.start);
      if (next.end !== shown.end) {
        f.end.value = endValue(next.end);
        f.end.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
  }

  // A one-time event made to repeat starts on its own date and weekday (you can change both).
  if (!v.rule) {
    form.addEventListener('change', (e) => {
      if (e.target.name !== 'repeat' || e.target.value !== 'repeats' || !f.date.value) return;
      f.startDate.value = f.date.value;
      const day = String(weekday(f.date.value));
      form.querySelectorAll('input[name="rDay"]').forEach((c) => { c.checked = c.value === day; });
      f.startDate.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  // The form to save, and the event as it is now. Saved somewhere else since it was opened, the form first
  // catches up with that, as a task's does. Null when it has to be looked at again: what was typed for one
  // day would go somewhere else than the form said.
  const check = () => {
    const cur = latest(ev, findEvent);
    if (!ev || cur.updatedAt === ev.updatedAt) return { form, cur, words: '' };
    const one = !!occ && scope() === 'one';
    const on = (e) => !!preset.occurrenceDate && !!ruleOf(e) && eventOccurrences([e], preset.occurrenceDate).length > 0;
    const comesUp = on({ ...cur, exceptions: {} });
    // A day given another date here is on its own from now on, whatever became of the others.
    if (one && !comesUp && f.date.value && f.date.value !== occ) return { form, cur, words: 'What was changed somewhere else since is kept too.' };
    const out = one && comesUp && on(ev) && !on(cur);
    const draw = (e) => openEventEditor(e, { ...preset, all: !!occ && !one, occurrenceDate: comesUp || e === ev ? preset.occurrenceDate : null });
    const since = catchUp('event', () => draw(cur), occ && !one ? () => draw(ev) : null);
    const front = dialog().querySelector('form');
    const problem = out ? 'This day was taken out or moved somewhere else since. Save again to put it back.'
      : one && !comesUp ? `This no longer comes up on ${fmtLong(occ)}: its days were changed somewhere else since. ${ruleOf(cur) ? 'Saving now changes all of them.' : "It's one event now, and saving changes that one."}`
        : front.elements.scope && !occ ? 'The days this comes up on were changed somewhere else since. Check it, then save again.'
          : since.lost ? 'Check it, then save again.' : '';
    if (!problem) return { form: front, cur, words: since.words };
    showError(front, problem);
    return null;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const at = check();
    if (at) await saveEvent(at);
  });

  const saveEvent = async ({ form: now, cur, words }) => {
    const n = now.elements;
    const one = !!occ && checkedValue(now, 'scope') === 'one';
    const title = n.title.value.trim();
    const categoryId = checkedValue(now, 'categoryId') || null;
    const start = parseTime(n.start.value);
    const end = parseEnd(n.end.value);
    if (!title) return showError(now, 'Give the event a name.');
    if (start == null || end == null || end <= start) return showError(now, 'Set an end time after the start time.');
    const overlapOk = n.overlapOk.checked;
    const rule = !one && checkedValue(now, 'repeat') === 'repeats' ? readRule(now, false) : null;
    const startDate = n.startDate.value || today;
    if (rule) {
      const err = ruleError(rule, startDate);
      if (err) return showError(now, err);
    }
    await withUndo(async (close) => {
      if (one) {
        const date = n.date.value || occ;
        let exceptions = { ...(cur.exceptions || {}) };
        if (date === occ) {
          exceptions = withDayChange(exceptions, occ, dayChange(cur, { title, categoryId, start, end }));
        } else {
          exceptions[occ] = { cancelled: true };
          await save('events', { title, categoryId, repeat: 'once', date, start, end, from: ev.id, overlapOk });
        }
        await save('events', { ...cur, exceptions, ...(overlapOk === !!base.overlapOk ? {} : { overlapOk }) });
      } else {
        const exceptions = cur ? followSeries(cur.exceptions, cur) : {};
        const rec = { ...(cur || (base.typed ? { typed: base.typed } : {})), title, categoryId, repeat: rule || 'once', start, end, overlapOk, exceptions };
        delete rec.days; // older weekly events kept their days here; the rule has them now
        if (rule) {
          rec.startDate = startDate;
          delete rec.date;
        } else {
          rec.date = n.date.value || today;
        }
        await save('events', rec);
      }
      close();
      preset.saved?.();
      return `${ev ? 'Event saved' : 'Event added'}${words ? `. ${words}` : ''}`;
    }, { undone: preset.undone });
  };

  wireClose(d);
  wireDelete(
    d.querySelector('[data-role="delete"]'),
    () => (occ && scope() === 'one' ? 'Delete this day' : 'Confirm delete'),
    async () => {
      await withUndo(async (close) => {
        if (occ && scope() === 'one') {
          const cur = latest(ev, findEvent);
          if (findEvent(ev.id)?.deleted) { // saving it would bring all the others back
            close();
            return 'This event was already deleted somewhere else';
          }
          await save('events', { ...cur, exceptions: { ...(cur.exceptions || {}), [occ]: { cancelled: true } } });
        } else {
          await remove('events', ev.id);
          for (const m of movedDays(state.events, ev.id)) await remove('events', m.id);
        }
        close();
        return 'Event deleted';
      });
    },
  );
  if (!ev) focusName(f.title);
}
