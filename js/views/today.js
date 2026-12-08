// Today: the day as a trail. What already happened, where you are now, what's next,
// plus anything missed and the until-done tasks riding along.

import { state, save, findTask, category } from '../store.js';
import { itemsOn, isMissed, toBeScheduled, laterToday, nextDaySlot } from '../plan.js';
import { fmtLong, fmtTime, fmtRange, fmtDay, dayWord, todayKey, nowMinutes, toKey } from '../dates.js';
import { daysLabel, deadlineState } from '../timing.js';
import { taskRow, byUrgency, bySchedule } from '../rows.js';
import { colorOf } from '../palette.js';
import { esc, onAction, toast } from '../ui.js';
import { icon } from '../icons.js';
import { openTaskEditor } from '../editors.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function eventRow(item) {
  const cat = category(item.categoryId);
  const c = colorOf(cat);
  const days = item.recurring ? daysLabel(item.ref.days) : '';
  const repeat = !item.recurring ? 'One time' : days === 'Weekends' ? 'Weekends' : `Every ${days || 'day'}`;
  return `<div class="row is-event" style="--bg:${c.bg};--fg:${c.fg}">
    <span class="ev-mark" aria-hidden="true">${icon('calendar')}</span>
    <button class="row-main" data-action="edit-event" data-id="${esc(item.id)}" data-date="${esc(item.date)}">
      <span class="row-title">${esc(item.title)}</span>
      <span class="row-sub">${esc(`${cat ? cat.name : 'No category'}, ${fmtRange(item.start, item.end)}`)}</span>
    </button>
    <span class="row-tags"><span class="pill">${esc(repeat)}</span></span>
  </div>`;
}

function stop(item, ctx, tag) {
  const c = colorOf(category(item.categoryId));
  const past = item.end <= ctx.nowMin;
  const body =
    item.kind === 'task' ? taskRow(item.ref, ctx, { time: fmtRange(item.start, item.end) }) : eventRow(item);
  return `<li class="stop${past ? ' is-past' : ''}" style="--dot:${c.bg}">
    <span class="stop-time">${fmtTime(item.start)}</span>
    <span class="mark" aria-hidden="true"></span>
    <div class="stop-body">${tag ? `<span class="stop-tag">${tag}</span>` : ''}${body}</div>
  </li>`;
}

function hereStop(ctx) {
  return `<li class="stop here" id="here">
    <span class="stop-time">${fmtTime(ctx.nowMin)}</span>
    <span class="mark" aria-hidden="true"></span>
    <div class="stop-body"><span class="here-label">You are here</span></div>
  </li>`;
}

function moveBar(task, ctx) {
  const later = laterToday(state, task, ctx.today, ctx.nowMin);
  const next = nextDaySlot(state, task, ctx.today, ctx.nowMin);
  const b = (action, label, cls = '') =>
    `<button class="btn small ${cls}" data-action="${action}" data-id="${task.id}">${esc(label)}</button>`;
  return `<div class="moves" role="group" aria-label="${esc(`Move ${task.title}`)}">
    ${later ? b('move-later', `Later today, ${fmtTime(later.start)}`) : ''}
    ${next ? b('move-next', `${fmtDay(next.date, ctx.today)} at ${fmtTime(next.start)}`) : ''}
    ${b('move-pick', 'Pick a time', 'ghost')}
    ${b('move-unschedule', 'To be scheduled', 'ghost')}
  </div>`;
}

function summary(trail, ctx) {
  const open = trail.filter((i) => !(i.kind === 'task' && i.done));
  const now = open.find((i) => i.start <= ctx.nowMin && ctx.nowMin < i.end);
  if (now) return `Now: ${esc(now.title)}, until ${fmtTime(now.end)}`;
  const next = open.find((i) => i.start > ctx.nowMin);
  if (next) return `Next: ${esc(next.title)} at ${fmtTime(next.start)}`;
  return 'Nothing else scheduled today';
}

