// What happens when: events and scheduled tasks on a day, missed tasks,
// free time, and where a task can go next. Pure functions over { events, tasks }.

import { addDays, ceilTo, diffDays, weekday } from './dates.js';
import { checkPlacement, deadlineState } from './timing.js';
import { ruleOf, occursOn } from './repeat.js';

const live = (r) => !r.deleted;

export function eventOccurrences(events, date) {
  const out = [];
  for (const ev of events) {
    if (!live(ev)) continue;
    const rule = ruleOf(ev);
    const on = rule ? occursOn(rule, ev.startDate, date) : ev.date === date;
    if (!on) continue;
    const ex = rule ? ev.exceptions?.[date] : null;
    if (ex?.cancelled) continue;
    out.push({
      kind: 'event',
      id: ev.id,
      ref: ev,
      date,
      title: ex?.title ?? ev.title,
      categoryId: ex && 'categoryId' in ex ? ex.categoryId : ev.categoryId ?? null,
      start: ex?.start ?? ev.start,
      end: ex?.end ?? ev.end,
      recurring: !!rule,
    });
  }
  return out;
}

// A change to one day of a repeating event keeps only what differs from the series, so later
// changes to the series still reach that day. Null when nothing differs.
const DAY_FIELDS = ['title', 'categoryId', 'start', 'end'];
export function dayChange(series, values) {
  const out = {};
  for (const k of DAY_FIELDS) {
    if (k in values && (values[k] ?? null) !== (series[k] ?? null)) out[k] = values[k];
  }
  return Object.keys(out).length ? out : null;
}

// After the series itself changes, its changed days let go of what was only a copy of the
// series as it was (older changes kept every field).
export function followSeries(exceptions, before) {
  const out = {};
  for (const [d, x] of Object.entries(exceptions || {})) {
    const kept = x.cancelled ? x : dayChange(before, x);
    if (kept) out[d] = kept;
  }
  return out;
}

// Sets or clears one day's change in a copy of the exceptions.
export function withDayChange(exceptions, date, change) {
  const out = { ...(exceptions || {}) };
  if (change) out[date] = change;
  else delete out[date];
  return out;
}

export function scheduledTasks(tasks, date) {
  return tasks
    .filter((t) => live(t) && t.scheduled && t.scheduled.date === date)
    .map((t) => ({
      kind: 'task',
      id: t.id,
      ref: t,
      date,
      title: t.title,
      categoryId: t.categoryId ?? null,
      start: t.scheduled.start,
      end: t.scheduled.start + (t.minutes || 30),
      done: !!t.doneAt,
    }));
}

