// The task row: category color for what kind of thing it is, a short label for when it can be done.

import { category } from './store.js';
import { colorOf } from './palette.js';
import { timingLabel, deadlineState } from './timing.js';
import { ruleOf, describeRule } from './repeat.js';
import { isMissed } from './plan.js';
import { fmtDay, fmtTime, fmtRange, progressOf } from './dates.js';
import { esc } from './ui.js';
import { icon } from './icons.js';

// The line under a title: the time first, in bold, so it's easy to find, then the category.
const subLine = (when, cat) =>
  `${when ? `<b class="row-time">${esc(when)}</b>, ` : ''}${esc(cat ? cat.name : 'No category')}`;

// How far through it you are, along the bottom of the row. at: { start, end, now }, in minutes.
function progressLine(at) {
  const p = at && progressOf(at.start, at.end, at.now);
  if (!p) return '';
  return `<div class="row-progress">
    <span class="row-bar" role="progressbar" aria-label="How far through" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.percent}" aria-valuetext="${p.gone}, ${p.left}"><span style="width:${p.percent}%"></span></span>
    <span class="row-gone" aria-hidden="true">${p.gone}</span><span class="row-left" aria-hidden="true">${p.left}</span>
  </div>`;
}

// opts.time: time text for the sub-line; opts.showWhen: show the scheduled day and time;
// opts.compact: tighter row; opts.draggable: can be dragged onto the week; opts.progress: how far
// through it is, when it's on now ({ start, end, now }).
export function taskRow(task, ctx, opts = {}) {
  const cat = category(task.categoryId);
  const c = colorOf(cat);
  const done = !!task.doneAt;
  const missed = !done && isMissed(task, ctx.today, ctx.nowMin);
  const due = done ? null : deadlineState(task, ctx.today, ctx.nowMin);
  const flag = missed ? 'Missed' : due === 'overdue' ? 'Overdue' : due === 'soon' ? 'Due soon' : '';
  const when = opts.time || (opts.showWhen && task.scheduled ? `${fmtDay(task.scheduled.date, ctx.today)} at ${fmtTime(task.scheduled.start)}` : '');
  const drag = opts.draggable ? ` data-drag="task" data-id="${esc(task.id)}"` : '';
  const classes = ['row', done && 'is-done', opts.compact && 'compact', !cat && 'no-cat'].filter(Boolean).join(' ');
  return `<div class="${classes}" style="--bg:${c.bg};--fg:${c.fg}"${drag}>
    <button class="check" data-action="toggle-done" data-id="${esc(task.id)}" aria-pressed="${done}" aria-label="Done: ${esc(task.title)}">${icon('check')}</button>
    <button class="row-main" data-action="edit-task" data-id="${esc(task.id)}">
      <span class="row-title">${esc(task.title)}</span>
      <span class="row-sub">${subLine(when, cat)}</span>
    </button>
    <span class="row-tags">${flag ? `<span class="flag">${flag}</span>` : ''}<span class="pill">${task.timeSensitive ? icon('clock') : ''}${esc(timingLabel(task, ctx.today))}</span></span>
    ${progressLine(opts.progress)}
  </div>`;
}

// An event on a day, from eventOccurrences(). opts.progress: as for tasks.
export function eventRow(item, opts = {}) {
  const cat = category(item.categoryId);
  const c = colorOf(cat);
  const repeat = describeRule(ruleOf(item.ref), item.ref.startDate);
  return `<div class="row is-event${cat ? '' : ' no-cat'}" style="--bg:${c.bg};--fg:${c.fg}">
    <span class="ev-mark" aria-hidden="true">${icon('calendar')}</span>
    <button class="row-main" data-action="edit-event" data-id="${esc(item.id)}" data-date="${esc(item.date)}">
      <span class="row-title">${esc(item.title)}</span>
      <span class="row-sub">${subLine(fmtRange(item.start, item.end), cat)}</span>
    </button>
    <span class="row-tags"><span class="pill">${esc(repeat)}</span></span>
    ${progressLine(opts.progress)}
  </div>`;
}

export const bySchedule = (a, b) =>
  a.scheduled.date.localeCompare(b.scheduled.date) || a.scheduled.start - b.scheduled.start;

// Soonest deadline first, then time-sensitive, then oldest.
export function byUrgency(a, b) {
  const due = (t) => (t.deadline ? `${t.deadline.date}:${String(t.deadline.min ?? 1440).padStart(4, '0')}` : '9999');
  return due(a).localeCompare(due(b)) || Number(!!b.timeSensitive) - Number(!!a.timeSensitive) || (a.createdAt || 0) - (b.createdAt || 0);
}
