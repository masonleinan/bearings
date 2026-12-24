// Week: day columns with events and scheduled tasks. Drag a waiting task onto a time to
// schedule it; drag a block to move it; drag a block's top or bottom edge to change its
// length; drag a task back to the waiting list to unschedule. While dragging, the label
// says if the new time would overlap something.
// A laptop shows the whole week; a phone shows three days at a time, and touch dragging
// starts with press and hold so a quick swipe still scrolls.

import { state, save, findTask, findEvent, category } from '../store.js';
import {
  itemsOn, toBeScheduled, blockedRanges, layoutLanes, isMissed, eventOccurrences, overlapsOn, overlapNote, dayChange, withDayChange,
} from '../plan.js';
import {
  addDays, startOfWeek, fromKey, fmtTime, fmtRange, fmtShortDate, dayWord, diffDays,
  DAY_SHORT, MONTH_SHORT, MONTH_LONG, todayKey, nowMinutes, snapTo, fmtRangeShort,
} from '../dates.js';
import { checkPlacement, deadlineState, deadlineLabel } from '../timing.js';
import { taskRow, byUrgency } from '../rows.js';
import { colorOf } from '../palette.js';
import { esc, onAction, toast, rerender, lowerFirst } from '../ui.js';
import { icon } from '../icons.js';
import { openTaskEditor, openEventEditor } from '../editors.js';
import { withUndo } from '../undo.js';
import { focusDay, setFocus, tabs } from './calendar.js';
import { ruleOf, changeOnce, thisOne, othersStay } from '../repeat.js';
import { holidayLine } from '../holidays.js';

const H = 48; // pixels per hour
const PHONE_DAYS = 3;
const narrow = matchMedia('(max-width: 760px)');
let scrollTop = null;
let drag = null;

export const isDragging = () => !!drag;

const dayCount = () => (narrow.matches ? PHONE_DAYS : 7);
const firstShown = () => (narrow.matches ? focusDay() : startOfWeek(focusDay()));

