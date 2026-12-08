// Add and edit dialogs for tasks and events.

import { save, remove, live, category } from './store.js';
import { colorOf } from './palette.js';
import { esc, openDialog, closeDialog, lowerFirst } from './ui.js';
import { DAY_SHORT, WEEK_ORDER, todayKey, nowMinutes, parseTime, timeValue, fmtLong, weekday } from './dates.js';
import { timingLabel, checkPlacement, deadlineState } from './timing.js';
import { UNITS, ruleOf, anchorOf, describeRule, monthChoices } from './repeat.js';
import { icon } from './icons.js';
import { withUndo } from './undo.js';
import { toggleDone } from './done.js';

const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
const lengthLabel = (m) =>
  m < 60 ? `${m} minutes` : m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : m === 60 ? '1 hour' : `${m / 60} hours`;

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
      <input type="number" class="num" name="rEvery" min="1" max="99" step="1" value="${n}" inputmode="numeric" aria-label="How many">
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
  if (unit === 'month' && after === 'schedule') rule.monthBy = f.rMonthBy.value || 'date';
  if (isTask) rule.after = after;
  return rule;
}

function ruleError(rule, anchor) {
  if (rule.unit === 'week' && rule.after !== 'done' && !rule.days.length) return 'Pick at least one day for it to repeat on.';
  if (rule.until && anchor && rule.until < anchor) return 'Set the end date on or after the day it starts.';
  return '';
}

// Shows the parts that apply, keeps the labels right, and says the rule in words.
function wireRepeat(form, isTask, anchor, active) {
  const f = form.elements;
  const sync = () => {
    const done = isTask && checkedValue(form, 'rAfter') === 'done';
    const n = Math.max(1, Math.floor(Number(f.rEvery.value) || 1));
    [...f.rUnit.options].forEach((o) => { o.textContent = `${o.value}${n > 1 ? 's' : ''}`; });
    const a = anchor() || todayKey();
    const keep = f.rMonthBy.value || f.rMonthBy.dataset.value;
    f.rMonthBy.innerHTML = monthChoices(a).map((c) => `<option value="${c.value}">${esc(c.label)}</option>`).join('');
    f.rMonthBy.value = [...f.rMonthBy.options].some((o) => o.value === keep) ? keep : 'date';
    form.querySelector('[data-rep="week"]').hidden = f.rUnit.value !== 'week' || done;
    form.querySelector('[data-rep="month"]').hidden = f.rUnit.value !== 'month' || done;
    form.querySelector('.rep-sum').textContent = active() ? describeRule(readRule(form, isTask), a) : '';
  };
  f.rUntil.addEventListener('input', () => { f.rHasUntil.checked = true; });
  form.addEventListener('input', sync);
  form.addEventListener('change', sync);
  sync();
}

function showError(form, message) {
  form.querySelector('.form-error').textContent = message;
}

function wireClose(d) {
  d.querySelectorAll('[data-role="close"]').forEach((b) => b.addEventListener('click', closeDialog));
}

// A delete button that asks for a second click before acting.
function wireDelete(button, label, onConfirm) {
  if (!button) return;
  button.addEventListener('click', async () => {
    if (!button.dataset.armed) {
      button.dataset.armed = '1';
      button.textContent = label();
      return;
    }
    await onConfirm();
  });
}

/* ---------- Tasks ---------- */

