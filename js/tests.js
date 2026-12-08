// Checks for the date, timing and planning logic. Open tests.html to run them.
// Uses fixed dates: 2026-12-07 is a Monday.

import { fmtTime, fmtDay, dayWord, addDays, startOfWeek, diffDays, weekday } from './dates.js';
import { daysLabel, timingLabel, checkPlacement, deadlineState } from './timing.js';
import {
  eventOccurrences, isMissed, findFreeSlot, laterToday, nextDaySlot, layoutLanes, blockedRanges, toBeScheduled,
} from './plan.js';

const results = [];
function eq(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  results.push({ name, ok: a === e, a, e });
}

const MON = '2026-12-07';
const task = (over = {}) => ({
  id: over.id || 't1', title: 'Task', categoryId: null, minutes: 30, days: [], window: null, deadline: null,
  untilDone: false, timeSensitive: false, scheduled: null, doneAt: null, ...over,
});
const shift = (over = {}) => ({
  id: 'e1', title: 'Shift', categoryId: null, repeat: 'weekly', days: [1, 2, 3, 4, 5], startDate: '2026-12-01',
  start: 420, end: 900, exceptions: {}, ...over,
});

// Dates
eq('fmtTime 9am', fmtTime(540), '9am');
eq('fmtTime 4:30pm', fmtTime(990), '4:30pm');
eq('fmtTime midnight', fmtTime(0), '12am');
eq('fmtTime noon', fmtTime(720), '12pm');
eq('weekday of Dec 7 is Monday', weekday(MON), 1);
eq('startOfWeek from Sunday', startOfWeek('2026-12-13'), MON);
eq('addDays across month', addDays('2026-11-30', 2), '2026-12-02');
eq('diffDays', diffDays(MON, '2026-12-11'), 4);
eq('fmtDay tomorrow', fmtDay('2026-12-08', MON), 'Tomorrow');
eq('fmtDay this week', fmtDay('2026-12-11', MON), 'Fri');
eq('fmtDay far', fmtDay('2026-12-20', MON), 'Dec 20');
eq('dayWord mid-sentence', dayWord('2026-12-08', MON), 'tomorrow');

// Timing labels
eq('daysLabel weekdays', daysLabel([1, 2, 3, 4, 5]), 'Mon to Fri');
eq('daysLabel pair', daysLabel([4, 2]), 'Tue, Thu');
eq('daysLabel weekends', daysLabel([6, 0]), 'Weekends');
eq('daysLabel any', daysLabel([]), '');
eq('timingLabel any', timingLabel(task(), MON), 'Any day');
eq('timingLabel due today', timingLabel(task({ deadline: { date: MON, min: 1020 } }), MON), 'By 5pm');
eq('timingLabel due Fri', timingLabel(task({ deadline: { date: '2026-12-11', min: null } }), MON), 'By Fri');
eq('timingLabel mixed', timingLabel(task({ days: [2, 4], window: { start: 540, end: 1020 }, untilDone: true }), MON),
  'Tue, Thu, 9am to 5pm, Until done');

// Placement
eq('wrong day', checkPlacement(task({ days: [2, 4] }), MON, 600), { ok: false, reason: 'Only Tue, Thu' });
eq('outside window', checkPlacement(task({ window: { start: 540, end: 1020 } }), MON, 480), { ok: false, reason: 'Only 9am to 5pm' });
eq('inside window', checkPlacement(task({ window: { start: 540, end: 1020 } }), MON, 540), { ok: true });
eq('past deadline', checkPlacement(task({ deadline: { date: '2026-12-11', min: 1020 } }), '2026-12-11', 1000, { today: MON }),
  { ok: false, reason: 'Due by Fri 5pm' });
eq('before deadline', checkPlacement(task({ deadline: { date: '2026-12-11', min: 1020 } }), '2026-12-11', 960, { today: MON }), { ok: true });
eq('in the past', checkPlacement(task(), MON, 540, { notBefore: { date: MON, min: 600 } }), { ok: false, reason: 'That time has passed' });
eq('past midnight', checkPlacement(task(), MON, 1430), { ok: false, reason: 'Runs past midnight' });

// Deadlines
eq('due soon', deadlineState(task({ deadline: { date: MON, min: 1020 } }), MON, 600), 'soon');
eq('overdue', deadlineState(task({ deadline: { date: '2026-12-06', min: null } }), MON, 600), 'overdue');
eq('not soon', deadlineState(task({ deadline: { date: '2026-12-12', min: null } }), MON, 600), null);
eq('done is never due', deadlineState(task({ deadline: { date: '2026-12-06', min: null }, doneAt: 1 }), MON, 600), null);

