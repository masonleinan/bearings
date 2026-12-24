// Repeat rules, shared by events and tasks. A rule picks the days something happens on,
// counted from an anchor day: an event's first day, or the day a task first comes up.
//
//   unit     'day', 'week', 'month' or 'year'
//   every    every this many units (1 or more)
//   days     weekdays, for 'week' (empty means the anchor's weekday)
//   monthBy  for 'month': 'date' (the 15th), 'nth' (the 3rd Tuesday) or 'last' (the last Tuesday)
//   until    the last day it can happen, or null
//   after    tasks only: 'schedule' (on its days, done or not) or 'done' (counted from check-off)
//
// Another kind of repeating fits in as a new unit or option here, without touching saved data.

import { addDays, diffDays, fromKey, toKey, startOfWeek, fmtShortDate, DAY_LONG, MONTH_SHORT } from './dates.js';
import { daysLabel, checkPlacement } from './timing.js';

export const UNITS = ['day', 'week', 'month', 'year'];

// Events made before rules were stored as repeat: 'weekly' with their days beside it.
export function ruleOf(item) {
  const r = item?.repeat;
  if (!r || r === 'once') return null;
  if (r === 'weekly') return { unit: 'week', every: 1, days: item.days || [], until: null };
  return typeof r === 'object' && UNITS.includes(r.unit) ? r : null;
}

// Whether two rules land on the same days, however they were put together. Where one ends doesn't matter.
export function sameRule(a, b) {
  if (!a || !b) return !a && !b;
  const said = (r) => {
    const after = r.after || 'schedule';
    return JSON.stringify([
      r.unit, r.every || 1, after,
      r.unit === 'week' && after === 'schedule' ? [...(r.days || [])].sort() : null,
      r.unit === 'month' && after === 'schedule' ? r.monthBy || 'date' : null,
    ]);
  };
  return said(a) === said(b);
}

// The day a rule counts from.
export const anchorOf = (item) => item.startDate || item.repeatFrom || item.on || null;

const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const monthIndex = (d) => d.getFullYear() * 12 + d.getMonth();
const inLastWeek = (d) => d.getDate() + 7 > daysIn(d.getFullYear(), d.getMonth());
// The same day of the month, or the month's last day when it's shorter (the 31st in June is the 30th).
const sameDate = (a, d) => d.getDate() === Math.min(a.getDate(), daysIn(d.getFullYear(), d.getMonth()));
const everyOf = (rule) => Math.max(1, Math.floor(rule.every || 1));

export function occursOn(rule, anchor, date) {
  if (!rule || !anchor || date < anchor || (rule.until && date > rule.until)) return false;
  const n = everyOf(rule);
  const a = fromKey(anchor);
  const d = fromKey(date);
  switch (rule.unit) {
    case 'day':
      return diffDays(anchor, date) % n === 0;
    case 'week': {
      const days = rule.days?.length ? rule.days : [a.getDay()];
      return days.includes(d.getDay()) && (diffDays(startOfWeek(anchor), startOfWeek(date)) / 7) % n === 0;
    }
    case 'month':
      if ((monthIndex(d) - monthIndex(a)) % n !== 0) return false;
      if (rule.monthBy === 'nth') return d.getDay() === a.getDay() && Math.ceil(d.getDate() / 7) === Math.ceil(a.getDate() / 7);
      if (rule.monthBy === 'last') return d.getDay() === a.getDay() && inLastWeek(d);
      return sameDate(a, d);
    case 'year':
      return (d.getFullYear() - a.getFullYear()) % n === 0 && d.getMonth() === a.getMonth() && sameDate(a, d);
    default:
      return false;
  }
}

// The first day after `after` that the rule lands on, or null when it has ended.
export function nextOn(rule, anchor, after, limit = 4000) {
  let d = after < anchor ? anchor : addDays(after, 1);
  for (let i = 0; i < limit; i++, d = addDays(d, 1)) {
    if (rule.until && d > rule.until) return null;
    if (occursOn(rule, anchor, d)) return d;
  }
  return null;
}

export function addUnits(key, n, unit) {
  if (unit === 'day') return addDays(key, n);
  if (unit === 'week') return addDays(key, 7 * n);
  const d = fromKey(key);
  const first = new Date(d.getFullYear(), d.getMonth() + (unit === 'year' ? 12 * n : n), 1);
  const y = first.getFullYear();
  const m = first.getMonth();
  return toKey(new Date(y, m, Math.min(d.getDate(), daysIn(y, m))));
}

export function ordinal(n) {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return `${n}${tail}`;
}

// The ways a monthly repeat can land, worded for the anchor day.
export function monthChoices(anchor) {
  const a = fromKey(anchor);
  const day = DAY_LONG[a.getDay()];
  const out = [
    { value: 'date', label: `On the ${ordinal(a.getDate())}` },
    { value: 'nth', label: `On the ${ordinal(Math.ceil(a.getDate() / 7))} ${day}` },
  ];
  if (inLastWeek(a)) out.push({ value: 'last', label: `On the last ${day}` });
  return out;
}