function readTask(form, base) {
  const f = form.elements;
  const days = checkedDays(form);
  const ws = parseTime(f.wStart.value);
  const we = parseTime(f.wEnd.value);
  const scheduled =
    checkedValue(form, 'sched') === 'set' && f.sDate.value && f.sTime.value
      ? { date: f.sDate.value, start: parseTime(f.sTime.value) }
      : null;
  return {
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
}

function readTaskRepeat(form, base) {
  const f = form.elements;
  if (!f.hasRepeat.checked) return { repeat: null, on: null, repeatFrom: null };
  const repeat = readRule(form, true);
  const on = f.rOn.value || todayKey();
  // Changing the rule or its first day starts the count again from that day.
  const same = base.on === on && JSON.stringify(ruleOf(base)) === JSON.stringify(repeat);
  return { repeat, on, repeatFrom: same ? base.repeatFrom || on : on };
}

function validateTask(form, base, original) {
  const f = form.elements;
  const t = readTask(form, base);
  if (!t.title) return { error: 'Give the task a name.' };
  if (f.hasWindow.checked && (!t.window || t.window.end <= t.window.start)) {
    return { error: 'Set a time window that ends after it starts.' };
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
      <input name="title" class="title-input" value="${esc(t.title)}" placeholder="Call the dentist" autocomplete="off" maxlength="120"></label>
    <div class="field"><span class="label" id="tcat">Category</span>
      <div class="cat-chips" role="radiogroup" aria-labelledby="tcat">${categoryChips(t.categoryId)}</div></div>
    <label class="field field-inline"><span class="label">Takes about</span>
      <select name="minutes">${minutes.map((m) => `<option value="${m}" ${m === t.minutes ? 'selected' : ''}>${lengthLabel(m)}</option>`).join('')}</select></label>
    <fieldset class="field">
      <legend class="label">When it can be done</legend>
      <div class="day-chips" role="group" aria-label="Days it can be done">${dayChips(t.days || [])}</div>
      <p class="hint">Leave every day off for any day.</p>
      <label class="opt"><input type="checkbox" name="hasWindow" ${t.window ? 'checked' : ''}><span>Between</span>
        <input type="time" name="wStart" step="900" value="${t.window ? timeValue(t.window.start) : ''}" aria-label="Window start">
        <span>and</span>
        <input type="time" name="wEnd" step="900" value="${t.window ? timeValue(t.window.end) : ''}" aria-label="Window end"></label>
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
      <label class="opt"><input type="checkbox" name="overlapOk" ${t.overlapOk ? 'checked' : ''}><span>Skip overlap warnings</span>
        <small>No warning when this and something else share a time</small></label>
    </fieldset>
    <p class="form-error" role="alert"></p>
    <footer class="editor-actions">
      ${task ? `<button type="button" class="btn ghost danger" data-role="delete">Delete</button>` : ''}
      ${task ? `<button type="button" class="btn ghost" data-role="done">${task.doneAt ? 'Mark not done' : 'Mark done'}</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn cancel" data-role="close">Cancel</button>
      <button type="submit" class="btn primary">${task ? 'Save' : 'Add task'}</button>
    </footer>
  </form>`);

  const form = d.querySelector('form');
  const f = form.elements;
  const preview = () => {
    form.querySelector('.preview').innerHTML = previewRow(readTask(form, t), today);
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
  wireRepeat(form, true, () => f.rOn.value, repeatOn);
  form.addEventListener('input', preview);
  form.addEventListener('change', preview);
  preview();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const result = validateTask(form, t, task);
    if (result.error) return showError(form, result.error);
    await withUndo(async () => {
      await save('tasks', result.task);
      closeDialog();
      return task ? 'Task saved' : 'Task added';
    });
  });

  wireClose(d);
  wireDelete(d.querySelector('[data-role="delete"]'), () => 'Confirm delete', async () => {
    await withUndo(async () => {
      await remove('tasks', task.id);
      closeDialog();
      return 'Task deleted';
    });
  });
  d.querySelector('[data-role="done"]')?.addEventListener('click', async () => {
    closeDialog();
    await toggleDone(task);
  });

  if (preset.focusSchedule) {
    form.querySelector('input[name="sched"][value="set"]').checked = true;
    f.sDate.focus();
  } else if (!task) {
    f.title.focus();
  }
}

/* ---------- Events ---------- */

export function openEventEditor(ev, preset = {}) {
  const today = todayKey();
  const occ = ev && ruleOf(ev) ? preset.occurrenceDate || null : null;
  const ex = occ ? ev.exceptions?.[occ] || {} : {};
  const startDefault = preset.start ?? 9 * 60;
  const base = ev || {
    title: '',
    categoryId: null,
    repeat: 'once',
    date: preset.date || today,
    days: [weekday(preset.date || today)],
    startDate: preset.date || today,
    start: startDefault,
    end: preset.end ?? Math.min(startDefault + 60, 1435),
    exceptions: {},
  };
  const v = {
    title: ex.title ?? base.title,
    rule: ruleOf(base),
    categoryId: 'categoryId' in ex ? ex.categoryId : base.categoryId,
    start: ex.start ?? base.start,
    end: ex.end ?? base.end,
  };
  const d = openDialog(`
  <form class="editor" novalidate>
    <header class="editor-head">
      <h2 id="dlg-title">${ev ? 'Edit event' : 'Add event'}</h2>
      <button type="button" class="btn icon ghost" data-role="close" aria-label="Close">${icon('x')}</button>
    </header>
    <label class="field"><span class="label">Event</span>
      <input name="title" class="title-input" value="${esc(v.title)}" placeholder="Shift" autocomplete="off" maxlength="120"></label>
    <div class="field"><span class="label" id="ecat">Category</span>
      <div class="cat-chips" role="radiogroup" aria-labelledby="ecat">${categoryChips(v.categoryId)}</div></div>
    ${occ ? `<fieldset class="field"><legend class="label">Change</legend>
      <label class="opt"><input type="radio" name="scope" value="one" checked><span>Only ${fmtLong(occ)}</span></label>
      <label class="opt"><input type="radio" name="scope" value="all"><span>All of them</span></label></fieldset>` : ''}
    <fieldset class="field" data-show="series">
      <legend class="label">Repeats</legend>
      <div class="choice-row">
        <label class="opt"><input type="radio" name="repeat" value="once" ${v.rule ? '' : 'checked'}><span>One time</span></label>
        <label class="opt"><input type="radio" name="repeat" value="repeats" ${v.rule ? 'checked' : ''}><span>Repeats</span></label>
      </div>
      <div class="rep-box" data-show="rule">
        <label class="opt"><span>Starting</span><input type="date" name="startDate" value="${esc(base.startDate || today)}" aria-label="Starting date"></label>
        ${repeatFields(v.rule, base.startDate || today, false)}
      </div>
    </fieldset>
    <label class="field field-inline" data-show="date"><span class="label">Date</span>
      <input type="date" name="date" value="${esc(occ || base.date || today)}"></label>
    <div class="field"><span class="label">Time</span>
      <div class="opt"><input type="time" name="start" step="900" value="${timeValue(v.start)}" aria-label="Start time"><span>to</span>
      <input type="time" name="end" step="900" value="${timeValue(v.end)}" aria-label="End time"></div>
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

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = f.title.value.trim();
    const categoryId = checkedValue(form, 'categoryId') || null;
    const start = parseTime(f.start.value);
    const end = parseTime(f.end.value);
    if (!title) return showError(form, 'Give the event a name.');
    if (start == null || end == null || end <= start) return showError(form, 'Set an end time after the start time.');
    const overlapOk = f.overlapOk.checked;
    const rule = repeating() ? readRule(form, false) : null;
    const startDate = f.startDate.value || today;
    if (rule) {
      const err = ruleError(rule, startDate);
      if (err) return showError(form, err);
    }
    await withUndo(async () => {
      if (occ && scope() === 'one') {
        const date = f.date.value || occ;
        const exceptions = { ...(ev.exceptions || {}) };
        if (date === occ) {
          exceptions[occ] = { title, categoryId, start, end };
        } else {
          exceptions[occ] = { cancelled: true };
          await save('events', { title, categoryId, repeat: 'once', date, start, end, from: ev.id, overlapOk });
        }
        await save('events', { ...ev, exceptions, overlapOk });
      } else {
        const rec = { ...(ev || {}), title, categoryId, repeat: rule || 'once', start, end, overlapOk, exceptions: ev?.exceptions || {} };
        delete rec.days; // older weekly events kept their days here; the rule has them now
        if (rule) {
          rec.startDate = startDate;
          delete rec.date;
        } else {
          rec.date = f.date.value || today;
        }
        await save('events', rec);
      }
      closeDialog();
      return ev ? 'Event saved' : 'Event added';
    });
  });

  wireClose(d);
  wireDelete(
    d.querySelector('[data-role="delete"]'),
    () => (occ && scope() === 'one' ? 'Delete this day' : 'Confirm delete'),
    async () => {
      await withUndo(async () => {
        if (occ && scope() === 'one') {
          await save('events', { ...ev, exceptions: { ...(ev.exceptions || {}), [occ]: { cancelled: true } } });
        } else {
          await remove('events', ev.id);
        }
        closeDialog();
        return 'Event deleted';
      });
    },
  );
  if (!ev) f.title.focus();
}