export function itemsOn(state, date) {
  return [...eventOccurrences(state.events, date), ...scheduledTasks(state.tasks, date)]
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

export function isMissed(task, today, nowMin) {
  if (!live(task) || task.doneAt || !task.scheduled) return false;
  const daysAgo = diffDays(task.scheduled.date, today);
  if (daysAgo > 0) return true;
  if (daysAgo < 0) return false;
  return task.scheduled.start + (task.minutes || 30) <= nowMin;
}

// A repeating task's next copy waits out of sight until the day it comes up.
export const comesUpLater = (t, today) => !!(today && t.on && t.on > today && !t.doneAt && !t.scheduled && live(t));

// Unfinished tasks due on `date`.
export const dueOn = (tasks, date) => tasks.filter((t) => live(t) && !t.doneAt && t.deadline?.date === date);

// Days from `from` to `to` with something particular on them: one-time, monthly and yearly
// events, scheduled tasks, due dates, and repeating tasks coming up. Daily and weekly events
// are left out; they'd mark every week the same. Gives each day the category of the first
// thing found on it.
export function oneOffDays(state, from, to) {
  const marks = new Map();
  const add = (date, categoryId) => {
    if (date && date >= from && date <= to && !marks.has(date)) marks.set(date, categoryId ?? null);
  };
  const sparse = [];
  for (const ev of state.events) {
    if (!live(ev)) continue;
    const rule = ruleOf(ev);
    if (!rule) add(ev.date, ev.categoryId);
    else if (rule.unit === 'month' || rule.unit === 'year') sparse.push([ev, rule]);
  }
  for (const t of state.tasks) {
    if (!live(t)) continue;
    if (t.scheduled) add(t.scheduled.date, t.categoryId);
    if (t.deadline && !t.doneAt) add(t.deadline.date, t.categoryId);
    if (t.on && !t.doneAt && !t.scheduled) add(t.on, t.categoryId);
  }
  for (let d = from; sparse.length && d <= to; d = addDays(d, 1)) {
    for (const [ev, rule] of sparse) {
      if (occursOn(rule, ev.startDate, d) && !ev.exceptions?.[d]?.cancelled) add(d, ev.categoryId);
    }
  }
  return marks;
}

export const toBeScheduled = (tasks, today) =>
  tasks.filter((t) => live(t) && !t.doneAt && !t.scheduled && !comesUpLater(t, today));

// Everything that takes up time on `date`, except finished tasks and the task being moved.
export function busyOn(state, date, exceptTaskId) {
  return itemsOn(state, date).filter((i) => !(i.kind === 'task' && (i.id === exceptTaskId || i.done)));
}

const overlaps = (busy, start, end) => busy.some((b) => start < b.end && end > b.start);

// The first free time on `date` from `fromMin` until midnight. Any hour counts, so a caller that
// starts from 0 can get 12am.
export function findFreeSlot(state, task, date, fromMin, opts = {}) {
  const len = task.minutes > 0 ? task.minutes : 30;
  const busy = busyOn(state, date, task.id);
  const first = Math.max(ceilTo(fromMin), task.window ? task.window.start : 0);
  const last = task.window ? task.window.end : 24 * 60;
  for (let s = first; s + len <= last; s += 15) {
    if (overlaps(busy, s, s + len)) continue;
    if (checkPlacement(task, date, s, opts).ok) return { date, start: s };
  }
  return null;
}

// The first free time on `date` from `near` on. Only when nothing later is free, the last one before it.
function slotNear(state, task, date, near, opts) {
  const len = task.minutes > 0 ? task.minutes : 30;
  const busy = busyOn(state, date, task.id);
  // Quarter hours, and quarter hours from the start of the task's own time limits.
  const starts = [near];
  for (const first of [0, task.window?.start ?? 0]) {
    for (let s = first; s + len <= 24 * 60; s += 15) starts.push(s);
  }
  starts.sort((a, b) => (a < near) - (b < near) || Math.abs(a - near) - Math.abs(b - near));
  const start = starts.find((s) => !overlaps(busy, s, s + len) && checkPlacement(task, date, s, opts).ok);
  return start == null ? null : { date, start };
}

export function laterToday(state, task, today, nowMin) {
  const overdue = deadlineState(task, today, nowMin) === 'overdue';
  return findFreeSlot(state, task, today, nowMin + 1, { today, ignoreDeadline: overdue });
}

// The next day after today that has room: the same start time when it's free, or the next free
// time that day.
export function nextDaySlot(state, task, today, nowMin, maxDays = 14) {
  const overdue = deadlineState(task, today, nowMin) === 'overdue';
  const opts = { today, ignoreDeadline: overdue };
  const preferred = task.scheduled?.start ?? task.window?.start ?? 9 * 60;
  for (let i = 1; i <= maxDays; i++) {
    const slot = slotNear(state, task, addDays(today, i), preferred, opts);
    if (slot) return slot;
  }
  return null;
}

function mergeRanges(ranges) {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out;
}

// Times on `date` where `task` can't be placed, for shading the week while dragging.
export function blockedRanges(task, date, today, nowMin) {
  const all = [[0, 1440]];
  if (date < today) return all;
  if (task.days?.length && task.days.length < 7 && !task.days.includes(weekday(date))) return all;
  const overdue = deadlineState(task, today, nowMin) === 'overdue';
  if (task.deadline && !overdue && date > task.deadline.date) return all;
  const ranges = [];
  if (date === today) ranges.push([0, nowMin]);
  if (task.window) ranges.push([0, task.window.start], [task.window.end, 1440]);
  if (task.deadline && !overdue && date === task.deadline.date) ranges.push([task.deadline.min ?? 1440, 1440]);
  return mergeRanges(ranges);
}

// What a time on `date` would share with others, leaving out the item itself (self: { kind,
// id, fromDate }), finished tasks, and anything set to skip overlap warnings.
export function overlapsOn(state, date, start, end, self) {
  return itemsOn(state, date).filter((i) =>
    !(i.kind === self.kind && i.id === self.id && (i.kind === 'task' || i.date === self.fromDate)) &&
    !(i.kind === 'task' && i.done) && !i.ref.overlapOk && start < i.end && end > i.start);
}

export function overlapNote(list) {
  const names = [...new Set(list.map((i) => i.title))];
  if (!names.length) return '';
  if (names.length === 1) return `Overlaps ${names[0]}`;
  if (names.length === 2) return `Overlaps ${names[0]} and ${names[1]}`;
  return `Overlaps ${names[0]} and ${names.length - 1} others`;
}

// Side-by-side lanes for overlapping items in a day column.
export function layoutLanes(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let cluster = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const laneEnds = [];
    for (const it of cluster) {
      let lane = laneEnds.findIndex((end) => end <= it.start);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(it.end);
      } else {
        laneEnds[lane] = it.end;
      }
      it.lane = lane;
    }
    for (const it of cluster) it.lanes = laneEnds.length;
    out.push(...cluster);
    cluster = [];
  };
  for (const item of sorted) {
    if (cluster.length && item.start >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    cluster.push({ ...item });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  if (cluster.length) flush();
  return out;
}

// The event editor's fields when you switch between "Only this day" and "All of them": a field
// still showing the one choice's value takes the other's, and anything you've typed stays.
export function scopeSwap(shown, from, to) {
  const out = {};
  for (const k of Object.keys(to)) out[k] = (shown[k] ?? null) === (from[k] ?? null) ? to[k] : shown[k];
  return out;
}

// Days moved off a repeating event live as events of their own; they go with it when it's deleted.
export const movedDays = (events, seriesId) => events.filter((e) => !e.deleted && e.from === seriesId);