const lengthText = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m / 60} hr`);

function rangeTitle(start, count, today) {
  const end = addDays(start, count - 1);
  const a = fromKey(start);
  const b = fromKey(end);
  const year = a.getFullYear() !== fromKey(today).getFullYear() ? `, ${a.getFullYear()}` : '';
  const month = (count < 7 ? MONTH_SHORT : MONTH_LONG)[a.getMonth()]; // short on a phone, to fit
  if (a.getMonth() === b.getMonth()) return `${month} ${a.getDate()} to ${b.getDate()}${year}`;
  return `${fmtShortDate(start)} to ${fmtShortDate(end)}${year}`;
}

function block(it, ctx) {
  const c = colorOf(category(it.categoryId));
  const isTask = it.kind === 'task';
  const done = isTask && it.done;
  const missed = isTask && isMissed(it.ref, ctx.today, ctx.nowMin);
  const height = Math.max(((it.end - it.start) / 60) * H - 2, 16);
  const w = 100 / it.lanes;
  const cls = ['blk', isTask ? 'is-task' : 'is-event', done && 'is-done', missed && 'is-missed', height < 36 && 'short', height >= 60 && 'tall']
    .filter(Boolean)
    .join(' ');
  const label = `${it.title}, ${fmtRange(it.start, it.end)}${missed ? ', missed' : ''}${done ? ', done' : ''}`;
  // Grab the top or bottom edge to change the length. Short blocks keep only the bottom one.
  const edges = `${height >= 28 ? '<span class="blk-edge top" data-edge="top" aria-hidden="true"></span>' : ''}<span class="blk-edge bottom" data-edge="bottom" aria-hidden="true"></span>`;
  return `<div class="${cls}" role="button" tabindex="0" data-action="open-block"
    data-drag="${it.kind}" data-id="${esc(it.id)}" data-date="${esc(it.date)}" data-start="${esc(it.start)}" data-end="${esc(it.end)}"
    aria-label="${esc(label)}" title="${esc(label)}"
    style="--bg:${c.bg};--fg:${c.fg};top:${(it.start / 60) * H + 1}px;height:${height}px;left:calc(${it.lane * w}% + 2px);width:calc(${w}% - 4px)">
    <span class="blk-title">${isTask ? `<span class="blk-dot" aria-hidden="true"></span>` : ''}${esc(it.title)}</span>
    <span class="blk-time">${fmtRangeShort(it.start, it.end)}</span>${edges}
  </div>`;
}

function dayColumn(date, ctx) {
  const items = layoutLanes(itemsOn(state, date));
  const isToday = date === ctx.today;
  return `<div class="day${isToday ? ' is-today' : ''}${date < ctx.today ? ' is-past' : ''}" data-date="${date}" data-action="slot">
    ${items.map((it) => block(it, ctx)).join('')}
    ${isToday ? `<div class="now-line" style="top:${(ctx.nowMin / 60) * H}px" aria-hidden="true"></div>` : ''}
  </div>`;
}

// The waiting tasks on a phone: one swipeable row, so the calendar keeps the screen.
function waitingStrip(waiting, ctx) {
  const chip = (t) => {
    const c = colorOf(category(t.categoryId));
    const meta = [lengthText(t.minutes || 30), t.deadline ? lowerFirst(deadlineLabel(t.deadline, ctx.today)) : ''].filter(Boolean).join(', ');
    return `<button class="chip-task" data-action="edit-task" data-drag="task" data-id="${esc(t.id)}" style="--bg:${c.bg};--fg:${c.fg}">
      <b>${esc(t.title)}</b><span>${esc(meta)}</span></button>`;
  };
  return `<section class="strip" data-drop="unschedule" aria-labelledby="h-waiting">
    <div class="strip-head">
      <h2 id="h-waiting">To be scheduled <span class="count">${waiting.length}</span></h2>
      <button class="btn ghost small" data-action="add-task">${icon('plus')}Add task</button>
    </div>
    ${waiting.length
      ? `<div class="strip-row">${waiting.map(chip).join('')}</div><p class="hint">Hold a task, then drag it onto a time.</p>`
      : `<p class="hint">Nothing waiting. Drag a scheduled task here to take it off the calendar.</p>`}
  </section>`;
}

export function render(ctx) {
  const phone = narrow.matches;
  const count = dayCount();
  const start = firstShown();
  const atNow = start === (phone ? ctx.today : startOfWeek(ctx.today));
  const days = Array.from({ length: count }, (_, i) => addDays(start, i));
  const waiting = toBeScheduled(state.tasks, ctx.today).sort(byUrgency);
  const hours = Array.from({ length: 23 }, (_, i) => i + 1)
    .map((h) => `<span style="top:${h * H}px">${fmtTime(h * 60)}</span>`)
    .join('');

  return `<section class="page page-cal page-week">
    <header class="page-head cal-head">
      <div class="cal-title">
        <h1>${rangeTitle(start, count, ctx.today)}</h1>
        <p class="lede">Drag a task onto a time to schedule it. Click an empty time to add an event.</p>
      </div>
      ${tabs('week')}
      <div class="head-actions">
        <div class="week-nav">
          <button class="btn icon" data-action="week-prev" aria-label="${phone ? 'Earlier days' : 'Previous week'}">${icon('left')}</button>
          <button class="btn" data-action="week-now" ${atNow ? 'disabled' : ''}>${phone ? 'Today' : 'This week'}</button>
          <button class="btn icon" data-action="week-next" aria-label="${phone ? 'Later days' : 'Next week'}">${icon('right')}</button>
        </div>
        ${phone
          ? `<button class="btn icon primary" data-action="add-event" aria-label="Add event">${icon('plus')}</button>`
          : `<button class="btn primary" data-action="add-event">${icon('plus')}Add event</button>`}
      </div>
    </header>
    <div class="week">
      ${phone
        ? waitingStrip(waiting, ctx)
        : `<aside class="waiting" data-drop="unschedule" aria-labelledby="h-waiting">
        <h2 id="h-waiting">To be scheduled <span class="count">${waiting.length}</span></h2>
        ${waiting.length
          ? `<div class="stack">${waiting.map((t) => taskRow(t, ctx, { compact: true, draggable: true })).join('')}</div>`
          : `<p class="hint">Nothing waiting. Drag a scheduled task here to take it off the calendar.</p>`}
        <button class="btn ghost small add-waiting" data-action="add-task">${icon('plus')}Add task</button>
      </aside>`}
      <div class="grid" style="--days:${count}">
        <div class="grid-head">
          <span></span>
          ${days.map((d) => {
            const n = fromKey(d);
            const hol = holidayLine(d);
            return `<div class="col-head${d === ctx.today ? ' is-today' : ''}"><span>${DAY_SHORT[n.getDay()]}</span><b>${n.getDate()}</b>${hol ? `<small class="col-hol" title="${esc(hol)}">${esc(hol)}</small>` : ''}</div>`;
          }).join('')}
        </div>
        <div class="grid-scroll" id="grid-scroll">
          <div class="grid-body" style="--hour:${H}px">
            <div class="hours" aria-hidden="true">${hours}</div>
            ${days.map((d) => dayColumn(d, ctx)).join('')}
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

