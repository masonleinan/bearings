// Task timing: the short label, whether a time fits, and deadline state.
//
// A task's timing is a set of optional constraints:
//   days         weekday numbers it can be done on ([] = any day)
//   window       { start, end } minutes it must fit inside
//   deadline     { date, min|null } it must be finished by
//   untilDone    carries over each day until checked off
//   timeSensitive gets interruption-level alerts

import { DAY_SHORT, WEEK_ORDER, diffDays, fmtDay, fmtTime, weekday } from './dates.js';
import { ruleOf, anchorOf, describeRule } from './repeat.js';

export function daysLabel(days) {
  if (!days || days.length === 0 || days.length === 7) return '';
  const set = new Set(days);
  if (set.size === 2 && set.has(0) && set.has(6)) return 'Weekends';
  const ordered = WEEK_ORDER.filter((d) => set.has(d));
  const idx = ordered.map((d) => WEEK_ORDER.indexOf(d));
  const consecutive = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  if (consecutive && ordered.length >= 3) {
    return `${DAY_SHORT[ordered[0]]} to ${DAY_SHORT[ordered[ordered.length - 1]]}`;
  }
  return ordered.map((d) => DAY_SHORT[d]).join(', ');
}

export function deadlineLabel(deadline, today) {
  if (!deadline) return '';
  const d = diffDays(today, deadline.date);
  const time = deadline.min != null ? fmtTime(deadline.min) : '';
  if (d === 0) return time ? `By ${time}` : 'By today';
  if (d === 1) return time ? `By tomorrow ${time}` : 'By tomorrow';
  if (d === -1) return time ? `By yesterday ${time}` : 'By yesterday';
  const day = fmtDay(deadline.date, today);
  return time ? `By ${day} ${time}` : `By ${day}`;
}

export function timingLabel(task, today) {
  const parts = [];
  const rule = ruleOf(task);
  if (rule) parts.push(describeRule(rule, anchorOf(task)));
  const days = daysLabel(task.days);
  if (days) parts.push(days);
  if (task.window) parts.push(`${fmtTime(task.window.start)} to ${fmtTime(task.window.end)}`);
  const due = deadlineLabel(task.deadline, today);
  if (due) parts.push(due);
  if (task.untilDone) parts.push('Until done');
  if (parts.length === 0) parts.push('Any day');
  return parts.join(', ');
}

const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// Can `task` start at `start` on `date`?
// opts.today: for labels; opts.ignoreDeadline: skip the deadline (already overdue);
// opts.notBefore: { date, min } earliest allowed start (no scheduling into the past).
export function checkPlacement(task, date, start, opts = {}) {
  const end = start + (task.minutes || 30);
  if (end > 24 * 60) return { ok: false, reason: 'Runs past midnight' };
  if (opts.notBefore) {
    const d = diffDays(opts.notBefore.date, date);
    if (d < 0 || (d === 0 && start < opts.notBefore.min)) return { ok: false, reason: 'That time has passed' };
  }
  if (task.days && task.days.length && task.days.length < 7 && !task.days.includes(weekday(date))) {
    const label = daysLabel(task.days);
    return { ok: false, reason: label === 'Weekends' ? 'Only on weekends' : `Only ${label}` };
  }
  if (task.window && (start < task.window.start || end > task.window.end)) {
    return { ok: false, reason: `Only ${fmtTime(task.window.start)} to ${fmtTime(task.window.end)}` };
  }
  if (task.deadline && !opts.ignoreDeadline) {
    const after = diffDays(task.deadline.date, date);
    const limit = task.deadline.min ?? 24 * 60;
    if (after > 0 || (after === 0 && end > limit)) {
      return { ok: false, reason: `Due ${lowerFirst(deadlineLabel(task.deadline, opts.today || date))}` };
    }
  }
  return { ok: true };
}

export function minutesUntilDeadline(task, today, nowMin) {
  if (!task.deadline) return null;
  return diffDays(today, task.deadline.date) * 1440 + (task.deadline.min ?? 1440) - nowMin;
}

// 'overdue', 'soon' (due within 24 hours) or null.
export function deadlineState(task, today, nowMin) {
  if (!task.deadline || task.doneAt) return null;
  const left = minutesUntilDeadline(task, today, nowMin);
  if (left < 0) return 'overdue';
  if (left <= 1440) return 'soon';
  return null;
}