// Events
const withExceptions = shift({ exceptions: { '2026-12-08': { cancelled: true }, '2026-12-09': { start: 480, end: 960 } } });
eq('weekly on Monday', eventOccurrences([withExceptions], MON).map((o) => o.start), [420]);
eq('cancelled day', eventOccurrences([withExceptions], '2026-12-08').length, 0);
eq('changed day', eventOccurrences([withExceptions], '2026-12-09').map((o) => [o.start, o.end]), [[480, 960]]);
eq('not on Saturday', eventOccurrences([withExceptions], '2026-12-12').length, 0);
eq('not before it starts', eventOccurrences([withExceptions], '2026-11-30').length, 0);
eq('deleted event', eventOccurrences([shift({ deleted: true })], MON).length, 0);

// Missed
eq('missed yesterday', isMissed(task({ scheduled: { date: '2026-12-06', start: 540 } }), MON, 0), true);
eq('missed earlier today', isMissed(task({ scheduled: { date: MON, start: 540 } }), MON, 600), true);
eq('still in progress', isMissed(task({ scheduled: { date: MON, start: 540 } }), MON, 560), false);
eq('done is not missed', isMissed(task({ scheduled: { date: '2026-12-06', start: 540 }, doneAt: 1 }), MON, 600), false);
eq('to be scheduled', toBeScheduled([task(), task({ id: 't2', scheduled: { date: MON, start: 0 } }), task({ id: 't3', doneAt: 1 })]).map((t) => t.id), ['t1']);

// Free time
const st = { events: [shift()], tasks: [] };
eq('free slot after shift', findFreeSlot(st, task(), MON, 480), { date: MON, start: 900 });
eq('later today', laterToday(st, task(), MON, 600), { date: MON, start: 900 });
eq('later today none', laterToday(st, task({ window: { start: 540, end: 840 } }), MON, 600), null);
eq('next day keeps time when free', nextDaySlot({ events: [], tasks: [] }, task({ scheduled: { date: MON, start: 540 } }), MON, 600),
  { date: '2026-12-08', start: 540 });
eq('next day after shift, Tue/Thu only', nextDaySlot(st, task({ days: [2, 4], scheduled: { date: MON, start: 540 } }), MON, 600),
  { date: '2026-12-08', start: 900 });
eq('next day skips busy task', findFreeSlot({ events: [], tasks: [task({ id: 'x', scheduled: { date: MON, start: 900 }, minutes: 60 })] }, task(), MON, 900),
  { date: MON, start: 960 });

// Layout and shading
eq('lanes', layoutLanes([{ id: 'a', start: 540, end: 600 }, { id: 'b', start: 570, end: 630 }, { id: 'c', start: 600, end: 660 }])
  .map((i) => [i.id, i.lane, i.lanes]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 2]]);
eq('separate clusters', layoutLanes([{ id: 'a', start: 540, end: 600 }, { id: 'b', start: 600, end: 660 }])
  .map((i) => i.lanes), [1, 1]);
eq('blocked by window and now', blockedRanges(task({ window: { start: 540, end: 1020 } }), MON, MON, 600), [[0, 600], [1020, 1440]]);
eq('blocked wrong day', blockedRanges(task({ days: [2, 4] }), MON, MON, 0), [[0, 1440]]);
eq('blocked after deadline day', blockedRanges(task({ deadline: { date: MON, min: null } }), '2026-12-08', MON, 0), [[0, 1440]]);
eq('blocked past day', blockedRanges(task(), '2026-12-06', MON, 0), [[0, 1440]]);

// Report
const failed = results.filter((r) => !r.ok);
document.title = failed.length ? `FAIL ${failed.length} of ${results.length}` : `PASS ${results.length}`;
document.getElementById('summary').textContent = failed.length
  ? `${failed.length} of ${results.length} checks failed`
  : `All ${results.length} checks passed`;
document.getElementById('summary').className = failed.length ? 'fail' : 'pass';
document.getElementById('list').innerHTML = results
  .map((r) => `<li class="${r.ok ? 'pass' : 'fail'}">${r.ok ? 'Pass' : 'Fail'}: ${r.name}${r.ok ? '' : `<br><small>got ${r.a}, expected ${r.e}</small>`}</li>`)
  .join('');