export function after(root) {
  const sc = root.querySelector('#grid-scroll');
  if (!sc) return;
  sc.scrollTop = scrollTop ?? 6 * H - 12;
  sc.addEventListener('scroll', () => { scrollTop = sc.scrollTop; }, { passive: true });
}

onAction('week-prev', () => { setFocus(addDays(firstShown(), -dayCount())); rerender(); });
onAction('week-next', () => { setFocus(addDays(firstShown(), dayCount())); rerender(); });
onAction('week-now', () => { setFocus(null); rerender(); });

// Turning a tablet or resizing the window between laptop and phone widths.
narrow.addEventListener('change', () => {
  if (!drag && location.hash === '#week') rerender();
});

// Click on empty time: add an event there, on the half hour.
onAction('slot', (el, e) => {
  const rect = el.getBoundingClientRect();
  const start = Math.min(Math.floor(((e.clientY - rect.top) / H) * 2) * 30, 23 * 60);
  openEventEditor(null, { date: el.dataset.date, start, end: start + 60 });
});

onAction('open-block', (el) => {
  if (el.dataset.drag === 'task') {
    const t = findTask(el.dataset.id);
    if (t) openTaskEditor(t);
  } else {
    const ev = findEvent(el.dataset.id);
    if (ev) openEventEditor(ev, { occurrenceDate: el.dataset.date });
  }
});

/* ---------- Drag and drop ----------
   Pointer-based, for mouse and touch alike. With a mouse, press on a task or block and move
   a few pixels. With a finger, hold still for a moment first; moving sooner scrolls instead. */

const START_PX = 5;
const HOLD_MS = 380;
const TOUCH_SLOP = 8;
let press = null; // a press that may turn into a drag
let lift = null; // the label that follows the pointer
let ghost = null; // the drop preview inside a day column
let scrollLoop = 0;
let swallowClick = false;

function placement(d, day, clientY) {
  const rect = day.getBoundingClientRect();
  const raw = ((clientY - rect.top) / H) * 60 - d.grab;
  const start = Math.max(0, Math.min(snapTo(raw, 15), 1440 - d.len));
  const date = day.dataset.date;
  const v = { date, start, end: start + d.len, ok: true, reason: '' };
  if (d.kind === 'task') {
    const today = todayKey();
    const nowMin = nowMinutes();
    const overdue = deadlineState(d.task, today, nowMin) === 'overdue';
    const res = checkPlacement(d.task, date, start, {
      today,
      ignoreDeadline: overdue,
      notBefore: { date: today, min: nowMin },
    });
    v.ok = res.ok;
    v.reason = res.reason || '';
  }
  if (v.ok) v.clash = clashNote(d, date, v.start, v.end);
  return v;
}

// "Overlaps Shift", unless warnings are off in Settings or for this item.
function clashNote(d, date, start, end) {
  if (state.settings.overlapWarnings === false) return '';
  const ref = d.kind === 'task' ? findTask(d.id) : findEvent(d.id);
  if (!ref || ref.overlapOk) return '';
  return overlapNote(overlapsOn(state, date, start, end, { kind: d.kind, id: d.id, fromDate: d.fromDate }));
}