export function render(ctx) {
  const tasks = state.tasks.filter((t) => !t.deleted);
  const missed = tasks.filter((t) => isMissed(t, ctx.today, ctx.nowMin)).sort(bySchedule);
  const trail = itemsOn(state, ctx.today).filter((i) => !(i.kind === 'task' && missed.includes(i.ref)));
  const doneToday = (t) => t.doneAt && toKey(new Date(t.doneAt)) === ctx.today;
  const also = tasks
    .filter((t) => !t.scheduled && (t.doneAt ? doneToday(t) && (t.untilDone || t.deadline) : t.untilDone || deadlineState(t, ctx.today, ctx.nowMin)))
    .sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt) || byUrgency(a, b));
  const waiting = toBeScheduled(tasks).filter((t) => !also.includes(t)).length;

  // Past and in-progress stops, then "You are here", then what's ahead.
  const split = trail.findIndex((i) => i.start > ctx.nowMin);
  const before = split === -1 ? trail : trail.slice(0, split);
  const after = split === -1 ? [] : trail.slice(split);
  const isNow = (i) => i.start <= ctx.nowMin && ctx.nowMin < i.end && !(i.kind === 'task' && i.done);
  const firstNext = after.find((i) => !(i.kind === 'task' && i.done));

  const trailHtml = trail.length
    ? `<ol class="trail">
        ${before.map((i) => stop(i, ctx, isNow(i) ? 'Now' : '')).join('')}
        ${hereStop(ctx)}
        ${after.map((i) => stop(i, ctx, i === firstNext ? 'Next' : '')).join('')}
      </ol>`
    : `<div class="empty">
        <p>Nothing is scheduled today.</p>
        <div class="empty-actions">
          <button class="btn" data-action="add-event">${icon('plus')}Add event</button>
          <a class="btn ghost" href="#week">Open the week</a>
        </div>
      </div>`;

  return `<section class="page page-today">
    <header class="page-head">
      <div>
        <h1>${fmtLong(ctx.today)}</h1>
        <p class="lede">${summary(trail, ctx)}</p>
      </div>
      <div class="head-actions">
        <button class="btn primary" data-action="add-task">${icon('plus')}Add task</button>
      </div>
    </header>

    ${missed.length ? `<section class="block missed" aria-labelledby="h-missed">
      <h2 id="h-missed">Missed</h2>
      <p class="hint">${missed.length === 1 ? 'This was' : 'These were'} scheduled but not checked off. Pick where ${missed.length === 1 ? 'it goes' : 'each one goes'} next.</p>
      <div class="stack">${missed.map((t) => `<div class="missed-item">${taskRow(t, ctx, { showWhen: true })}${moveBar(t, ctx)}</div>`).join('')}</div>
    </section>` : ''}

    <section class="block" aria-labelledby="h-trail">
      <h2 id="h-trail" class="sr-only">Today's schedule</h2>
      ${trailHtml}
    </section>

    ${also.length ? `<section class="block" aria-labelledby="h-also">
      <h2 id="h-also">Also today</h2>
      <p class="hint">Until-done tasks and anything due soon that doesn't have a time yet.</p>
      <div class="stack">${also.map((t) => taskRow(t, ctx)).join('')}</div>
    </section>` : ''}

    ${waiting ? `<p class="waiting-link"><a href="#week">${plural(waiting, 'task')} waiting to be scheduled</a></p>` : ''}
  </section>`;
}

/* ---------- Moving missed tasks ---------- */

onAction('move-later', async (el) => {
  const t = findTask(el.dataset.id);
  if (!t) return;
  const slot = laterToday(state, t, todayKey(), nowMinutes());
  if (!slot) return toast('No free time left today that fits');
  await save('tasks', { ...t, scheduled: slot });
  toast(`Moved to ${fmtTime(slot.start)} today`);
});

onAction('move-next', async (el) => {
  const t = findTask(el.dataset.id);
  if (!t) return;
  const today = todayKey();
  const slot = nextDaySlot(state, t, today, nowMinutes());
  if (!slot) return toast('No free time in the next two weeks that fits');
  await save('tasks', { ...t, scheduled: slot });
  toast(`Moved to ${dayWord(slot.date, today)} at ${fmtTime(slot.start)}`);
});

onAction('move-pick', (el) => {
  const t = findTask(el.dataset.id);
  if (t) openTaskEditor(t, { focusSchedule: true });
});

onAction('move-unschedule', async (el) => {
  const t = findTask(el.dataset.id);
  if (!t) return;
  await save('tasks', { ...t, scheduled: null });
  toast('Moved to To be scheduled');
});