const every = (n, unit) => (n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`);

// "Every Mon, Wed, Fri", "Every 2 weeks on Tue", "Every month on the 1st", "Every year on Dec 8".
export function describeRule(rule, anchor) {
  if (!rule) return 'One time';
  const n = everyOf(rule);
  const key = anchor || toKey(new Date());
  const a = fromKey(key);
  let text;
  if (rule.after === 'done') {
    text = `${n} ${rule.unit}${n === 1 ? '' : 's'} after it's done`;
  } else if (rule.unit === 'week') {
    const label = daysLabel(rule.days?.length ? rule.days : [a.getDay()]);
    if (!label) text = n === 1 ? 'Every day' : `${every(n, 'week')}, every day`;
    else if (label === 'Weekends') text = n === 1 ? 'Weekends' : `${every(n, 'week')} on weekends`;
    else text = n === 1 ? `Every ${label}` : `${every(n, 'week')} on ${label}`;
  } else if (rule.unit === 'month') {
    const choice = monthChoices(key).find((c) => c.value === (rule.monthBy || 'date'));
    text = `${every(n, 'month')} ${lowerOn(choice?.label || '')}`.trim();
  } else if (rule.unit === 'year') {
    text = `${every(n, 'year')} on ${MONTH_SHORT[a.getMonth()]} ${a.getDate()}`;
  } else {
    text = every(n, 'day');
  }
  if (rule.until) {
    const u = fromKey(rule.until);
    text += `, until ${fmtShortDate(rule.until)}${u.getFullYear() !== new Date().getFullYear() ? `, ${u.getFullYear()}` : ''}`;
  }
  return text;
}
const lowerOn = (s) => s.replace(/^On /, 'on ');

/* ---------- Changing only this one ---------- */

// Dragging a repeating task, or moving it with a button, changes only that one. What its series
// usually does stays beside it in `once`, and the next copy goes back to that:
//   once: { place: { usual, moved }, minutes: { usual, moved } }, with only what was changed
// A place is { day, start }: days after the one it comes up on, and the time. Null is To be scheduled.
// It counts only while the task is still where the quick move put it. A version of Bearings that
// doesn't know `once` changes the later ones too, so a change made there is taken as it was meant.
const placeOf = (t) => (t.on && t.scheduled ? { day: diffDays(t.on, t.scheduled.date), start: t.scheduled.start } : null);
const nowOf = (t) => ({ place: placeOf(t), minutes: t.minutes || 30 });
const same = (a, b) => a === b || (typeof a === 'object' && !!a && !!b && a.day === b.day && a.start === b.start);

// Where a task's series usually has it, and how long it usually takes: { place, minutes }.
export function usualOf(task) {
  const out = nowOf(task);
  for (const k of Object.keys(out)) {
    const o = task.once?.[k];
    if (o && same(o.moved, out[k])) out[k] = o.usual;
  }
  return out;
}

// Keeps what's different from `usual` as only this one's. Left out of `usual`: the later ones follow it.
export function keepUsual(task, usual) {
  const { once: old, ...rest } = task;
  if (!ruleOf(task)) return rest;
  const now = nowOf(task);
  const once = {};
  for (const k of Object.keys(usual)) if (!same(usual[k], now[k])) once[k] = { usual: usual[k], moved: now[k] };
  return Object.keys(once).length ? { ...rest, once } : rest;
}

// A quick move: `change` is its new time or length.
export const changeOnce = (task, change) => keepUsual({ ...task, ...change }, usualOf(task));
// Whether its place or length is only this one's.
export const isMovedOnce = (task) => {
  const [usual, now] = [usualOf(task), nowOf(task)];
  return !same(usual.place, now.place) || usual.minutes !== now.minutes;
};

// For the message after a quick move, as for repeating events.
export const thisOne = (task) => (ruleOf(task) ? ' this one' : '');
export const othersStay = (task) => (ruleOf(task) ? '. The others stay the same.' : '');

// A next copy nobody has touched since it came up: not done, not deleted, never saved again.
export const untouchedCopy = (t) => !!t && !t.doneAt && !t.deleted && (t.updatedAt ?? 0) <= (t.createdAt ?? 0);

// The next copy of a repeating task once it's checked off on `doneKey`, or null when the
// repeat has ended. "On its schedule" skips days already past, so a late check-off
// doesn't bring up a pile of missed copies. It goes at its usual time, wherever this one was moved,
// or waits in To be scheduled if the task's own limits were changed since and that time no longer fits.
export function nextTask(task, doneKey, today) {
  const rule = ruleOf(task);
  if (!rule) return null;
  const on = task.on || doneKey;
  const anchor = task.repeatFrom || on;
  let next;
  let from;
  if (rule.after === 'done') {
    next = addUnits(doneKey, everyOf(rule), rule.unit);
    if (rule.until && next > rule.until) return null;
    from = next;
  } else {
    next = nextOn(rule, anchor, on >= today ? on : addDays(today, -1));
    if (!next) return null;
    from = anchor;
  }
  const shift = diffDays(on, next);
  const { place, minutes } = usualOf({ ...task, on });
  const sched = place ? addDays(next, place.day) : null;
  const { id, createdAt, updatedAt, doneAt, nextId, skippedOn, once, ...rest } = task;
  const copy = {
    ...rest,
    on: next,
    repeatFrom: from,
    deadline: task.deadline ? { ...task.deadline, date: addDays(task.deadline.date, shift) } : null,
    minutes,
    scheduled: sched && sched >= today ? { date: sched, start: place.start } : null,
    doneAt: null,
  };
  // A time that fitted this one's own day is fine: some of a repeat's days can fall outside "Mon to Fri".
  const fits = (t, day) => checkPlacement(t, day, place.start).ok;
  if (copy.scheduled && isMovedOnce({ ...task, on }) && !fits(copy, sched) && !fits({ ...task, minutes }, addDays(on, place.day))) {
    copy.scheduled = null;
  }
  return copy;
}