function paintShades() {
  if (drag?.kind !== 'task') return;
  const today = todayKey();
  const nowMin = nowMinutes();
  document.querySelectorAll('.page-week .day').forEach((day) => {
    const html = blockedRanges(drag.task, day.dataset.date, today, nowMin)
      .map(([a, b]) => `<div class="shade" style="top:${(a / 60) * H}px;height:${((b - a) / 60) * H}px"></div>`)
      .join('');
    day.insertAdjacentHTML('afterbegin', html);
  });
}

function showGhost(day, v) {
  if (!ghost) {
    ghost = document.createElement('div');
    ghost.setAttribute('aria-hidden', 'true');
  }
  if (ghost.parentNode !== day) day.appendChild(ghost);
  ghost.className = `drop-ghost${v.ok ? (v.clash ? ' clash' : '') : ' bad'}`;
  ghost.style.top = `${(v.start / 60) * H}px`;
  ghost.style.height = `${((v.end - v.start) / 60) * H}px`;
  ghost.textContent = v.ok ? fmtRangeShort(v.start, v.end) : '';
}
const hideGhost = () => ghost?.remove();

function cancelPress() {
  if (!press) return;
  clearTimeout(press.timer);
  press.el.classList.remove('pressing');
  press = null;
}

// A finger held still long enough: pick the item up.
function holdDone() {
  const p = press;
  if (!p) return;
  cancelPress();
  if (p.edge) startResize(p.el, p.edge, p.pointerId, p.x, p.y, true);
  else startDrag(p.el, p.pointerId, p.x, p.y, true);
  if (!drag) return;
  navigator.vibrate?.(8);
  follow(p.x, p.y);
}

function startDrag(el, pointerId, x, y, touch = false) {
  let d;
  if (el.dataset.drag === 'task') {
    const t = findTask(el.dataset.id);
    if (!t) return;
    d = { kind: 'task', id: t.id, task: t, title: t.title, categoryId: t.categoryId, len: t.minutes || 30 };
  } else {
    const ev = findEvent(el.dataset.id);
    if (!ev) return;
    const occ = eventOccurrences([ev], el.dataset.date)[0];
    d = {
      kind: 'event', id: ev.id, fromDate: el.dataset.date, title: occ?.title ?? ev.title,
      categoryId: occ ? occ.categoryId : ev.categoryId, len: Number(el.dataset.end) - Number(el.dataset.start),
    };
  }
  // Where in a block it was grabbed, so the block doesn't jump under the pointer.
  d.grab = el.classList.contains('blk') ? snapTo(((y - el.getBoundingClientRect().top) / H) * 60, 15) : 0;
  d.source = el;
  d.touch = touch;
  d.pointerId = pointerId;
  d.x = x;
  d.y = y;
  drag = d;
  try { el.setPointerCapture(pointerId); } catch { /* pointer already gone */ }
  const c = colorOf(category(d.categoryId));
  lift = document.createElement('div');
  lift.className = 'lift';
  lift.setAttribute('aria-hidden', 'true');
  lift.style.cssText = `--bg:${c.bg};--fg:${c.fg}`;
  document.body.appendChild(lift);
  document.body.classList.add('is-dragging');
  el.classList.add('drag-source');
  paintShades();
}

function track(x, y) {
  drag.x = x;
  drag.y = y;
  const under = document.elementFromPoint(x, y);
  const day = under?.closest('.page-week .day');
  const panel = under?.closest('[data-drop="unschedule"]');
  drag.target = day ? { day, v: placement(drag, day, y) } : null;
  if (drag.target) showGhost(day, drag.target.v);
  else hideGhost();
  drag.panel = panel && drag.kind === 'task' && drag.task.scheduled ? panel : null;
  document.querySelectorAll('.drop-ok').forEach((p) => p !== drag.panel && p.classList.remove('drop-ok'));
  drag.panel?.classList.add('drop-ok');
  // The label under the pointer says where it will land, or why it can't.
  const v = drag.target?.v;
  const note = v ? (v.ok ? `${DAY_SHORT[fromKey(v.date).getDay()]}, ${fmtRange(v.start, v.end)}` : v.reason) : drag.panel ? 'Back to To be scheduled' : '';
  showLift(note, v && !v.ok, v?.ok ? v.clash : '', x, y);
  edgeScroll(x, y);
}

