// Add and edit dialogs for tasks and events.

import { save, remove, live, category } from './store.js';
import { colorOf } from './palette.js';
import { esc, openDialog, closeDialog, lowerFirst } from './ui.js';
import { DAY_SHORT, WEEK_ORDER, todayKey, nowMinutes, parseTime, timeValue, fmtLong, weekday } from './dates.js';
import { timingLabel, checkPlacement, deadlineState } from './timing.js';
import { icon } from './icons.js';
import { withUndo } from './undo.js';

const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
const lengthLabel = (m) => (m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`);

function categoryChips(selected) {
  const chip = (id, label, c) =>
    `<label class="cat-chip" style="--bg:${c.bg};--fg:${c.fg}"><input type="radio" name="categoryId" value="${esc(id)}" ${String(selected ?? '') === id ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  return live('categories').map((c) => chip(c.id, c.name, colorOf(c))).join('') + chip('', 'None', colorOf(null));
}

function dayChips(days) {
  return WEEK_ORDER.map(
    (d) => `<label class="day-chip"><input type="checkbox" name="day" value="${d}" ${days.includes(d) ? 'checked' : ''}><span aria-label="${DAY_SHORT[d]}">${DAY_SHORT[d].slice(0, 2)}</span></label>`,
  ).join('');
}

const checkedValue = (form, name) => form.querySelector(`input[name="${name}"]:checked`)?.value;
const checkedDays = (form) => [...form.querySelectorAll('input[name="day"]:checked')].map((i) => Number(i.value));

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
  };
}

function validateTask(form, base, original) {
  const f = form.elements;
  const t = readTask(form, base);
  if (!t.title) return { error: 'Give the task a name.' };
  if (f.hasWindow.checked && (!t.window || t.window.end <= t.window.start)) {
    return { error: 'Set a time window that ends after it starts.' };
  }
  if (f.hasDeadline.checked && !t.deadline) return { error: 'Pick a due date, or turn off Due by.' };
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
    <div class="field"><span class="label">Shows as</span><div class="preview"></div></div>
    <fieldset class="field">
      <legend class="label">Schedule</legend>
      <label class="opt"><input type="radio" name="sched" value="later" ${t.scheduled ? '' : 'checked'}><span>Leave in To be scheduled</span></label>
      <label class="opt"><input type="radio" name="sched" value="set" ${t.scheduled ? 'checked' : ''}><span>On</span>
        <input type="date" name="sDate" value="${esc(t.scheduled?.date)}" aria-label="Scheduled day">
        <span>at</span>
        <input type="time" name="sTime" step="900" value="${t.scheduled ? timeValue(t.scheduled.start) : ''}" aria-label="Scheduled time"></label>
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
    await withUndo(async () => {
      await save('tasks', { ...task, doneAt: task.doneAt ? null : Date.now() });
      closeDialog();
      return task.doneAt ? 'Back on the list' : 'Checked off';
    });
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
  const occ = ev && ev.repeat === 'weekly' ? preset.occurrenceDate || null : null;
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
      <label class="opt"><input type="radio" name="scope" value="all"><span>Every week</span></label></fieldset>` : ''}
    <fieldset class="field" data-show="series">
      <legend class="label">Repeats</legend>
      <div class="choice-row">
        <label class="opt"><input type="radio" name="repeat" value="once" ${base.repeat === 'weekly' ? '' : 'checked'}><span>One time</span></label>
        <label class="opt"><input type="radio" name="repeat" value="weekly" ${base.repeat === 'weekly' ? 'checked' : ''}><span>Every week</span></label>
      </div>
    </fieldset>
    <label class="field field-inline" data-show="date"><span class="label">Date</span>
      <input type="date" name="date" value="${esc(occ || base.date || today)}"></label>
    <div class="field" data-show="weekly"><span class="label" id="edays">Days</span>
      <div class="day-chips" role="group" aria-labelledby="edays">${dayChips(base.days || [])}</div>
      <label class="opt"><span>Starting</span><input type="date" name="startDate" value="${esc(base.startDate || today)}" aria-label="Starting date"></label></div>
    <div class="field"><span class="label">Time</span>
      <div class="opt"><input type="time" name="start" step="900" value="${timeValue(v.start)}" aria-label="Start time"><span>to</span>
      <input type="time" name="end" step="900" value="${timeValue(v.end)}" aria-label="End time"></div></div>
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
  const sync = () => {
    const series = !occ || scope() === 'all';
    const weekly = checkedValue(form, 'repeat') === 'weekly';
    form.querySelector('[data-show="series"]').hidden = !series;
    form.querySelector('[data-show="weekly"]').hidden = !(series && weekly);
    form.querySelector('[data-show="date"]').hidden = series && weekly;
  };
  form.addEventListener('change', sync);
  sync();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = f.title.value.trim();
    const categoryId = checkedValue(form, 'categoryId') || null;
    const start = parseTime(f.start.value);
    const end = parseTime(f.end.value);
    if (!title) return showError(form, 'Give the event a name.');
    if (start == null || end == null || end <= start) return showError(form, 'Set an end time after the start time.');
    if (!(occ && scope() === 'one') && checkedValue(form, 'repeat') === 'weekly' && !checkedDays(form).length) {
      return showError(form, 'Pick at least one day.');
    }
    await withUndo(async () => {
      if (occ && scope() === 'one') {
        const date = f.date.value || occ;
        const exceptions = { ...(ev.exceptions || {}) };
        if (date === occ) {
          exceptions[occ] = { title, categoryId, start, end };
        } else {
          exceptions[occ] = { cancelled: true };
          await save('events', { title, categoryId, repeat: 'once', date, start, end, from: ev.id });
        }
        await save('events', { ...ev, exceptions });
      } else {
        const repeat = checkedValue(form, 'repeat');
        const rec = { ...(ev || {}), title, categoryId, repeat, start, end, exceptions: ev?.exceptions || {} };
        if (repeat === 'weekly') {
          rec.days = checkedDays(form);
          rec.startDate = f.startDate.value || today;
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