function showLift(note, bad, clash, x, y) {
  const html = `<b>${esc(drag.title)}</b>${note ? `<span class="lift-note${bad ? ' bad' : ''}">${esc(note)}</span>` : ''}${
    clash ? `<span class="lift-note clash">${esc(clash)}</span>` : ''}`;
  if (lift.innerHTML !== html) lift.innerHTML = html;
  // Beside a mouse pointer; above a finger, where the finger doesn't cover it.
  const lx = drag.touch ? Math.max(8, Math.min(x - 30, innerWidth - lift.offsetWidth - 8)) : x + 14;
  const ly = drag.touch ? y - lift.offsetHeight - 36 : y + 12;
  lift.style.transform = `translate(${lx}px, ${ly}px)`;
}

// Scroll the grid when the pointer rests just inside its top or bottom edge. Passing
// through on the way in (carrying a task down from the waiting list) doesn't count.
function edgeScroll(x, y) {
  const sc = document.getElementById('grid-scroll');
  const r = sc?.getBoundingClientRect();
  const edge = drag.touch ? 48 : 36;
  const inside = r && x > r.left && x < r.right && y > r.top && y < r.bottom;
  const dir = inside ? (y < r.top + edge ? -10 : y > r.bottom - edge ? 10 : 0) : 0;
  if (dir !== drag.scroll) drag.edgeSince = performance.now();
  drag.scroll = dir;
  if (drag.scroll && !scrollLoop) scrollLoop = requestAnimationFrame(autoScroll);
}

const EDGE_WAIT_MS = 250;

function autoScroll() {
  scrollLoop = 0;
  if (!drag?.scroll) return;
  if (performance.now() - drag.edgeSince >= EDGE_WAIT_MS) {
    document.getElementById('grid-scroll').scrollTop += drag.scroll;
    follow(drag.x, drag.y);
  }
  if (drag?.scroll && !scrollLoop) scrollLoop = requestAnimationFrame(autoScroll);
}

const follow = (x, y) => (drag.mode === 'resize' ? trackResize(x, y) : track(x, y));

/* ---------- Resizing ---------- */

function startResize(el, edge, pointerId, x, y, touch = false) {
  const date = el.dataset.date;
  let d;
  if (el.dataset.drag === 'task') {
    const t = findTask(el.dataset.id);
    if (!t?.scheduled) return;
    d = { kind: 'task', id: t.id, task: t, title: t.title, categoryId: t.categoryId };
  } else {
    const ev = findEvent(el.dataset.id);
    const occ = ev && eventOccurrences([ev], date)[0];
    if (!occ) return;
    d = { kind: 'event', id: ev.id, title: occ.title, categoryId: occ.categoryId };
  }
  const start = Number(el.dataset.start);
  const end = Number(el.dataset.end);
  Object.assign(d, { mode: 'resize', edge, date, fromDate: date, start, end, from: { start, end }, ok: true, reason: '', clash: '' });
  Object.assign(d, { source: el, touch, pointerId, x, y });
  drag = d;
  try { el.setPointerCapture(pointerId); } catch { /* pointer already gone */ }
  const c = colorOf(category(d.categoryId));
  lift = document.createElement('div');
  lift.className = 'lift';
  lift.setAttribute('aria-hidden', 'true');
  lift.style.cssText = `--bg:${c.bg};--fg:${c.fg}`;
  document.body.appendChild(lift);
  document.body.classList.add('is-dragging', 'is-resizing');
  el.classList.add('resizing');
}

function trackResize(x, y) {
  const d = drag;
  d.x = x;
  d.y = y;
  const day = d.source.closest('.day');
  if (!day) return;
  const m = snapTo(((y - day.getBoundingClientRect().top) / H) * 60, 15);
  if (d.edge === 'bottom') d.end = Math.max(d.start + 15, Math.min(m, 1440));
  else d.start = Math.min(d.end - 15, Math.max(m, 0));
  d.ok = true;
  d.reason = '';
  if (d.kind === 'task') {
    const today = todayKey();
    const nowMin = nowMinutes();
    const t = { ...d.task, minutes: d.end - d.start };
    const res = checkPlacement(t, d.date, d.start, {
      today,
      ignoreDeadline: deadlineState(d.task, today, nowMin) === 'overdue',
      notBefore: d.start !== d.from.start ? { date: today, min: nowMin } : null,
    });
    d.ok = res.ok;
    d.reason = res.reason || '';
  }
  d.clash = d.ok ? clashNote(d, d.date, d.start, d.end) : '';
  // Stretch the block itself, so the change shows in place.
  const el = d.source;
  el.style.top = `${(d.start / 60) * H + 1}px`;
  el.style.height = `${Math.max(((d.end - d.start) / 60) * H - 2, 16)}px`;
  el.classList.toggle('bad', !d.ok);
  const time = el.querySelector('.blk-time');
  if (time) time.textContent = fmtRangeShort(d.start, d.end);
  showLift(d.ok ? `${fmtRange(d.start, d.end)}, ${lengthText(d.end - d.start)}` : d.reason, !d.ok, d.clash, x, y);
  edgeScroll(x, y);
}

async function saveResize(d) {
  const range = fmtRange(d.start, d.end);
  if (d.kind === 'task') {
    const t = findTask(d.id);
    if (!t?.scheduled) return null;
    await save('tasks', changeOnce(t, { minutes: d.end - d.start, scheduled: { ...t.scheduled, start: d.start } }));
    if (ruleOf(t)) return `This one is now ${range}${othersStay(t)}`;
    return `${t.title}: ${range}, ${lengthText(d.end - d.start)}`;
  }
  const ev = findEvent(d.id);
  if (!ev) return null;
  if (!ruleOf(ev)) {
    await save('events', { ...ev, start: d.start, end: d.end });
    return `${ev.title}: ${range}`;
  }
  // A repeating event: change only this day, as when moving one.
  const occ = eventOccurrences([ev], d.date)[0];
  if (!occ) return null;
  const change = dayChange(ev, { title: occ.title, categoryId: occ.categoryId, start: d.start, end: d.end });
  await save('events', { ...ev, exceptions: withDayChange(ev.exceptions, d.date, change) });
  return `This one is now ${range}. The others stay the same.`;
}

function endDrag() {
  drag = null;
  cancelPress();
  hideGhost();
  lift?.remove();
  lift = null;
  cancelAnimationFrame(scrollLoop);
  scrollLoop = 0;
  document.body.classList.remove('is-dragging', 'is-resizing');
  document.querySelectorAll('.resizing').forEach((s) => s.classList.remove('resizing', 'bad'));
  document.querySelectorAll('.shade').forEach((s) => s.remove());
  document.querySelectorAll('.drag-source').forEach((s) => s.classList.remove('drag-source'));
  document.querySelectorAll('.drop-ok').forEach((s) => s.classList.remove('drop-ok'));
}

async function dropTask(d, v) {
  const t = findTask(d.id);
  if (!t || (t.scheduled && t.scheduled.date === v.date && t.scheduled.start === v.start)) return null;
  await save('tasks', changeOnce(t, { scheduled: { date: v.date, start: v.start } }));
  const today = todayKey();
  const when = `${dayWord(v.date, today)} at ${fmtTime(v.start)}`;
  const verb = `${t.scheduled ? 'Moved' : 'Scheduled'}${thisOne(t)} ${t.scheduled ? 'to' : 'for'}`;
  // Warn when the finish lands within two hours of the deadline.
  const slack = t.deadline ? diffDays(v.date, t.deadline.date) * 1440 + (t.deadline.min ?? 1440) - v.end : null;
  if (slack != null && slack >= 0 && slack <= 120) {
    return `${verb} ${when}, close to when it's due (${lowerFirst(deadlineLabel(t.deadline, today))})${othersStay(t)}`;
  }
  return `${verb} ${when}${othersStay(t)}`;
}

async function dropEvent(d, v) {
  const ev = findEvent(d.id);
  if (!ev) return null;
  const when = `${dayWord(v.date, todayKey())} at ${fmtTime(v.start)}`;
  if (!ruleOf(ev)) {
    if (ev.date === v.date && ev.start === v.start) return null;
    await save('events', { ...ev, date: v.date, start: v.start, end: v.end });
    return `Moved to ${when}`;
  }
  // A repeating event: change only this day. Editing it can change all of them.
  const occ = eventOccurrences([ev], d.fromDate)[0];
  if (!occ || (v.date === d.fromDate && occ.start === v.start)) return null;
  const exceptions = { ...(ev.exceptions || {}) };
  if (v.date === d.fromDate) {
    const change = dayChange(ev, { title: occ.title, categoryId: occ.categoryId, start: v.start, end: v.end });
    await save('events', { ...ev, exceptions: withDayChange(exceptions, d.fromDate, change) });
  } else {
    exceptions[d.fromDate] = { cancelled: true };
    await save('events', { ...ev, exceptions });
    await save('events', {
      title: occ.title, categoryId: occ.categoryId, repeat: 'once', date: v.date, start: v.start, end: v.end, from: ev.id,
      overlapOk: !!ev.overlapOk,
    });
  }
  return `Moved this one to ${when}. The others stay the same.`;
}

document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest?.('.page-week [data-drag]');
  if (!el || e.target.closest('.check') || drag) return;
  cancelPress();
  const edge = e.target.closest('.blk-edge')?.dataset.edge || null;
  if (e.pointerType === 'touch') {
    press = { el, edge, pointerId: e.pointerId, x: e.clientX, y: e.clientY, touch: true, timer: setTimeout(holdDone, HOLD_MS) };
    el.classList.add('pressing');
    return;
  }
  if (e.button !== 0) return;
  press = { el, edge, pointerId: e.pointerId, x: e.clientX, y: e.clientY };
});

document.addEventListener('pointermove', (e) => {
  if (drag) {
    if (e.pointerId === drag.pointerId) follow(e.clientX, e.clientY);
    return;
  }
  if (!press || e.pointerId !== press.pointerId) return;
  const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y);
  if (press.touch) {
    if (moved > TOUCH_SLOP) cancelPress(); // moving before the hold means scrolling
    return;
  }
  if (moved < START_PX) return;
  const p = press;
  press = null;
  if (p.edge) startResize(p.el, p.edge, p.pointerId, p.x, p.y);
  else startDrag(p.el, p.pointerId, p.x, p.y);
  if (drag) follow(e.clientX, e.clientY);
});

// While dragging with a finger, the page must not scroll or show the press-and-hold menu.
document.addEventListener('touchmove', (e) => {
  if (drag) e.preventDefault();
}, { passive: false });
document.addEventListener('contextmenu', (e) => {
  if (drag || press?.touch) e.preventDefault();
});

document.addEventListener('pointerup', async (e) => {
  if (press && e.pointerId === press.pointerId) cancelPress();
  if (!drag || e.pointerId !== drag.pointerId) return;
  follow(e.clientX, e.clientY);
  const d = drag;
  endDrag();
  // The release would otherwise count as a click on whatever is underneath.
  swallowClick = true;
  setTimeout(() => { swallowClick = false; }, 0);
  if (d.mode === 'resize') {
    if (!d.ok) toast(`That length doesn't fit: ${lowerFirst(d.reason)}`);
    else if (d.start !== d.from.start || d.end !== d.from.end) await withUndo(() => saveResize(d));
  } else if (d.target && !d.target.v.ok) {
    toast(`That time doesn't fit: ${lowerFirst(d.target.v.reason)}`);
  } else if (d.target) {
    await withUndo(() => (d.kind === 'task' ? dropTask(d, d.target.v) : dropEvent(d, d.target.v)));
  } else if (d.panel) {
    const t = findTask(d.id);
    if (t?.scheduled) {
      await withUndo(async () => {
        await save('tasks', changeOnce(t, { scheduled: null }));
        return `Moved${thisOne(t)} to To be scheduled${othersStay(t)}`;
      });
    }
  }
  rerender();
});

document.addEventListener('pointercancel', () => {
  cancelPress();
  if (!drag) return;
  endDrag();
  rerender();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drag) {
    endDrag();
    rerender();
  }
});

document.addEventListener('click', (e) => {
  if (!swallowClick) return;
  swallowClick = false;
  e.stopPropagation();
  e.preventDefault();
}, true);
