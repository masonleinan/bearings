// Checks for the date, timing, planning, money, encryption and sync logic. Open tests.html to run them.
// Uses fixed dates: 2026-12-07 is a Monday.
// tests.html?server also runs the sync server checks against the stand-in in tools/serve.py.
// It needs a fresh stand-in (restart serve.py) and erases it at the end.

import { fmtTime, fmtRangeShort, fmtDay, dayWord, addDays, startOfWeek, diffDays, weekday, defaultStart, keepLength, fmtSpan, progressOf, parseEnd, endValue } from './dates.js';
import { daysLabel, timingLabel, checkPlacement, deadlineState } from './timing.js';
import {
  eventOccurrences, isMissed, findFreeSlot, laterToday, nextDaySlot, layoutLanes, blockedRanges, toBeScheduled,
  dueOn, oneOffDays, dayChange, followSeries, withDayChange,
} from './plan.js';
import * as cx from './crypto.js';
import { STORES } from './db.js';
import { ruleOf, occursOn, nextOn, addUnits, describeRule, nextTask, monthChoices, untouchedCopy, sameRule, changeOnce, usualOf, isMovedOnce } from './repeat.js';
import { pick, after, mergeSettings, sameRecord, changedHere } from './merge.js';
import { handle, MemoryDb, STORES as SERVER_STORES, PAGE, LINK_TRIES, RESET_CODE_MIN, nextDue, takeDue, deliver, LATE_LIMIT } from '../server/core.js';
import { encryptFor, decryptAs, vapidHeader, newVapidKeys, b64url, fromB64url, pushHostOk } from '../server/push.js';
import { reminderList, seal, unseal, TEXTS } from './notify.js';
import { LIVE_SYNC_URL } from './config.js';
import {
  parseMoney, fmtMoney, fmtSigned, parseDate, readCsv, findHeader, guessColumns, guessFromRows, csvItems, isOfx, readOfx,
  idTexts, planImport, csvBalance, dateSpan, maskNumbers,
} from './money.js';
import {
  INCOME, TRANSFER, STARTERS, moneyCategories, budgetFor, sortKey, bestRule, looksLikeTransfer, guessOtherAccount,
  autoSort, monthSummary, currentBalance, cashMove, CASH_SPENT, TIPS,
} from './budget.js';
import { countResult, tipsToAsk, tipsSummary, tipAccounts } from './cash.js';
import {
  billKey, keyMatches, billDates, billCycle, findBills, plannedMonths, plannedFor, goalShares, goalSaved, goalMonthly,
  reminders, setAsideTotal, plannedHeld, monthsAfter, weeklyReady,
} from './plans.js';
import {
  googleId, bearingsId, toRrule, fromRrule, canonEvent, canonFromGoogle, googleEvent, googleTask, plan as gplan, groupListing, instanceId,
} from './gcal.js';
import { parseAlert, onlyQuoted, bankOf, vouched, bankDomains, cleanDomain, filterFrom, unentity, reconcile, alreadyThere } from './alerts.js';
import { senderName, gmailLabelLink, cleanLabel, unreadText } from './school.js';
import { groupOf, cleanField, recordTitle, spanWord, recordError, recordsIn, historyGaps, historyCheck, gapWord, masked, copied } from './records.js';
import { cleanText, cleanName, aboutBySection, magnetism, linksOf, cleanLinks, layerOf, statusOf, frameworkError, cleanMarks, testsFor, fitSummary, testError, updatedWord, periodLabel, periodChoices, periodEnded, carriedPeriod, planError, planGaps, taskProgress, withPlan, frameworkChanged, changedUnder, originsOf, conflictPairs, pieceHome } from './life.js';
import { moneyPicture, checkPurchase, fitsOn, findPay, suggestWeekly } from './afford.js';
import { weeklyQuestion, notesFor, routinesFor, stalledPlans, spendingFor, drift, readPiecesImport, planPiecesImport } from './magnetism.js';
import { needsYou, waitingFor, needWords } from './needs.js';
import { onTop } from './aside.js';
import { easter, holidaysOn, holidayLine, useSchoolDays, parseSchoolDays, schoolDaysText, goodBreaks, breaksOnTop } from './holidays.js';
import { planTime, timeKey, withMove, moveWords } from './life.js';
import {
  SHOW, readWhen, whenParts, whenWords, whenUnder, markWhen, markError, cleanMark, applyChange, plansCount, hitWords, standing, treeStops, pastShown, stopOf, findInTree, treeText, pastWord, servesWords,
} from './tree.js';
import { googleLine, syncLine, SYNC_QUIET } from './connection.js';
import { damagedWords, damagedLine } from './damage.js';
import * as keys from './keys.js';
import { mend, isAhead, wentBack } from './sync.js';
import { readQuick, sayReading, asKind, asTyped, atTime, unfit, toTask, toEvent, readingKey } from './quick.js';
import { openTaskEditor, readTask } from './editors.js';
import { closeDialog, esc, runAction } from './ui.js';
import { state } from './store.js';
import { planDialog } from './views/planedit.js';
import './views/pastedit.js';
import { leftovers, nonsense } from './quickcheck.js';
import { LINES, FOUND } from './quick-lines.js';
import { PEOPLE } from './quick-people.js';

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
eq('short range, both evening', fmtRangeShort(1080, 1170), '6 to 7:30pm');
eq('short range, across noon', fmtRangeShort(540, 780), '9am to 1pm');
eq('short range, to midnight', fmtRangeShort(1320, 1440), '10pm to 12am');
eq('short range, morning', fmtRangeShort(555, 615), '9:15 to 10:15am');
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
eq('free slot: a broken length does not hang', [-1e308, NaN, 'x', Infinity].map((minutes) => findFreeSlot(st, task({ minutes }), MON, 480)?.start ?? null), [900, 900, 900, null]);
eq('free slot after shift', findFreeSlot(st, task(), MON, 480), { date: MON, start: 900 });
eq('later today', laterToday(st, task(), MON, 600), { date: MON, start: 900 });
eq('later today none', laterToday(st, task({ window: { start: 540, end: 840 } }), MON, 600), null);
eq('next day keeps time when free', nextDaySlot({ events: [], tasks: [] }, task({ scheduled: { date: MON, start: 540 } }), MON, 600),
  { date: '2026-12-08', start: 540 });
eq('next day around a shift, Tue/Thu only', nextDaySlot(st, task({ days: [2, 4], scheduled: { date: MON, start: 540 } }), MON, 600),
  { date: '2026-12-08', start: 900 });
eq('next day skips busy task', findFreeSlot({ events: [], tasks: [task({ id: 'x', scheduled: { date: MON, start: 900 }, minutes: 60 })] }, task(), MON, 900),
  { date: MON, start: 960 });

// Where the two buttons on a missed task put it: any hour, until midnight
{
  const [TUE, WED] = ['2026-12-08', '2026-12-09'];
  const block = (date, start, end) => ({ id: `b${date}${start}`, title: 'Busy', repeat: 'once', date, start, end });
  const day = (...events) => ({ events, tasks: [] });
  const missed = (start, over = {}) => task({ scheduled: { date: MON, start }, ...over });
  const at = (slot) => slot && [slot.date, slot.start];
  const later = (state, t, now, today = MON) => at(laterToday(state, t, today, now));
  const next = (state, t, now = 1200, today = MON) => at(nextDaySlot(state, t, today, now));

  eq('later today: at 10:30pm there is still time', later(day(), missed(540), 1350), [MON, 1365]);
  eq('later today: up to midnight, and not past it',
    [later(day(), missed(540), 1409), later(day(), missed(540), 1410), later(day(), missed(540), 1425)], [[MON, 1410], null, null]);
  eq('later today: a shorter task still fits at 11:30pm', later(day(), missed(540, { minutes: 15 }), 1410), [MON, 1425]);
  eq('later today: past midnight, the rest of the new day', later(day(), missed(540), 30, TUE), [TUE, 45]);
  eq('later today: past midnight, around what is on', later(day(block(TUE, 0, 120)), missed(540), 30, TUE), [TUE, 120]);

  eq('next day: the same time, at any hour', [540, 1080, 1380, 60, 0, 605].map((m) => next(day(), missed(m))[1]), [540, 1080, 1380, 60, 0, 605]);
  eq('next day: past midnight, it is the day after the new date', next(day(), missed(1080), 30, TUE), [WED, 1080]);
  eq('next day, taken: later comes first, even when before is closer', next(day(block(TUE, 1065, 1200)), missed(1080)), [TUE, 1200]);
  eq('next day, taken: the next free time', next(day(block(TUE, 960, 1095)), missed(1080)), [TUE, 1095]);
  eq('next day, taken: straight after what is on', next(day(block(TUE, 1080, 1110)), missed(1080)), [TUE, 1110]);
  eq('next day, taken: nothing free later goes before it',
    [next(day(block(TUE, 1320, 1440)), missed(1380)), next(day(block(TUE, 0, 90)), missed(30))], [[TUE, 1290], [TUE, 90]]);
  eq('next day, full: the day after, the same way',
    [next(day(block(TUE, 0, 1440)), missed(1080)), next(day(block(TUE, 0, 1440), block(WED, 960, 1095)), missed(1080))], [[WED, 1080], [WED, 1095]]);
  eq('next day: none when every day is full', at(nextDaySlot(day(block(TUE, 0, 1440), block(WED, 0, 1440)), missed(1080), MON, 1200, 2)), null);
  eq('next day: no time yet starts from 9am', next(day(), task()), [TUE, 540]);
  eq('next day: no time yet, and 9am is taken: after it, not 12am', next(day(block(TUE, 540, 600)), task()), [TUE, 600]);

  const evening = { window: { start: 1080, end: 1200 } };
  eq("a task's own hours win: later today", [later(day(), missed(1080, evening), 600), later(day(), missed(1080, evening), 1190)], [[MON, 1080], null]);
  eq("a task's own hours win: next day, taken", next(day(block(TUE, 1080, 1110)), missed(1080, evening)), [TUE, 1110]);
  eq("a task's own hours win: next day, full", next(day(block(TUE, 1080, 1200)), missed(1080, evening)), [WED, 1080]);
  eq("a task's own hours win: moved out of them before", next(day(), missed(540, evening)), [TUE, 1080]);
  eq("a task's own hours that don't start on a quarter hour", next(day(), missed(540, { window: { start: 1090, end: 1120 } })), [TUE, 1090]);
  eq("a task's own days and due date win", [
    next(day(), missed(1080, { days: [3] })), next(day(), missed(1080, { deadline: { date: TUE, min: 1020 } })), next(day(), missed(1080, { deadline: { date: MON, min: null } })),
  ], [[WED, 1080], [TUE, 990], null]);

  const all = Array.from({ length: 96 }, (_, i) => i * 15);
  eq('the two buttons never offer the same time', all.filter((now) => {
    const [a, b] = [later(day(), missed(0), now), next(day(), missed(0), now)];
    return a && b && a[0] === b[0];
  }), []);
  const quiet = { ...day(), settings: { quiet: { start: 0, end: 1200 } } };
  eq('hours saved by an earlier test version are ignored', [later(quiet, missed(540), 600), next(quiet, missed(540))], [[MON, 615], [TUE, 540]]);
}

// Layout and shading
eq('lanes', layoutLanes([{ id: 'a', start: 540, end: 600 }, { id: 'b', start: 570, end: 630 }, { id: 'c', start: 600, end: 660 }])
  .map((i) => [i.id, i.lane, i.lanes]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 2]]);
eq('separate clusters', layoutLanes([{ id: 'a', start: 540, end: 600 }, { id: 'b', start: 600, end: 660 }])
  .map((i) => i.lanes), [1, 1]);
eq('blocked by window and now', blockedRanges(task({ window: { start: 540, end: 1020 } }), MON, MON, 600), [[0, 600], [1020, 1440]]);
eq('blocked wrong day', blockedRanges(task({ days: [2, 4] }), MON, MON, 0), [[0, 1440]]);
eq('blocked after deadline day', blockedRanges(task({ deadline: { date: MON, min: null } }), '2026-12-08', MON, 0), [[0, 1440]]);
eq('blocked past day', blockedRanges(task(), '2026-12-06', MON, 0), [[0, 1440]]);

// Month and Year
const due = (id, date, over = {}) => task({ id, deadline: { date, min: null }, ...over });
eq('due on a day', dueOn([due('a', MON), due('b', '2026-12-08'), due('c', MON, { doneAt: 1 }), due('d', MON, { deleted: true })], MON).map((t) => t.id), ['a']);
const marks = oneOffDays({
  events: [shift(), { id: 'e2', repeat: 'once', date: '2026-12-09', categoryId: 'c1' }, { id: 'e3', repeat: 'once', date: '2027-01-02', categoryId: null }],
  tasks: [task({ scheduled: { date: MON, start: 600 }, categoryId: 'c2' }), due('x', '2026-12-20'), due('y', '2026-12-21', { doneAt: 1 })],
}, '2026-12-01', '2026-12-31');
eq('one-off days leave out weekly events and finished due dates', [...marks.keys()].sort(), [MON, '2026-12-09', '2026-12-20']);
eq('one-off day keeps its category', marks.get('2026-12-09'), 'c1');

// Repeating
const list = (rule, anchor, n) => { const out = []; let d = addDays(anchor, -1); while (out.length < n && (d = nextOn(rule, anchor, d))) out.push(d); return out; };
eq('old weekly events still read', ruleOf({ repeat: 'weekly', days: [1, 3] }), { unit: 'week', every: 1, days: [1, 3], until: null });
eq('one-time has no rule', ruleOf({ repeat: 'once' }), null);
eq('every 3 days', list({ unit: 'day', every: 3 }, MON, 3), [MON, '2026-12-10', '2026-12-13']);
eq('every other week on Mon and Thu', list({ unit: 'week', every: 2, days: [1, 4] }, MON, 4), [MON, '2026-12-10', '2026-12-21', '2026-12-24']);
eq('weekly with no days uses the first day', list({ unit: 'week', every: 1, days: [] }, '2026-12-09', 2), ['2026-12-09', '2026-12-16']);
eq('monthly on the 31st falls back to the last day', list({ unit: 'month', every: 1, monthBy: 'date' }, '2026-12-31', 3), ['2026-12-31', '2027-01-31', '2027-02-28']);
eq('monthly on the 2nd Tuesday', list({ unit: 'month', every: 1, monthBy: 'nth' }, '2026-12-08', 3), ['2026-12-08', '2027-01-12', '2027-02-09']);
eq('monthly on the last Thursday', list({ unit: 'month', every: 1, monthBy: 'last' }, '2026-12-31', 3), ['2026-12-31', '2027-01-28', '2027-02-25']);
eq('every 3 months', list({ unit: 'month', every: 3 }, '2026-12-15', 2), ['2026-12-15', '2027-03-15']);
eq('yearly', list({ unit: 'year', every: 1 }, '2026-12-08', 2), ['2026-12-08', '2027-12-08']);
eq('stops after its end date', list({ unit: 'week', every: 1, days: [1], until: '2026-12-20' }, MON, 5), [MON, '2026-12-14']);
eq('nothing before the first day', occursOn({ unit: 'day', every: 1 }, MON, '2026-12-06'), false);
eq('add a month to Jan 31', addUnits('2027-01-31', 1, 'month'), '2027-02-28');
eq('add a year', addUnits('2026-12-08', 1, 'year'), '2027-12-08');
eq('month choices', monthChoices('2026-12-31').map((c) => c.label), ['On the 31st', 'On the 5th Thursday', 'On the last Thursday']);
eq('describe weekly', describeRule({ unit: 'week', every: 1, days: [1, 3, 5] }, MON), 'Every Mon, Wed, Fri');
eq('describe every other week', describeRule({ unit: 'week', every: 2, days: [2] }, MON), 'Every 2 weeks on Tue');
eq('describe monthly', describeRule({ unit: 'month', every: 1, monthBy: 'date' }, '2027-01-01'), 'Every month on the 1st');
eq('describe yearly', describeRule({ unit: 'year', every: 1 }, '2026-12-08'), 'Every year on Dec 8');
eq('describe after done', describeRule({ unit: 'day', every: 10, after: 'done' }, MON), "10 days after it's done");
const chore = task({ title: 'Laundry', repeat: { unit: 'week', every: 1, days: [0], after: 'schedule' }, on: '2026-12-06', repeatFrom: '2026-11-29' });
eq('on schedule: next one is the coming Sunday', nextTask(chore, MON, MON).on, '2026-12-13');
eq('on schedule: keeps counting from the first day', nextTask(chore, MON, MON).repeatFrom, '2026-11-29');
eq('on schedule: early check-off brings the one after', nextTask({ ...chore, on: '2026-12-13' }, '2026-12-10', '2026-12-10').on, '2026-12-20');
eq('late check-off skips missed ones', nextTask({ ...chore, on: '2026-11-15' }, MON, MON).on, '2026-12-13');
const filter = task({ repeat: { unit: 'day', every: 10, after: 'done' }, on: '2026-12-01', deadline: { date: '2026-12-03', min: 600 } });
eq('after done: counted from check-off', nextTask(filter, MON, MON).on, '2026-12-17');
eq('due date moves with it', nextTask(filter, MON, MON).deadline, { date: '2026-12-19', min: 600 });
eq('next copy is a new task', ['id', 'doneAt'].map((k) => nextTask({ ...filter, id: 'x', doneAt: 5 }, MON, MON)[k]), [undefined, null]);
eq('ended repeat has no next', nextTask(task({ repeat: { unit: 'week', every: 1, days: [1], until: '2026-12-10' }, on: MON }), MON, MON), null);

// Moving a repeating task once changes only that one
{
  const [TUE, WED, NEXT] = ['2026-12-08', '2026-12-09', '2026-12-14'];
  const weekly = task({ repeat: { unit: 'week', every: 1, days: [1], until: null, after: 'schedule' }, on: MON, repeatFrom: MON, scheduled: { date: MON, start: 1080 } });
  const to = (t, date, start) => changeOnce(t, { scheduled: { date, start } });
  const moved = to(weekly, TUE, 1320);
  const spot = (t) => t && [t.on, t.scheduled?.date ?? null, t.scheduled?.start ?? null, t.minutes];
  eq('moved once: this one moves, the next goes back', [moved.scheduled, spot(nextTask(moved, TUE, TUE))], [{ date: TUE, start: 1320 }, [NEXT, NEXT, 1080, 30]]);
  eq('moved once: the next copy starts clean', 'once' in nextTask(moved, TUE, TUE), false);
  eq('moved twice: still the first usual time', spot(nextTask(to(moved, WED, 540), WED, WED)), [NEXT, NEXT, 1080, 30]);
  eq('moved back by hand: nothing left to remember', ['once' in to(moved, MON, 1080), isMovedOnce(moved), isMovedOnce(weekly)], [false, true, false]);
  eq('resized once: the next has its usual length and start',
    spot(nextTask(changeOnce(weekly, { minutes: 90, scheduled: { date: MON, start: 1050 } }), MON, MON)), [NEXT, NEXT, 1080, 30]);
  eq('resized once: its usual length is kept beside it', usualOf(changeOnce(weekly, { minutes: 90 })).minutes, 30);
  eq('taken off the calendar once: the next has its time', spot(nextTask(changeOnce(weekly, { scheduled: null }), MON, MON)), [NEXT, NEXT, 1080, 30]);
  eq('given a time once: the next waits for one again', spot(nextTask(to({ ...weekly, scheduled: null }, TUE, 600), TUE, TUE)), [NEXT, null, null, 30]);
  eq('a one-time task just moves', to(task(), TUE, 600), task({ scheduled: { date: TUE, start: 600 } }));
  eq('usually the day after it comes up: that stays', spot(nextTask(to({ ...weekly, scheduled: { date: TUE, start: 540 } }, WED, 600), WED, WED)), [NEXT, '2026-12-15', 540, 30]);
  const daily = { ...weekly, repeat: { unit: 'day', every: 1, until: null, after: 'schedule' } };
  eq('daily, moved past its next turn', [spot(nextTask(to(daily, TUE, 540), TUE, TUE)), spot(nextTask(to(daily, TUE, 540), MON, MON))],
    [[TUE, TUE, 1080, 30], [TUE, TUE, 1080, 30]]);
  eq('weekly, moved past its next turn', spot(nextTask(to(weekly, '2026-12-16', 540), '2026-12-16', '2026-12-16')), ['2026-12-21', '2026-12-21', 1080, 30]);
  eq('counted from done, moved once', spot(nextTask(to({ ...weekly, repeat: { unit: 'day', every: 10, until: null, after: 'done' } }, WED, 540), WED, WED)), ['2026-12-19', '2026-12-19', 1080, 30]);
  const monthly = (monthBy, on) => ({ ...weekly, repeat: { unit: 'month', every: 1, until: null, after: 'schedule', monthBy }, on, repeatFrom: on, scheduled: { date: on, start: 1080 } });
  eq('monthly by date and by weekday, moved once', [
    spot(nextTask(to(monthly('date', '2027-01-31'), '2027-02-02', 540), '2027-02-02', '2027-02-02')),
    spot(nextTask(to(monthly('nth', '2026-12-08'), WED, 540), WED, WED)),
  ], [['2027-02-28', '2027-02-28', 1080, 30], ['2027-01-12', '2027-01-12', 1080, 30]]);
  eq('moved past its end date: still the last one', nextTask(to({ ...weekly, repeat: { ...weekly.repeat, until: MON } }, TUE, 540), TUE, TUE), null);
  eq('the due date moves with the day, not with the quick move', nextTask(to({ ...weekly, deadline: { date: WED, min: null } }, TUE, 540), TUE, TUE).deadline, { date: '2026-12-16', min: null });
  eq('a task that drifted before this stays where it is', spot(nextTask({ ...weekly, scheduled: { date: TUE, start: 1320 } }, TUE, TUE)), [NEXT, '2026-12-15', 1320, 30]);
  // Version 36 carries `once` along: its next copy is at the moved time, and the one after goes back.
  const copy36 = { ...moved, on: NEXT, scheduled: { date: '2026-12-15', start: 1320 } };
  eq('checked off on version 36, then here', spot(nextTask(copy36, '2026-12-15', '2026-12-15')), ['2026-12-21', '2026-12-21', 1080, 30]);
  eq('changed on version 36 since: that change is taken as meant', spot(nextTask({ ...moved, scheduled: { date: WED, start: 600 } }, WED, WED)), [NEXT, '2026-12-16', 600, 30]);

  // Limits changed after a quick move: the next one never goes to a time they rule out.
  eq('moved once, usual time outside a new window: the next one waits', spot(nextTask({ ...to(weekly, TUE, 1290), window: { start: 1260, end: 1380 } }, TUE, TUE)), [NEXT, null, null, 30]);
  eq('moved once, usual time inside a new window: it goes back', spot(nextTask({ ...moved, window: { start: 1080, end: 1380 } }, TUE, TUE)), [NEXT, NEXT, 1080, 30]);
  eq('moved once, usual day ruled out: the next one waits', spot(nextTask({ ...moved, days: [2] }, TUE, TUE)), [NEXT, null, null, 30]);
  eq('moved once, usual time after a new due time: the next one waits', spot(nextTask({ ...to(weekly, MON, 540), deadline: { date: MON, min: 720 } }, MON, MON)), [NEXT, null, null, 30]);
  const april = { ...monthly('date', '2027-04-15'), days: [1, 2, 3, 4, 5] }; // May 15 is a Saturday
  eq('a day of the month that falls on a weekend: the same moved or not', [nextTask(april, '2027-04-15', '2027-04-15'), nextTask(to(april, '2027-04-16', 540), '2027-04-16', '2027-04-16')].map(spot),
    [['2027-05-15', '2027-05-15', 1080, 30], ['2027-05-15', '2027-05-15', 1080, 30]]);

  // The full form changes the later ones too, unless it's only this one.
  const dlg = document.body.appendChild(document.createElement('dialog'));
  dlg.id = 'dlg';
  let said; // what the form says about the next one: under the box, and beside the length
  const form = (t, steps, preset) => {
    openTaskEditor(t, preset);
    const el = dlg.querySelector('form');
    for (const [name, value] of steps) {
      const i = el.elements[name];
      if (i.type === 'checkbox') i.checked = value;
      else i.value = value;
      for (const type of ['input', 'change']) i.dispatchEvent(new Event(type, { bubbles: true }));
    }
    const got = readTask(el, t);
    const ticked = el.elements.onlyThis?.checked;
    said = ['once-next', 'once-length'].map((r) => el.querySelector(`[data-role="${r}"]`)?.textContent);
    closeDialog();
    return [ticked, got.scheduled?.start, usualOf(got).place, usualOf(got).minutes];
  };
  const usual = { day: 0, start: 1080 };
  eq('full form: a new time is for the later ones too', form(weekly, [['sTime', '09:00']]), [false, 540, { day: 0, start: 540 }, 30]);
  eq('full form: after a quick move, another change leaves the next one alone', form(moved, [['title', 'Wash']]), [true, 1320, usual, 30]);
  eq('full form: moved to another day, a new time is still only this one\'s', form(moved, [['sTime', '09:00']]), [true, 540, usual, 30]);
  eq('full form: moved to another day, a new time for them all', form(moved, [['sTime', '09:00'], ['onlyThis', false]]), [false, 540, { day: 1, start: 540 }, 30]);
  eq('full form: a new length is for the later ones too', form(weekly, [['minutes', '60']]), [false, 1080, usual, 60]);
  eq('full form: after a quick move, a new length is only this one\'s, as the box says', form(moved, [['minutes', '60']]), [true, 1320, usual, 30]);
  eq('full form: after a quick move, a new length for them all', form(moved, [['minutes', '60'], ['onlyThis', false]]), [false, 1320, { day: 1, start: 1320 }, 60]);
  const resized = changeOnce(weekly, { minutes: 120 });
  eq('full form: after a resize, the box is ticked and its length is only this one\'s', form(resized, []), [true, 1080, usual, 30]);
  eq('full form: a resize kept for the later ones', form(resized, [['onlyThis', false]]), [false, 1080, usual, 120]);
  eq('full form: after a resize, another length is still only this one\'s', form(resized, [['minutes', '60']]), [true, 1080, usual, 30]);
  eq('full form: after a resize, another length for them all', form(resized, [['minutes', '60'], ['onlyThis', false]]), [false, 1080, usual, 60]);
  eq('full form: after a resize, a new time does not take the length along', form(resized, [['sTime', '09:00']]), [true, 540, usual, 30]);
  eq('Pick a time: a new length is only this one\'s too', form(weekly, [['sTime', '09:00'], ['minutes', '60']], { focusSchedule: true }), [true, 540, usual, 30]);
  eq('full form: a new day to come up on keeps the usual time', form(moved, [['rOn', WED]]), [true, 1320, usual, 30]);
  eq('full form: only this one, said by hand', form(weekly, [['onlyThis', true], ['sTime', '09:00']]), [true, 540, usual, 30]);
  eq('full form: a quick move kept for the later ones', form(moved, [['onlyThis', false]]), [false, 1320, { day: 1, start: 1320 }, 30]);
  eq('Pick a time: only this one', form(weekly, [['sTime', '09:00']], { focusSchedule: true }), [true, 540, usual, 30]);
  // What it says the next one will do is what the next one does. The form counts from the real today.
  const says = (t, steps, preset) => { form(t, steps, preset); return said; };
  const back = 'The next one goes back to Mondays at 6pm, 30 minutes.';
  const all = 'To change them all, turn off "Only this one" under Schedule.';
  eq('says: nothing changed', says(weekly, [['title', 'Wash']]), ['The later ones go to Mondays at 6pm, 30 minutes.', 'The later ones take 30 minutes too.']);
  eq('says: a new time and length for them all', says(weekly, [['sTime', '09:00'], ['minutes', '60']]), ['The later ones change too: Mondays at 9am, 1 hour.', 'The later ones change to 1 hour too.']);
  eq('says: after a resize, another length', says(resized, [['minutes', '60']]), [back, `Only this one. The next one goes back to 30 minutes. ${all}`]);
  eq('says: after a resize, unticked', says(resized, [['onlyThis', false]]), ['The later ones change too: Mondays at 6pm, 2 hours.', 'The later ones change to 2 hours too.']);
  eq('says: moved to another day, a new time', says(moved, [['sTime', '09:00']]), [back, 'The next one takes 30 minutes too.']);
  eq('says: moved to another day, unticked', says(moved, [['onlyThis', false]]), ['The later ones change too: Tuesdays at 10pm, 30 minutes.', 'The later ones take 30 minutes too.']);
  eq('says: Pick a time', says(weekly, [['sDate', TUE]], { focusSchedule: true })[0], back);
  eq('says: usual time ruled out by a new window', says(moved, [['wStart', '21:00'], ['wEnd', '23:00']])[0],
    "The next one waits in To be scheduled, 30 minutes. Its usual time, Mondays at 6pm, doesn't fit the limits set here.");
  const monWed = { ...weekly, repeat: { ...weekly.repeat, days: [1, 3] } };
  eq('says: usual time ruled out on some of its days', says({ ...to(monWed, TUE, 540), days: [2, 3] }, [])[0],
    "The next one goes back to Mon, Wed at 6pm, 30 minutes, or waits in To be scheduled if that doesn't fit the limits set here.");
  eq('says: several days, moved on by one for them all', says(to(monWed, TUE, 540), [['onlyThis', false]])[0], 'The later ones change too: Tue, Thu at 9am, 30 minutes.');
  eq('says: a repeat with no weekday of its own', [says(to(monthly('date', '2026-12-15'), '2026-12-16', 540), []), says(to(monthly('date', '2026-12-15'), '2026-12-16', 540), [['onlyThis', false]])].map((s) => s[0]),
    ['The next one goes back to 6pm on the day it comes up, 30 minutes.', 'The later ones change too: 9am the day after each comes up, 30 minutes.']);
  eq('says: scheduled before the day it comes up', says(to(weekly, '2026-12-06', 540), [['onlyThis', false]])[0],
    'The later ones change too: Sundays at 9am, 30 minutes, or wait in To be scheduled if that day has gone by.');
  eq('says: usually in To be scheduled', [says(to({ ...weekly, scheduled: null }, TUE, 600), [])[0], says({ ...weekly, scheduled: null }, [])[0]],
    ['The next one waits in To be scheduled, 30 minutes.', 'The later ones wait in To be scheduled, 30 minutes.']);
  eq('says: nothing when there is no next one', [says(moved, [['hasRepeat', false]]), says(moved, [['rUntil', TUE]]), says({ ...moved, doneAt: 5 }, [])], [['', ''], ['', ''], ['', '']]);
  eq('full form: a task that does not repeat has no such choice', form(task({ scheduled: { date: TUE, start: 600 } }), [])[0], undefined);
  dlg.remove();
}

// Encryption
const throws = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

// Money: amounts and dates as bank files write them
eq('money plain', parseMoney('42.10'), 4210);
eq('money with dollar sign and comma', parseMoney('$1,234.56'), 123456);
eq('money negative', parseMoney('-12.34'), -1234);
eq('money in parentheses', parseMoney('(12.34)'), -1234);
eq('money trailing minus', parseMoney('12.34-'), -1234);
eq('money true minus sign', parseMoney('−12.34'), -1234);
eq('money DR and CR', [parseMoney('5.00 DR'), parseMoney('5.00 CR')], [-500, 500]);
eq('money one decimal', parseMoney('7.5'), 750);
eq('money not a number', [parseMoney('abc'), parseMoney(''), parseMoney('1.2.3')], [null, null, null]);
eq('money rounding', parseMoney('0.1'), 10);
eq('fmtMoney', [fmtMoney(123456), fmtMoney(-1234), fmtMoney(0)], ['$1,234.56', '−$12.34', '$0.00']);
eq('fmtSigned', [fmtSigned(60000), fmtSigned(-4210)], ['+$600.00', '−$42.10']);
eq('date ISO', parseDate('2026-12-08'), '2026-12-08');
eq('date US', parseDate('12/08/2026'), '2026-12-08');
eq('date US short', parseDate('12/8/26'), '2026-12-08');
eq('date day first when it must be', parseDate('25/12/2026'), '2026-12-25');
eq('date OFX', parseDate('20261208120000.000[-5:EST]'), '2026-12-08');
eq('date with month name', [parseDate('Dec 8, 2026'), parseDate('8 Dec 2026'), parseDate('December 8 2026')], ['2026-12-08', '2026-12-08', '2026-12-08']);
eq('date with time after it', parseDate('12/08/2026 10:30 AM'), '2026-12-08');
eq('date not real', [parseDate('02/30/2026'), parseDate('13/13/2026'), parseDate('soon')], [null, null, null]);

// Money: CSV files
const csvA = '﻿Account: Checking ****1234\r\nExported 12/09/2026\r\n\r\n"Posting Date","Description","Amount","Balance"\r\n'
  + '12/08/2026,"GROCERY MARKET, RIVERTON",-42.10,"1,570.00"\r\n12/08/2026,COFFEE,-5.00,"1,612.10"\r\n'
  + '12/07/2026,PAYROLL,600.00,"1,617.10"\r\nnot a date,odd,1.00,\r\n';
const rowsA = readCsv(csvA);
eq('csv skips the lines above the header', findHeader(rowsA), 2);
eq('csv keeps commas inside quotes', rowsA[3][1], 'GROCERY MARKET, RIVERTON');
const mapA = guessColumns(rowsA[2]);
eq('csv guesses columns', [mapA.date, mapA.desc, mapA.amount, mapA.balance, mapA.mode], [0, 1, 2, 3, 'amount']);
const readA = csvItems(rowsA, 3, mapA);
eq('csv items', readA.items.map((i) => [i.date, i.amount, i.description]), [
  ['2026-12-08', -4210, 'GROCERY MARKET, RIVERTON'], ['2026-12-08', -500, 'COFFEE'], ['2026-12-07', 60000, 'PAYROLL']]);
eq('csv counts rows it can\'t read', readA.problems, [7]);
eq('csv balance, newest first', csvBalance(readA.items), { amount: 157000, asOf: '2026-12-08' });
eq('csv balance, oldest first', csvBalance([...readA.items].reverse()), { amount: 157000, asOf: '2026-12-08' });
eq('csv date span', dateSpan(readA.items), { from: '2026-12-07', to: '2026-12-08' });
const csvB = 'Date;Transaction;Debit Amount;Credit Amount\n2026-12-01;Rent;850,00;\n2026-12-02;Refund;;12.50\n';
const rowsB = readCsv(csvB.replace('850,00', '850.00'));
const mapB = guessColumns(rowsB[0]);
eq('csv separated by semicolons', rowsB[1], ['2026-12-01', 'Rent', '850.00', '']);
eq('csv money out and in columns', [mapB.mode, mapB.out, mapB.in, mapB.amount], ['split', 2, 3, -1]);
eq('csv split amounts', csvItems(rowsB, 1, mapB).items.map((i) => i.amount), [-85000, 1250]);
eq('csv card file with purchases positive', csvItems(rowsB, 1, { ...mapB, flip: true }).items.map((i) => i.amount), [85000, -1250]);
eq('csv with no header', findHeader(readCsv('12/01/2026,Thing,-3.00\n')), -1);
eq('csv with no header, guessed from the data', (({ date, desc, amount }) => [date, desc, amount])(guessFromRows(readCsv('Thing,12/01/2026,-3.00,123\n'))), [1, 0, 2]);

// Money: OFX and QFX files (older SGML style, with unclosed tags)
const ofx = `OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>123<ACCTID>987654321<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261201<DTEND>20261208
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261208120000.000[-5:EST]<TRNAMT>-42.10<FITID>A1<NAME>GROCERY MARKET<MEMO>POS PURCHASE</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261207<TRNAMT>600.00<FITID>A2<NAME>PAYROLL &amp; CO</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>1570.00<DTASOF>20261208</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
eq('ofx is recognized', [isOfx(ofx), isOfx(csvA)], [true, false]);
const ofxSt = readOfx(ofx);
eq('ofx one account', [ofxSt.length, ofxSt[0].account, ofxSt[0].card, ofxSt[0].kind], [1, '987654321', false, 'checking']);
eq('ofx items', ofxSt[0].items.map((i) => [i.date, i.amount, i.description, i.fitid]), [
  ['2026-12-08', -4210, 'GROCERY MARKET POS PURCHASE', 'A1'], ['2026-12-07', 60000, 'PAYROLL & CO', 'A2']]);
eq('ofx balance', ofxSt[0].balance, { amount: 157000, asOf: '2026-12-08' });
eq('ofx card statement', readOfx('<OFX><CCSTMTRS><CCACCTFROM><ACCTID>4111</CCACCTFROM><STMTTRN><DTPOSTED>20261201<TRNAMT>-9.99<FITID>C1<NAME>Stream</STMTTRN></CCSTMTRS></OFX>')
  .map((s) => [s.card, s.kind, s.account, s.items.length]), [[true, 'card', '4111', 1]]);

// Money: what's new in a download that overlaps an earlier one
const it = (date, amount, description, fitid) => ({ date, amount, description, fitid });
eq('ids tell twin purchases apart', idTexts('acc', [it('2026-12-08', -500, 'Coffee'), it('2026-12-08', -500, 'COFFEE')], 'csv'),
  ['acc|2026-12-08|-500|coffee|1', 'acc|2026-12-08|-500|coffee|2']);
eq('ofx ids use the bank\'s id', idTexts('acc', [it('2026-12-08', -500, 'Coffee', 'F9')], 'ofx'), ['acc|ofx|F9']);
const first = [it('2026-12-07', 60000, 'Pay'), it('2026-12-08', -500, 'Coffee')];
const firstIds = ['i1', 'i2'];
const had = first.map((x, i) => ({ ...x, id: firstIds[i] }));
eq('import everything into an empty account', planImport(first, firstIds, []).add.length, 2);
const second = [it('2026-12-08', -500, 'Coffee'), it('2026-12-08', -500, 'Coffee'), it('2026-12-09', -900, 'Gas')];
eq('overlapping download adds only what\'s new', (() => {
  const p = planImport(second, ['i2', 'i3', 'i4'], had);
  return [p.add.map((x) => x.id), p.already];
})(), [['i3', 'i4'], 1]);
eq('a deleted transaction stays deleted', planImport(first, firstIds, [{ ...had[1], deleted: true }]).add.map((x) => x.id), ['i1']);
eq('the same purchase from another kind of file', (() => {
  const p = planImport([it('2026-12-08', -500, 'POS COFFEE', 'X1')], ['o1'], had);
  return [p.add.length, p.already];
})(), [0, 1]);

// Budget: what descriptions are matched on, and learning from what you sort
eq('sort key drops store numbers and card words', sortKey('POS PURCHASE GROCERY MARKET #123 RIVERTON IL'), 'grocery market riverton il');
eq('sort key keeps a one-word name', [sortKey('NETFLIX.COM'), sortKey('Trader Joe\'s #552'), sortKey('#1234')], ['netflix com', 'trader joes', '']);
const rule = (key, categoryId, updatedAt = 1) => ({ id: key, key, categoryId, updatedAt });
const rules = [rule('grocery market riverton il', 'g'), rule('transfer from pocket', TRANSFER), rule('netflix', 's'),
  rule('paypal inst xfer netflix', 's'), rule('paypal inst xfer spotify', 'f')];
const ruleFor = (d) => bestRule(rules, sortKey(d))?.categoryId ?? null;
eq('rule fits the same store in another town', ruleFor('GROCERY MARKET #77 FAIRVIEW IL'), 'g');
eq('rule needs more than one shared word', [ruleFor('TRANSFER TO SAVINGS'), ruleFor('GROCERY STORE')], [null, null]);
eq('one-word rule fits a longer name', ruleFor('NETFLIX.COM 866-579'), 's');
eq('the closest rule wins', [ruleFor('PAYPAL INST XFER SPOTIFY'), ruleFor('PAYPAL INST XFER NETFLIX')], ['f', 's']);
eq('newer of two equal rules wins', bestRule([rule('a b', 'old', 1), rule('a b', 'new', 2)], 'a b').categoryId, 'new');

// Budget: categories and amounts
const startList = moneyCategories([]);
eq('suggested categories', [startList.length, startList[0].id, startList[1].id, startList.filter((c) => c.kind === 'spend').length], [13, INCOME, TRANSFER, 10]);
const changedList = moneyCategories([
  { id: 'mc-4', name: 'Food', kind: 'spend', order: 3, budgets: { '2026-12': 40000 } },
  { id: 'mc-10', deleted: true, name: 'Fun', kind: 'spend', order: 9 },
  { id: INCOME, deleted: true, name: 'Pay', kind: 'income', order: 0 },
  { id: 'x1', name: 'Side job', kind: 'income', order: 20, budgets: {} },
]);
eq('renamed, deleted and added categories', [changedList.find((c) => c.id === 'mc-4').name, changedList.some((c) => c.id === 'mc-10'), changedList[0].name, changedList.at(-1).name], ['Food', false, 'Pay', 'Side job']);
const food = { budgets: { '2026-11': 40000, '2026-12': 45000, '2027-02': null } };
eq('budget applies from its month on', ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map((m) => budgetFor(food, m)), [null, 40000, 45000, 45000, null]);

// Budget: transfers between your own accounts
const accts = [
  { id: 'chk', name: 'Main Checking', kind: 'checking', lastImportAt: 1 },
  { id: 'sav', name: 'Other Savings', kind: 'savings', lastImportAt: 1 },
  { id: 'crd', name: 'Visa', kind: 'card', lastImportAt: 1 },
  { id: 'pk', name: 'Pocket', kind: 'other', lastImportAt: null },
];
eq('reads like a transfer', [looksLikeTransfer('ONLINE TRANSFER TO SAV'), looksLikeTransfer('PAYMENT THANK YOU'), looksLikeTransfer('COFFEE CART')], [true, true, false]);
eq('guesses the other account from its name', [guessOtherAccount('TRANSFER FROM POCKET', accts, 'chk'), guessOtherAccount('TRANSFER TO SAVINGS', accts, 'chk')], ['pk', null]);
const tx = (id, accountId, date, amount, description, more = {}) => ({ id, accountId, date, amount, description, categoryId: null, sortedBy: null, ...more });
const cats0 = moneyCategories([]);
const run = (txns, rs = []) => autoSort(txns, rs, cats0, accts);
const byId = (r) => Object.fromEntries(r.changed.map((t) => [t.id, [t.categoryId, t.sortedBy, t.pairId || null]]));
eq('rules sort, your own picks stay', byId(run([tx('a', 'chk', '2026-12-08', -500, 'NETFLIX.COM'), tx('b', 'chk', '2026-12-08', -500, 'NETFLIX.COM', { categoryId: 'mc-10', sortedBy: 'hand' })], [rule('netflix', 'mc-8')])),
  { a: ['mc-8', 'rule', null] });
eq('a deleted rule unsorts what it sorted', byId(run([tx('a', 'chk', '2026-12-08', -500, 'NETFLIX', { categoryId: 'mc-8', sortedBy: 'rule' })], [{ ...rule('netflix', 'mc-8'), deleted: true }])), { a: [null, null, null] });
eq('pairs a transfer to savings', byId(run([tx('o', 'chk', '2026-12-01', -10000, 'ONLINE TRANSFER TO SAV'), tx('i', 'sav', '2026-12-02', 10000, 'DEPOSIT FROM CHK')])),
  { o: [TRANSFER, 'pair', 'i'], i: [TRANSFER, 'pair', 'o'] });
eq('pairs a card payment', Object.keys(byId(run([tx('p', 'chk', '2026-12-03', -30000, 'VISA ONLINE PMT'), tx('q', 'crd', '2026-12-04', 30000, 'THANK YOU')]))).sort(), ['p', 'q']);
eq('no pair when nothing says transfer', byId(run([tx('o', 'chk', '2026-12-01', -5000, 'COFFEE CART'), tx('i', 'sav', '2026-12-01', 5000, 'REFUND')])), {});
eq('no pair more than four days apart', byId(run([tx('o', 'chk', '2026-12-01', -10000, 'TRANSFER TO SAV'), tx('i', 'sav', '2026-12-06', 10000, 'TRANSFER FROM CHK')])), {});
eq('something you sorted as a bill isn\'t paired', byId(run([tx('o', 'chk', '2026-12-01', -8000, 'VERIZON PAYMENT', { categoryId: 'mc-7', sortedBy: 'hand' }), tx('i', 'crd', '2026-12-01', 8000, 'PAYMENT THANK YOU')])), {});
const pkRules = [{ ...rule('transfer from pocket', TRANSFER), otherAccountId: 'pk' }];
const pkRun = run([tx('t', 'chk', '2026-12-05', 60000, 'TRANSFER FROM POCKET')], pkRules);
eq('adds Pocket\'s side of a transfer', [byId(pkRun), pkRun.add.map((x) => [x.forId, x.record.accountId, x.record.amount, x.record.description, x.record.source])],
  [{ t: [TRANSFER, 'rule', null] }, [['t', 'pk', -60000, 'Transfer to Main Checking', 'auto']]]);
const pkTyped = run([tx('t', 'chk', '2026-12-05', 60000, 'TRANSFER FROM POCKET'), tx('h', 'pk', '2026-12-04', -60000, 'To Main', { categoryId: TRANSFER, sortedBy: 'hand' })], pkRules);
eq('pairs with one you typed instead of adding another', [pkTyped.add.length, byId(pkTyped).t, byId(pkTyped).h], [0, [TRANSFER, 'pair', 'h'], [TRANSFER, 'hand', 't']]);
eq('a pair you undid stays undone', run([tx('o', 'chk', '2026-12-01', -10000, 'TRANSFER TO SAV', { noPair: true }), tx('i', 'sav', '2026-12-01', 10000, 'TRANSFER FROM CHK', { noPair: true })]).changed.length, 0);

// Budget: a month's sums and balances
const monthTx = [
  tx('1', 'pk', '2026-12-04', 60000, 'Pay', { categoryId: INCOME }),
  tx('2', 'chk', '2026-12-05', 60000, 'TRANSFER FROM POCKET', { categoryId: TRANSFER }),
  tx('3', 'chk', '2026-12-08', -4210, 'GROCERY MARKET', { categoryId: 'mc-4' }),
  tx('4', 'chk', '2026-12-09', 1000, 'GROCERY REFUND', { categoryId: 'mc-4' }),
  tx('5', 'chk', '2026-12-09', -500, 'COFFEE CART'),
  tx('6', 'chk', '2026-11-30', -9999, 'LAST MONTH', { categoryId: 'mc-4' }),
  tx('7', 'chk', '2026-12-10', -800, 'GONE', { categoryId: 'mc-4', deleted: true }),
  tx('8', 'chk', '2026-12-10', -300, 'OLD CATEGORY', { categoryId: 'deleted-cat' }),
];
const dec = monthSummary(monthTx, cats0, '2026-12');
eq('month sums', [dec.income, dec.spent, dec.byCat['mc-4'], dec.unsorted, dec.unsortedOut], [60000, 3210, 3210, 2, 800]);
const chkBal = { id: 'chk', balance: { amount: 100000, asOf: '2026-12-08', by: 'file', setAt: 5 } };
eq('balance adds what came after it', currentBalance(chkBal, monthTx), { amount: 100000 + 1000 - 500 - 300, asOf: '2026-12-10' });
const pkBal = { id: 'pk', balance: { amount: 8000, asOf: '2026-12-04', by: 'hand', setAt: 100 } };
eq('a typed balance counts same-day ones added after it', [
  currentBalance(pkBal, [tx('x', 'pk', '2026-12-04', 1000, 'pay', { createdAt: 200 })]).amount,
  currentBalance(pkBal, [tx('x', 'pk', '2026-12-04', 1000, 'pay', { createdAt: 50 })]).amount], [9000, 8000]);
eq('suggested ids say nothing', STARTERS.every((c) => /^mc-\d+$/.test(c.id)), true);

// Bills: matching payments and due dates
eq('bill key leaves out month names', billKey('VERIZON WIRELESS PAYMENT DEC 2026'), 'verizon wireless payment');
eq('a payment matches when it starts with all the bill\'s words', [
  keyMatches('verizon', 'VERIZON WIRELESS #123'), keyMatches('paypal inst xfer netflix', 'PAYPAL INST XFER SPOTIFY'),
  keyMatches('', 'VERIZON'), keyMatches('verizon wireless', 'VERIZON')], [true, false, false, false]);
const bill = (over = {}) => ({ id: 'b1', kind: 'bill', name: 'Phone', amount: 4500, varies: false, repeat: { unit: 'month', every: 1 }, from: '2026-10-15', key: 'verizon', ...over });
eq('bill on the 31st lands on shorter months\' last day', billDates(bill({ from: '2026-10-31' }), '2026-11-01', '2026-12-31'), ['2026-11-30', '2026-12-31']);
const phoneTx = [tx('p1', 'chk', '2026-10-15', -4500, 'VERIZON WIRELESS'), tx('p2', 'chk', '2026-11-14', -4600, 'VERIZON WIRELESS')];
const cyc = billCycle(bill(), phoneTx, new Set(), '2026-12-09');
eq('paid a day early counts for that due date', [cyc.occ.map((o) => [o.date, o.paid?.id ?? null]), cyc.next, cyc.late],
  [[['2026-11-15', 'p2'], ['2026-12-15', null], ['2027-01-15', null]], '2026-12-15', false]);
eq('paid early, the next one is a month on', billCycle(bill({ from: '2026-12-11' }), [tx('p5', 'chk', '2026-12-08', -4500, 'VERIZON')], new Set(), '2026-12-09').next, '2027-01-11');
eq('a payment far off the amount doesn\'t count, unless it varies', [
  billCycle(bill(), [...phoneTx, tx('p3', 'chk', '2026-12-14', -9000, 'VERIZON')], new Set(), '2026-12-16').next,
  billCycle(bill({ varies: true }), [...phoneTx, tx('p3', 'chk', '2026-12-14', -9000, 'VERIZON')], new Set(), '2026-12-16').next], ['2026-12-15', '2027-01-15']);
eq('not seen paid after its date', billCycle(bill(), phoneTx, new Set(), '2026-12-20').late, true);
eq('checked off by hand counts as paid', billCycle(bill(), phoneTx, new Set(['2026-12-15']), '2026-12-20').next, '2027-01-15');
eq('an unpaid one is let go a period after', billCycle(bill(), [], new Set(), '2027-02-20').occ[0].date, '2027-01-15');

// Bills: spotting them
const monthly = (id, desc, amounts, dates, more = {}) => dates.map((d, i) => tx(`${id}${i}`, 'chk', d, -amounts[i % amounts.length], desc, more));
const spotTx = [
  ...monthly('n', 'NETFLIX.COM 866-579', [1599], ['2026-09-12', '2026-10-12', '2026-11-12']),
  ...monthly('g', 'GROCERY MARKET #123', [4200, 3800], ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-12-01']),
  ...monthly('s', 'TRANSFER TO SAVINGS', [10000], ['2026-10-01', '2026-11-01', '2026-12-01'], { categoryId: TRANSFER }),
  ...monthly('o', 'OLD GYM', [3000], ['2026-07-01', '2026-08-01', '2026-09-01']),
  ...monthly('w', 'HOBBY SHOP', [1000, 5000], ['2026-10-03', '2026-11-03']),
  ...monthly('p', 'CITY POWER', [8000, 9500, 11000], ['2026-09-20', '2026-10-20', '2026-11-19']),
];
const spotted = findBills(spotTx, accts, [], '2026-12-09');
eq('spots monthly charges, not groceries, transfers, old ones or wild amounts', spotted.map((s) => [s.name, s.amount, s.varies, s.next]),
  [['City Power', 11000, true, '2026-12-19'], ['Netflix', 1599, false, '2026-12-12']]);
eq('leaves out what\'s a bill already and what you said isn\'t', findBills(spotTx, accts,
  [{ kind: 'bill', key: 'netflix' }, { kind: 'notBill', key: 'city power' }], '2026-12-09').length, 0);

// Planned expenses and savings goals
const reg = { kind: 'planned', amount: 12000, date: '2027-12-15', from: '2026-12' };
eq('planned: set aside each month until the month it\'s due', [plannedMonths(reg), plannedFor(reg, '2026-12'), plannedFor(reg, '2027-11'), plannedFor(reg, '2027-12')], [12, 1000, 1000, 0]);
eq('planned: due the month you plan it, all of it then', plannedFor({ ...reg, date: '2026-12-20' }, '2026-12'), 12000);
eq('planned: paid, nothing more to set aside', plannedFor({ ...reg, doneAt: 1 }, '2026-12'), 0);
const g = (id, accountId, share = null) => ({ id, kind: 'goal', accountId, share, target: 100000 });
const sh = (list) => [...goalShares(list).entries()].map(([k, v]) => [k, Math.round(v * 100)]);
eq('goals sharing an account split it', [sh([g('a', 'sav'), g('b', 'sav'), g('c', 'other')]), sh([g('a', 'sav', 70), g('b', 'sav')]), sh([g('a', 'sav', 80), g('b', 'sav', 40)])],
  [[['a', 50], ['b', 50], ['c', 100]], [['a', 70], ['b', 30]], [['a', 67], ['b', 33]]]);
eq('goal saved from the balance, never below nothing', [goalSaved(50000, 0.5), goalSaved(-2000, 1), goalSaved(null, 1)], [25000, 0, null]);
eq('goal: a month\'s share to reach it by its date', [goalMonthly({ target: 100000, by: '2027-05-31' }, 40000, '2026-12-09'),
  goalMonthly({ target: 100000, by: '2027-05-31' }, 100000, '2026-12-09'), goalMonthly({ target: 100000, by: null }, 0, '2026-12-09')], [10000, 0, null]);

// Reminders
const remind = (plans, txns, tasks, today) => {
  const r = reminders(plans, txns, tasks, today);
  return [r.want.map((w) => [w.key, w.title, w.due]), r.paid.map((p) => p.key)];
};
eq('no reminder until a few days before', remind([bill()], phoneTx, [], '2026-12-09')[0], []);
eq('reminder three days before', remind([bill()], phoneTx, [], '2026-12-12')[0], [['bill|b1|2026-12-15', 'Pay Phone', '2026-12-15']]);
eq('a payment in the bank file means no reminder', remind([bill()], [...phoneTx, tx('p4', 'chk', '2026-12-11', -4500, 'VERIZON')], [], '2026-12-12'),
  [[], ['bill|b1|2026-11-15', 'bill|b1|2026-12-15']]);
const car = { id: 'c1', kind: 'planned', name: 'Car registration', amount: 9000, date: '2026-12-11', from: '2026-11', doneAt: null };
eq('planned expense reminded, and paid once its task is checked off', [
  remind([car], [], [], '2026-12-09')[0], remind([car], [], [task({ reminderKey: 'plan|c1', doneAt: 5 })], '2026-12-09')],
  [[['plan|c1', 'Pay Car registration', '2026-12-11']], [[], ['plan|c1']]]);
eq('set aside this month adds planned and goals', setAsideTotal([reg, { ...g('a', 'sav'), by: '2027-05-31' }], () => 40000, '2026-12-09'), 1000 + 10000);

// Account numbers in descriptions
eq('long numbers keep only their last 4', [
  maskNumbers('ONLINE TRANSFER TO CHK 1234567890'), maskNumbers('CARD 4111 1111 1111 1234 PURCHASE'), maskNumbers('REF 12-3456-789'),
  maskNumbers('NETFLIX.COM 12/05'), maskNumbers('STORE #04512 RIVERTON IL'), maskNumbers('AMAZON MKTPL*X12345'),
], ['ONLINE TRANSFER TO CHK …7890', 'CARD …1234 PURCHASE', 'REF …6789', 'NETFLIX.COM 12/05', 'STORE #04512 RIVERTON IL', 'AMAZON MKTPL*X12345']);
eq('imported descriptions are masked', [
  csvItems(readCsv('Date,Description,Amount\n12/01/2026,XFER TO SAV 0098765432,-50.00\n'), 1, { date: 0, desc: 1, amount: 2, balance: -1 }).items[0]?.description,
  readOfx('<OFX><STMTRS><STMTTRN><DTPOSTED>20261201<TRNAMT>-5.00<NAME>ACH 123456789012<MEMO>Payment</STMTTRN></STMTRS></OFX>')[0].items[0].description,
], ['XFER TO SAV …5432', 'ACH …9012 Payment']);

// Easy passphrases
const weak = ['aaaaaaaaaaaa', 'abababababab', 'password1234', 'Password!2024', 'qwertyuiop12', 'abcdefghijkl', '123456789012',
  '2000-01-23 4567', 'letmein letmein', 'bearings2026!', 'P@ssw0rd1234', 'Summer2026!!', 'Charlie12345', 'M1ch@el99!!!',
  'iloveyou2much', 'letmeinplease', 'ilovebearings', 'mypassword2026'];
const strong = ['correct horse battery staple', 'maple kettle orbit 42', 'mydogspot2024', 'Tuesday rain on tin roofs', 'k7Qm2xPa4Rzz', 'glove winterberry 8', 'test drive a tractor'];
eq('easy passphrases are turned away', weak.filter((p) => !cx.weakPassphrase(p)), []);
eq('passphrases in other alphabets are judged fairly', ['зелёный чайник 47 облаков', 'мой кот любит pizza каждый день', '我爱我家的猫咪和狗狗呀12', 'crème brûlée à volonté 9', '电脑 桌子 苹果 河流 窗户 月亮', '바다 나무 구름 사과 의자 하늘', '猫 机 林檎 川 窓 月 電車 雨傘', 'नदी पेड़ कुर्सी चाँद सेब दीवार'].map((p) => cx.weakPassphrase(p)), Array(8).fill(''));
eq('a passphrase without letters can be fine', cx.weakPassphrase('83#19!27$55@06'), '');
eq('one word with numbers is easy in them too', ['爱你1314520520', '사랑 2024 2025!', 'зелёный12345', 'pässword12345', 'P@ssw0rd12345'].map((p) => !!cx.weakPassphrase(p)), Array(5).fill(true));
eq('good passphrases are fine', strong.filter((p) => cx.weakPassphrase(p)), []);

// Cash
eq('ATM withdrawals and cash deposits', [
  cashMove('ATM WITHDRAWAL 1234 MAIN ST', -20000), cashMove('ATM FEE', -300), cashMove('CASH DEPOSIT BRANCH', 45000),
  cashMove('DEPOSIT AT BRANCH 12', 30000), cashMove('MOBILE CHECK DEPOSIT', 30000), cashMove('ATM DEPOSIT', 10000),
  cashMove('PAYROLL DIRECT DEPOSIT', 150000), cashMove('COFFEE CART', -600), cashMove('VISA CASH ADVANCE', -10000),
], ['out', null, 'in', 'in', null, 'in', null, null, 'out']);
const cashAccts = [...accts, { id: 'cash', name: 'Cash', kind: 'cash', lastImportAt: null, createdAt: 5 }];
const atm = autoSort([tx('w1', 'chk', '2026-12-05', -20000, 'ATM WITHDRAWAL MAIN ST'), tx('d1', 'chk', '2026-12-06', 45000, 'CASH DEPOSIT BRANCH')], [], cats0, cashAccts);
eq('an ATM withdrawal moves money into cash, a deposit out of it', [
  atm.changed.map((t) => [t.id, t.categoryId, t.otherAccountId]), atm.add.map((a) => [a.forId, a.record.accountId, a.record.amount, a.record.description]),
], [[['w1', TRANSFER, 'cash'], ['d1', TRANSFER, 'cash']], [['w1', 'cash', 20000, 'Taken out of Main Checking'], ['d1', 'cash', -45000, 'Deposited to Main Checking']]]);
eq('without a cash account they stay unsorted', autoSort([tx('w1', 'chk', '2026-12-05', -20000, 'ATM WITHDRAWAL')], [], cats0, accts).changed.length, 0);
const cashAcct = { id: 'cash', kind: 'cash', balance: { amount: 30000, asOf: '2026-12-01', by: 'hand', setAt: 1 } };
const cashTx = [tx('c1', 'cash', '2026-12-03', 8000, 'Tips', { categoryId: TIPS }), tx('c2', 'cash', '2026-12-05', 20000, 'Transfer from Main Checking')];
eq('counting: spent, more, and the same', [countResult(cashAcct, cashTx, 50000), countResult(cashAcct, cashTx, 60000), countResult(cashAcct, cashTx, 58000)],
  [{ expected: 58000, diff: -8000 }, { expected: 58000, diff: 2000 }, { expected: 58000, diff: 0 }]);
const workCats = [{ id: 'cw', name: 'Work' }, { id: 'ch', name: 'Home' }];
const shifts = [
  { id: 'sh', title: 'Work', categoryId: 'cw', repeat: { unit: 'week', every: 1, days: [1, 2, 3, 4, 5] }, startDate: '2026-11-02', start: 840, end: 1320 },
  { id: 'gym', title: 'Gym', categoryId: 'ch', date: '2026-12-09', start: 360, end: 420 },
];
const askIn = (txns = [], plans = []) => ({ events: shifts, categories: workCats, txns, plans });
eq('asks for tips after shifts that ended, until answered', [
  tipsToAsk(askIn(), '2026-12-09', 900).map((a) => a.key),
  tipsToAsk(askIn(), '2026-12-09', 1330).map((a) => a.key),
  tipsToAsk(askIn([tx('t', 'cash', '2026-12-08', 5000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-08' })], [{ kind: 'noTips', key: 'sh|2026-12-09' }]), '2026-12-09', 1330).length,
  tipsToAsk({ ...askIn(), categories: [{ id: 'cw', name: 'Job' }] }, '2026-12-09', 1330).length,
], [['sh|2026-12-08'], ['sh|2026-12-08', 'sh|2026-12-09'], 0, 0]);
eq('days away: asks about shifts up to a week back, not before tips were set up', [
  tipsToAsk(askIn(), '2026-12-09', 900, '2026-11-01').map((a) => a.key),
  tipsToAsk(askIn(), '2026-12-09', 900, '2026-12-07').map((a) => a.key),
], [['sh|2026-12-03', 'sh|2026-12-04', 'sh|2026-12-07', 'sh|2026-12-08'], ['sh|2026-12-07', 'sh|2026-12-08']]);
eq("a week's tips start Monday, like the calendar", tipsSummary([
  tx('s', 'cash', '2026-12-13', 2000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-13' }),
  tx('m', 'cash', '2026-12-14', 3000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-14' }),
], '2026-12-14').week, 3000);
eq('tips this week and month, per shift', tipsSummary([
  tx('a', 'cash', '2026-12-01', 6000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-01' }),
  tx('b', 'cash', '2026-12-07', 4000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-07' }),
  tx('c', 'cash', '2026-12-08', 5000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-08' }),
  tx('d', 'cash', '2026-12-08', 1000, 'Tips', { categoryId: TIPS }),
  tx('e', 'cash', '2026-11-28', 9000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-11-28' }),
], '2026-12-09'), { week: 10000, month: 16000, shifts: 3, perShift: 5000 });
eq('tips can go to cash or an account kept by hand', tipAccounts([
  { id: 'pk', name: 'Pocket', kind: 'checking', lastImportAt: null, createdAt: 3 },
  { id: 'ob', name: 'Old Bank', kind: 'checking', lastImportAt: 5, fileKeys: ['k'], createdAt: 1 },
  { id: 'cash', name: 'Cash', kind: 'cash', createdAt: 2 },
  { id: 'loan', name: 'Loan', kind: 'loan', lastImportAt: null },
  { id: 'old', name: 'Old', kind: 'other', deleted: true },
]).map((a) => a.id), ['cash', 'pk']);
eq('two places for one shift count as one shift', tipsSummary([
  tx('a', 'cash', '2026-12-09', 3000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-09' }),
  tx('b', 'pk', '2026-12-09', 4500, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-09' }),
], '2026-12-10').perShift, 7500);
eq('cash spending and tips are suggested categories', [CASH_SPENT, TIPS].map((id) => moneyCategories([]).find((c) => c.id === id)?.kind), ['spend', 'income']);

// Planned expenses: weekly, and taking from one
const wk = { kind: 'planned', amount: 10000, weekly: 2500, start: '2026-12-28', date: '2027-01-18', from: '2026-12' };
eq('weekly: set aside week by week, ready on the last week', [plannedFor(wk, '2026-12'), plannedFor(wk, '2027-01'), plannedHeld(wk, '2026-12'), weeklyReady('2026-12-28', 10000, 2500)],
  [2500, 7500, 2500, '2027-01-18']);
const took = { ...reg, date: '2027-03-15', taken: 3000, takenIn: '2026-12' };
eq('taken from a planned expense is made up over the months after', [plannedFor(took, '2027-01'), plannedHeld(took, '2026-12'), plannedHeld(took, '2027-02'), monthsAfter(took, '2026-12'), monthsAfter(took, '2027-02')],
  [5500, 1000, 12000, 2, 0]);

// Can I afford it?
const aAccts = [
  { id: 'chk', name: 'Main Checking', kind: 'checking', lastImportAt: 1, balance: { amount: 100000, asOf: '2026-12-09', by: 'file', setAt: 1 } },
  { id: 'crd', name: 'Visa', kind: 'card', lastImportAt: 1, balance: { amount: -20000, asOf: '2026-12-09', by: 'file', setAt: 1 } },
  { id: 'sav', name: 'Savings', kind: 'savings', lastImportAt: 1, balance: { amount: 50000, asOf: '2026-12-09', by: 'file', setAt: 1 } },
];
const aTx = [
  tx('a1', 'chk', '2026-11-03', 165000, 'PAYROLL ACME'), tx('a2', 'chk', '2026-11-17', 165000, 'PAYROLL ACME'), tx('a3', 'chk', '2026-12-03', 165000, 'PAYROLL ACME'),
  tx('a4', 'chk', '2026-12-05', -6000, 'TARGET', { categoryId: 'mc-9' }),
  tx('a5', 'chk', '2026-12-01', -95000, 'APARTMENT RENT', { categoryId: 'mc-3' }), tx('a6', 'chk', '2026-11-15', -5000, 'VERIZON'),
];
const aPlans = [
  { id: 'r', kind: 'bill', name: 'Rent', amount: 95000, varies: false, repeat: { unit: 'month', every: 1 }, from: '2026-12-01', key: 'apartment' },
  { id: 'v', kind: 'bill', name: 'Phone', amount: 5000, varies: false, repeat: { unit: 'month', every: 1 }, from: '2026-11-15', key: 'verizon' },
  { id: 'p', kind: 'planned', name: 'Car registration', amount: 12000, date: '2027-03-15', from: '2026-12', doneAt: null },
  { id: 'g', kind: 'goal', name: 'Emergency', target: 100000, accountId: 'sav', share: null, by: '2027-05-31' },
];
const aCats = moneyCategories([{ id: 'mc-9', budgets: { '2026-12': 10000 } }, { id: 'mc-10', budgets: { '2026-12': 5000 } }]);
const aData = { accounts: aAccts, txns: aTx, plans: aPlans, cats: aCats, tasks: [] };
const pic = moneyPicture(aData, '2026-12-09');
eq('to spare: everyday balances less bills due, planned and goals', [pic.balance, pic.billsDue, pic.planned, pic.toGoals, pic.spare], [80000, 5000, 4000, 8334, 62666]);
eq('left to spend is the smaller of budgets left and to spare', [pic.catLeft.get('mc-9'), pic.budgetLeft, pic.leftToSpend, pic.dueThisWeek], [4000, 9000, 9000, 1]);
const shop = aCats.find((c) => c.id === 'mc-9');
const other = aCats.find((c) => c.id === 'mc-11');
eq('fits, short on budget, short on both', [checkPurchase(pic, shop, 3000), checkPurchase(pic, shop, 7000).short, [checkPurchase(pic, shop, 70000).catShort, checkPurchase(pic, shop, 70000).cashShort]],
  [{ fits: true, left: 4000, catShort: 0, cashShort: 0, short: 0 }, 3000, [66000, 7334]]);
const pays = findPay(aTx, aAccts, '2026-12-09');
eq('pay every two weeks is found', pays.map((p) => [p.key, p.amount, p.days, p.last]), [['payroll acme', 165000, 14, '2026-12-03']]);
eq('fits when: the budget starts over, the next payday, or not by waiting', [
  fitsOn(pic, aData, shop, 7000, pays), fitsOn(pic, aData, other, 70000, pays), fitsOn(pic, aData, other, 70000, []), fitsOn(pic, aData, shop, 70000, pays)],
  ['2027-01-01', '2026-12-17', null, null]);
const withCash = moneyPicture({ ...aData, accounts: [...aAccts, { id: 'cash', name: 'Cash', kind: 'cash', lastImportAt: null, balance: { amount: 64000, asOf: '2026-12-09', by: 'hand', setAt: 1 } }] }, '2026-12-09');
eq('cash is its own number, not part of what is to spare', [withCash.cash, withCash.spare, pic.cash], [64000, pic.spare, null]);
const loanAcct = { id: 'ln', name: 'Car loan', kind: 'loan', lastImportAt: 1, balance: { amount: -100000, asOf: '2026-12-09', by: 'file', setAt: 1 } };
const withLoan = moneyPicture({ ...aData, accounts: [...aAccts, loanAcct] }, '2026-12-09');
eq('a loan owed is not taken from what is to spare', [withLoan.balance, withLoan.spare], [pic.balance, pic.spare]);
const loanTx = [...monthly('li', 'MONTHLY LOAN FEE', [500], ['2026-10-01', '2026-11-01', '2026-12-01'])].map((t) => ({ ...t, accountId: 'ln' }));
eq('charges inside a loan are not bills to pay', findBills(loanTx, [...accts, loanAcct], [], '2026-12-09').length, 0);
const loanPay = autoSort([tx('lp1', 'chk', '2026-11-19', -10000, 'ACME WEB 1'), tx('lp2', 'ln', '2026-11-19', 10000, 'ACME WEB')], [], cats0, [...accts, loanAcct]);
eq('a payment into a loan pairs as a transfer', loanPay.changed.map((t) => [t.id, t.categoryId, t.otherAccountId]).sort(), [['lp1', TRANSFER, 'ln'], ['lp2', TRANSFER, 'chk']]);
eq('loan from an OFX credit line', readOfx('<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>123456789<ACCTTYPE>CREDITLINE</BANKACCTFROM><BANKTRANLIST></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>')[0]?.kind, 'loan');
eq('weekly suggestion in whole $5', [suggestWeekly(7000), suggestWeekly(100), suggestWeekly(70000)], [2000, 500, 17500]);

async function cryptoChecks() {
  const bytes = cx.randomBytes(20);
  const code = cx.formatRecovery(bytes);
  eq('recovery key shape', /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(code), true);
  eq('recovery key round trip', Array.from(cx.parseRecovery(code)), Array.from(bytes));
  eq('recovery key forgives case and spaces', Array.from(cx.parseRecovery(code.toLowerCase().replace(/-/g, ' '))), Array.from(bytes));
  eq('recovery key reads O as 0 and L as 1', Array.from(cx.parseRecovery('O'.repeat(31) + 'L')), Array.from(cx.parseRecovery('0'.repeat(31) + '1')));
  eq('recovery key too short', cx.parseRecovery('ABCD-EFGH'), null);
  eq('recovery key bad letter', cx.parseRecovery('U'.repeat(32)), null);

  const key = await cx.newMasterKey();
  const other = await cx.newMasterKey();
  const rec = { id: 'a1', title: 'Pay rent' };
  const box = await cx.seal(key, 'tasks', rec);
  eq('sealed record keeps only its id in the clear', Object.keys(box).sort(), ['ct', 'id', 'iv']);
  eq('sealed record hides the title', atob(box.ct).includes('Pay rent'), false);
  eq('two seals differ', (await cx.seal(key, 'tasks', rec)).ct !== box.ct, true);
  eq('open round trip', await cx.open(key, 'tasks', box), rec);
  eq('wrong key fails', await throws(() => cx.open(other, 'tasks', box)), true);
  eq('wrong store fails', await throws(() => cx.open(key, 'events', box)), true);
  eq('swapped id fails', await throws(() => cx.open(key, 'tasks', { ...box, id: 'a2' })), true);
  eq('changed byte fails', await throws(() => cx.open(key, 'tasks', { ...box, ct: (box.ct[0] === 'A' ? 'B' : 'A') + box.ct.slice(1) })), true);

  const salt = cx.randomBytes(16);
  const wrapped = await cx.wrap(key, await cx.passphraseKey('correct horse battery', salt, 1000));
  const back = await cx.unwrap(wrapped, await cx.passphraseKey('correct horse battery', salt, 1000));
  eq('passphrase unwraps the key', await cx.open(back, 'tasks', box), rec);
  eq('wrong passphrase fails', await throws(async () => cx.unwrap(wrapped, await cx.passphraseKey('correct horse battery!', salt, 1000))), true);
  eq('passphrase forms are treated alike', await throws(async () => {
    const w = await cx.wrap(key, await cx.passphraseKey('café time', salt, 1000));
    await cx.unwrap(w, await cx.passphraseKey('café time', salt, 1000));
  }), false);

  const secret = cx.randomBytes(32);
  const byRecovery = await cx.wrap(key, await cx.secretKey(secret, 'recovery'));
  eq('recovery secret unwraps the key', await cx.open(await cx.unwrap(byRecovery, await cx.secretKey(secret, 'recovery')), 'tasks', box), rec);
  eq('same secret for another purpose fails', await throws(async () => cx.unwrap(byRecovery, await cx.secretKey(secret, 'device'))), true);

  // Every seal needs a random start of its own: two with the same one give away what's in both. With
  // 40 of them, each of the 12 places has more than one value, unless it isn't random.
  const starts = async (make) => {
    const ivs = [];
    for (let i = 0; i < 40; i++) ivs.push(cx.fromB64((await make()).iv));
    return Array.from({ length: 12 }, (_, at) => new Set(ivs.map((iv) => iv[at])).size > 1);
  };
  const random = Array(12).fill(true);
  eq('every record sealed starts at random, all of it', await starts(() => cx.seal(key, 'tasks', rec)), random);
  const boxSecret = await cx.keyBoxSecret(key);
  eq('so does every key box', await starts(() => cx.sealKeyBox(boxSecret, { a: 1 })), random);
  const kek = await cx.secretKey(secret, 'recovery');
  eq('and every wrapped key', await starts(() => cx.wrap(key, kek)), random);
}

// Sync: which copy wins
eq('merge: new record is taken', pick(null, { updatedAt: 5 }), 'take');
eq('merge: newer remote is taken', pick({ updatedAt: 5 }, { updatedAt: 6 }), 'take');
eq('merge: newer local is kept', pick({ updatedAt: 7 }, { updatedAt: 6 }), 'keep');
eq('merge: no time counts as oldest', pick({}, { updatedAt: 1 }), 'take');
eq('merge: a time years ahead does not win for good', [pick({ updatedAt: 5 }, { updatedAt: 9e15 }), pick({ updatedAt: 9e15 }, { updatedAt: 5 }), pick({ updatedAt: 5 }, { updatedAt: '1e99' })], ['keep', 'take', 'keep']);
eq('merge: a change always counts after the copy it replaces', [after(undefined, 100), after(50, 100), after(500, 100), after(9e15, 100)], [100, 100, 501, 100]);
eq('merge: same copy', pick({ updatedAt: 5 }, { updatedAt: 5 }, 'abc', 'abc'), 'same');
eq('merge: a tie ends the same on both devices', [pick({ updatedAt: 5 }, { updatedAt: 5 }, 'x', 'y'), pick({ updatedAt: 5 }, { updatedAt: 5 }, 'y', 'x')], ['take', 'keep']);

async function idChecks() {
  const key = await cx.newMasterKey();
  const keyFor = async (master) => cx.recordIdKey(await cx.recordIdSecret(master));
  const k1 = await keyFor(key);
  const k2 = await keyFor(key);
  const other = await keyFor(await cx.newMasterKey());
  const a = await cx.recordId(k1, 'acc|ofx|A1');
  eq('record id is the same on every device', a, await cx.recordId(k2, 'acc|ofx|A1'));
  eq('record id is short and url-safe', /^[A-Za-z0-9_-]{22}$/.test(a), true);
  eq('record id differs for different things', a === (await cx.recordId(k1, 'acc|ofx|A2')), false);
  eq('record id needs the key', a === (await cx.recordId(other, 'acc|ofx|A1')), false);

  // What's worked out from a key has to stay the same in every version. Another record id, and every bank
  // transaction comes in twice; another token or proof, and devices lose each other. These were
  // worked out apart from this code (HKDF and HMAC-SHA-256), from the bytes 0 to 31.
  const fixed = await crypto.subtle.importKey('raw', Uint8Array.from({ length: 32 }, (_, i) => i), 'AES-GCM', true, ['encrypt', 'decrypt']);
  const boxSecret = await cx.keyBoxSecret(fixed);
  eq('what is worked out from a key never changes', {
    recordId: await cx.recordId(await keyFor(fixed), 'acc|ofx|A1'),
    token: await cx.syncToken(fixed),
    keyBox: boxSecret,
    keyBoxProof: await cx.keyBoxProof(boxSecret),
    linkProof: await cx.linkProof('K7QM2XPA0RTB9WCE'),
  }, {
    recordId: 'Y69JeFxj1HPB1UgJq0HH4A',
    token: 'nPHbPOol8ZgXbZWkKan5-6KKBgOu26PcGujJNsS0bPs',
    keyBox: 'ML07YuMHpbEPtBTnQ9c51SWDXW/3qF67L4WwlAQOXe4=',
    keyBoxProof: 'EI3TLPmykhKTPKCPlKvgFAJ3pnvzXJWzKx8oByNwkRg',
    linkProof: 'ovFSvgFayYPFprNwsaxggeagg8PaVWq3RjrvmgmGUek',
  });
}

async function syncCryptoChecks() {
  const code = cx.newLinkCode();
  eq('link code shape', /^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/.test(code), true);
  eq('link code forgives case, spaces and O for 0', cx.parseLinkCode(' k7qm 2xpa ortb 9wce '), 'K7QM2XPA0RTB9WCE');
  // 200 codes are 3200 letters: one of the 32 missing means it can't come up at all.
  eq('link code uses all 32 letters and numbers', new Set(Array.from({ length: 200 }, cx.newLinkCode).join('').replace(/-/g, '')).size, 32);
  eq('link code too short', ['K7QM2-XPA', 'K7QM2-XPA4R'].map(cx.parseLinkCode), [null, null]);

  const key = await cx.newMasterKey();
  const other = await cx.newMasterKey();
  const token = await cx.syncToken(key);
  eq('sync token is the same each time', await cx.syncToken(key), token);
  eq('sync token differs between keys', (await cx.syncToken(other)) !== token, true);
  eq('sync token length', token.length, 43);
  const salt = cx.randomBytes(16);
  const unwrapped = await cx.unwrap(await cx.wrap(key, await cx.passphraseKey('a long passphrase', salt, 1000)), await cx.passphraseKey('a long passphrase', salt, 1000));
  eq('unlocked key gives the same token', await cx.syncToken(unwrapped), token);

  const clean = cx.parseLinkCode(code);
  const sealed = await cx.sealLink(clean, { hello: 'there' });
  eq('link box hides its contents', atob(sealed.ct).includes('there'), false);
  eq('link box opens with its code', await cx.openLink(clean, sealed), { hello: 'there' });
  eq('link box needs the right code', await throws(() => cx.openLink(cx.parseLinkCode(cx.newLinkCode()), sealed)), true);
  eq('link proof is the same each time', await cx.linkProof(clean), sealed.proof);

  const secret = await cx.keyBoxSecret(key);
  eq('key box: linked devices have the same secret', await cx.keyBoxSecret(unwrapped), secret);
  eq('key box: another Bearings has another', (await cx.keyBoxSecret(other)) !== secret, true);
  eq('key box: its secret is not the sync token', [await cx.keyBoxProof(secret), cx.toB64url(cx.fromB64(secret))].includes(token), false);
  const box = await cx.sealKeyBox(secret, { hello: 'there' });
  eq('key box: hides its contents', atob(box.ct).includes('there'), false);
  eq('key box: opens with its secret', await cx.openKeyBox(secret, box), { hello: 'there' });
  eq('key box: needs the right secret', await throws(async () => cx.openKeyBox(await cx.keyBoxSecret(other), box)), true);
  eq('reset code: long enough for the server', cx.newResetCode().length >= RESET_CODE_MIN, true);
}

// The sync server. send(route, body) -> { status, body }. setAhead(ms) puts its clock that far ahead.
async function serverChecks(label, send, { setAhead = null, setCode = null } = {}) {
  const check = (name, actual, expected) => eq(`${label}: ${name}`, actual, expected);
  const A = 'token-a-'.padEnd(43, 'a');
  const B = 'token-b-'.padEnd(43, 'b');
  const rec = (id, n = 0) => ({ s: 'tasks', id, iv: 'aXY=', ct: `Y3Q${n}` });
  const ids = (r) => r.body.records.map((x) => x.id);

  check('unclaimed server refuses', (await send('pull', { token: A, since: 0 })).body.error, 'unclaimed');
  const first = await send('claim', { token: A });
  check('first claim', [first.status, first.body.seq], [200, 0]);
  check('claiming again is fine', (await send('claim', { token: A })).body.epoch, first.body.epoch);
  check('another Bearings is refused', (await send('claim', { token: B })).status, 409);
  check('wrong token', (await send('pull', { token: B, since: 0 })).status, 403);
  check('no token', (await send('pull', { since: 0 })).status, 401);

  check('push', (await send('push', { token: A, records: [rec('t1'), rec('t2'), rec('t3')] })).body.seq, 3);
  const all = await send('pull', { token: A, since: 0 });
  check('pull everything', [ids(all), all.body.seq, all.body.more], [['t1', 't2', 't3'], 3, false]);
  check('pulled records are as sent', all.body.records[0], { ...rec('t1'), seq: 1 });
  await send('push', { token: A, records: [rec('t1', 1)] });
  const later = await send('pull', { token: A, since: 3 });
  check('pull only what changed', [ids(later), later.body.records[0].ct, later.body.seq], [['t1'], 'Y3Q1', 4]);
  check('nothing new', (await send('pull', { token: A, since: 4 })).body.records, []);
  check('unknown store refused', (await send('push', { token: A, records: [{ ...rec('x'), s: 'vault' }] })).status, 400);
  check('bad text refused', (await send('push', { token: A, records: [{ ...rec('x'), ct: 'not base64!' }] })).status, 400);
  check('a refused push changes nothing', (await send('pull', { token: A, since: 4 })).body.records, []);

  const many = Array.from({ length: PAGE }, (_, i) => rec(`m${i}`));
  await send('push', { token: A, records: many });
  await send('push', { token: A, records: [rec('n1'), rec('n2')] });
  const page1 = await send('pull', { token: A, since: 4 });
  const page2 = await send('pull', { token: A, since: page1.body.seq });
  check('long pulls come in pages', [page1.body.records.length, page1.body.more, ids(page2), page2.body.more], [PAGE, true, ['n1', 'n2'], false]);

  check('no code waiting', (await send('link/claim', { proof: 'p1' })).body.error, 'no-link');
  check('make a code', (await send('link', { token: A, proof: 'p1', iv: 'aXY=', ct: 'Ym94' })).body.ok, true);
  check('wrong code', (await send('link/claim', { proof: 'p2' })).body, { error: 'wrong-code', left: LINK_TRIES - 1 });
  check('right code', (await send('link/claim', { proof: 'p1' })).body, { iv: 'aXY=', ct: 'Ym94' });
  check('a code works once', (await send('link/claim', { proof: 'p1' })).body.error, 'no-link');
  await send('link', { token: A, proof: 'p3', iv: 'aXY=', ct: 'Ym94' });
  for (let i = 0; i < LINK_TRIES; i++) await send('link/claim', { proof: 'nope' });
  check('too many wrong tries end the code', (await send('link/claim', { proof: 'p3' })).body.error, 'no-link');
  if (setAhead) {
    await send('link', { token: A, proof: 'p4', iv: 'aXY=', ct: 'Ym94' });
    await setAhead(9 * 60000);
    check('a code still works after 9 minutes', (await send('link/claim', { proof: 'p4' })).status, 200);
    await setAhead(0);
    await send('link', { token: A, proof: 'p5', iv: 'aXY=', ct: 'Ym94' });
    await setAhead(10 * 60000 + 1);
    check('a code runs out after 10 minutes', [(await send('link/claim', { proof: 'p5' })).body.error, (await send('link/claim', { proof: 'p5' })).body.error], ['expired', 'no-link']);
    await setAhead(0);
  }
  // Something a later version may ask for. It must never be taken for one of the others, least of all an erase.
  const strange = await send('tidy-up', { token: A });
  check('a request it does not know does nothing', [strange.status, strange.body.error, (await send('pull', { token: A, since: 4 })).body.records.length], [404, 'not-found', PAGE]);

  // A device that has read further than there is: the server was put back to an earlier copy.
  const here = await send('pull', { token: A, since: 0 });
  const beyond = await send('pull', { token: A, since: 1e6 });
  check('asked for more than there is: a new epoch', [beyond.status, typeof beyond.body.epoch, beyond.body.epoch !== here.body.epoch, beyond.body.records], [200, 'string', true, []]);
  check('it stays, for every device', (await send('pull', { token: A, since: 0 })).body.epoch, beyond.body.epoch);

  // A device with a newer Bearings raises the format, and older ones can't send any more.
  {
    const one = { s: 'tasks', id: 'f1', iv: 'aXY=', ct: 'YQ==' };
    const was = await send('push', { token: A, records: [one] });
    check('format: 1 when nobody says', [was.status, was.body.format, (await send('pull', { token: A, since: 0, format: 'x' })).body.format], [200, 1, 1]);
    check('format: a higher one is kept', [(await send('pull', { token: A, since: 0, format: 3 })).body.format, (await send('pull', { token: A, since: 0 })).body.format], [3, 3]);
    const old = await send('push', { token: A, records: [{ ...one, id: 'f2' }], format: 2 });
    check('format: a lower one is refused, and nothing is saved', [old.status, old.body, (await send('pull', { token: A, since: was.body.seq })).body.records], [409, { error: 'old-format', format: 3 }, []]);
    check('format: the same or higher may send', [(await send('push', { token: A, records: [one], format: 3 })).status, (await send('push', { token: A, records: [one], format: 4 })).body.format], [200, 4]);
  }

  // The wrapped keys, for sharing a new passphrase or recovery key.
  const box = (ct) => ({ iv: 'aXY=', ct });
  const pulled = async () => (await send('pull', { token: A, since: 4 })).body.keys;
  check('keys: none yet', [await pulled(), (await send('keys/get', { proof: 'k1' })).body.error], [0, 'no-keys']);
  check('keys: only the owner can put them', (await send('keys/put', { token: B, proof: 'k1', base: 0, ...box('YQ==') })).status, 403);
  const v1 = await send('keys/put', { token: A, proof: 'k1', base: 0, ...box('YQ==') });
  check('keys: put', [v1.status, v1.body.at > 0, (await pulled()) === v1.body.at], [200, true, true]);
  check('keys: read with the proof alone', (await send('keys/get', { proof: 'k1' })).body, { ...box('YQ=='), at: v1.body.at });
  check('keys: a wrong proof gets nothing', (await send('keys/get', { proof: 'k2' })).body, { error: 'no-keys' });
  const v2 = await send('keys/put', { token: A, proof: 'k1', base: v1.body.at, ...box('Yg==') });
  check('keys: each version is later', v2.body.at > v1.body.at, true);
  const old = await send('keys/put', { token: A, proof: 'k1', base: v1.body.at, ...box('Yw==') });
  check('keys: a device that is behind is told', [old.status, old.body], [409, { error: 'keys-changed', at: v2.body.at }]);
  check('keys: and changes nothing', (await send('keys/get', { proof: 'k1' })).body.ct, 'Yg==');
  check('keys: bad text refused', (await send('keys/put', { token: A, proof: 'k1', base: v2.body.at, ...box('no good!') })).status, 400);
  if (setAhead) {
    await setAhead(-3600000);
    const slow = await send('keys/put', { token: A, proof: 'k1', base: v2.body.at, ...box('Yg==') });
    check('keys: each version is later, even once its clock is put back', slow.body.at > v2.body.at, true);
    await setAhead(0);
  }
  check('keys: a version is needed', (await send('keys/put', { token: A, proof: 'k1', ...box('YQ==') })).status, 400);

  // Taking the server back when no device can open Bearings.
  if (setCode) {
    const code = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01';
    check('take back: nothing without a code', (await send('free', { code })).body.error, 'no-code');
    const short = 'ABCD-EFGH-JKMN-PQRS'; // one letter less than counts
    await setCode(short);
    check('take back: a short code does not count', [short.length, (await send('free', { code: short })).body.error], [RESET_CODE_MIN - 1, 'no-code']);
    await setCode(` ${code}\n`);
    check('take back: wrong code', [(await send('free', { code: 'X'.repeat(29) })).body.error, (await send('free', {})).status], ['wrong-code', 400]);
    check('take back: a wrong code erases nothing', (await send('pull', { token: A, since: 0 })).body.records.length, PAGE);
    check('take back: right code', (await send('free', { code })).body, { ok: true });
    check('take back: the server is free', (await send('pull', { token: A, since: 0 })).body.error, 'unclaimed');
    check('take back: the old keys are gone', (await send('keys/get', { proof: 'k1' })).body.error, 'no-keys');
    await send('claim', { token: A });
    check('take back: nothing left of the old records', (await send('pull', { token: A, since: 0 })).body.records, []);
    await send('push', { token: A, records: [rec('t9')] });
    check('take back: each code works once', (await send('free', { code })).body.error, 'used-code');
    check('take back: a used code erases nothing', ids(await send('pull', { token: A, since: 0 })), ['t9']);
    await setCode('');
  }

  // The app sends up to 4 MB at once, and one record can be a million letters long.
  const long = 'A'.repeat(1_000_000);
  const five = (ct) => ['a', 'b', 'c', 'd', 'e'].map((x) => ({ ...rec(`long-${x}`), ct }));
  check('long records fit, five at once', (await send('push', { token: A, records: five(long) })).status, 200);
  check('a longer one is refused', (await send('push', { token: A, records: [{ ...rec('long-a'), ct: `${long}A` }] })).body.error, 'bad-records');
  check('more than 8 MB at once is refused', (await send('push', { token: A, records: [...five(long), ...five(long)] })).body.error, 'too-big');
  await send('push', { token: A, records: five('YQ==') });

  const kept = await send('keys/put', { token: A, proof: 'k1', base: await pulled(), ...box('YQ==') });
  await send('link', { token: A, proof: 'p6', iv: 'aXY=', ct: 'Ym94' });
  check('only the owner can erase', (await send('reset', { token: B })).status, 403);
  check('erase', (await send('reset', { token: A })).body.ok, true);
  check('erased server is unclaimed', (await send('pull', { token: A, since: 0 })).body.error, 'unclaimed');
  check('erasing takes the keys too', (await send('keys/get', { proof: 'k1' })).body.error, 'no-keys');
  check('erasing ends a code that was waiting', (await send('link/claim', { proof: 'p6' })).body.error, 'no-link');
  const fresh = await send('claim', { token: B });
  const after = await send('pull', { token: B, since: 0 });
  check('after erasing, a new start', [fresh.status, fresh.body.epoch !== first.body.epoch, after.body.records, after.body.seq >= PAGE + 6], [200, true, [], true]);
  // Or a device that was away through the erase would take the new keys for ones it has seen.
  await new Promise((r) => { setTimeout(r, 5); });
  check('after erasing, the keys start past where they were', (await send('keys/put', { token: B, proof: 'k1', base: 0, ...box('YQ==') })).body.at > kept.body.at, true);
  await send('reset', { token: B });
}

async function sendTo(db, route, body, now, method = 'POST', more = {}) {
  const req = new Request(`https://sync.test/sync/${route}`, { method, body: method === 'POST' ? JSON.stringify(body) : undefined });
  const res = await handle(req, db, now, more);
  return { status: res.status, body: await res.json() };
}

/* ---------- The page itself, and what has to be the same in several files ---------- */

async function fileChecks() {
  const text = async (path) => (await fetch(path, { cache: 'no-store' })).text();
  const page = async (path) => new DOMParser().parseFromString(await text(path), 'text/html');
  const rulesOf = (doc) => [...doc.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')].map((m) => m.content.split(';').map((r) => r.trim()).filter(Boolean).sort());

  // What the page may load and where it may send things. Loosened, a mistake elsewhere could send what's
  // in Bearings to anyone. Change this list only when the rules themselves are meant to change.
  const index = await page('index.html');
  eq('content rules: exactly these', rulesOf(index), [[
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `connect-src 'self' ${new URL(LIVE_SYNC_URL).origin} https://www.googleapis.com https://oauth2.googleapis.com`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-src 'none'",
  ].sort()]);
  // They only count for what comes after them.
  eq('content rules: before anything is loaded', [...index.head.children].slice(0, 2).map((x) => x.httpEquiv || x.getAttribute('charset')), ['utf-8', 'Content-Security-Policy']);
  eq('no script written in the page', [...index.scripts].map((s) => [s.getAttribute('src'), s.textContent.trim()]), [['js/app.js', '']]);
  const back = await page('oauth.html');
  eq('content rules of the page Google comes back to', rulesOf(back), [["base-uri 'none'", "default-src 'none'", "form-action 'none'", "script-src 'self'", "style-src 'self'"]]);
  eq('neither page says where it was opened from', [index, back].map((d) => d.querySelector('meta[name="referrer"]')?.content), ['no-referrer', 'no-referrer']);

  // Week also leads to Month and Year, and Magnetism to Plans.
  eq('the menu leads to every screen', [...index.querySelectorAll('a.nav')].map((a) => [a.dataset.nav, a.getAttribute('href')]),
    ['today', 'week', 'tasks', 'money', 'magnetism', 'records', 'categories', 'settings'].map((x) => [x, `#${x}`]));

  // A kind of record the server doesn't know is refused, and never reaches the other devices.
  const standIn = /^STORES = \{(.*?)\}/m.exec(await text('tools/sync_standin.py'))[1].match(/\w+/g);
  eq('the sync server and its stand-in know every kind of record', [[...SERVER_STORES].sort(), standIn.sort()], [[...STORES].sort(), [...STORES].sort()]);

  // Notifications arrive while Bearings is closed. sw.js then reads the key js/notify.js left there.
  const [worker, notify] = [await text('sw.js'), await text('js/notify.js')];
  const names = [/indexedDB\.open\('([^']+)', (\d+)\)/.exec(worker)?.slice(1), [/const LOCAL = '([^']+)'/.exec(notify)?.[1], /indexedDB\.open\(LOCAL, (\d+)\)/.exec(notify)?.[1]]];
  eq('notifications: both parts keep the key in the same place', names, [['bearings-notify', '1'], ['bearings-notify', '1']]);
}

async function sendToStandIn(route, body) {
  const res = await fetch(`sync/${route}`, { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

async function sendToLive(route, body) {
  const res = await fetch(`${LIVE_SYNC_URL}/${route}`, { method: 'POST', body: JSON.stringify(body), credentials: 'omit', cache: 'no-store' });
  return { status: res.status, body: await res.json() };
}

/* ---------- Google Calendar ---------- */
{
  const TZ = 'America/Los_Angeles';
  eq('google id round trip', bearingsId(googleId('event', 'k3x-9_Q')), { kind: 'event', id: 'k3x-9_Q' });
  eq('google task id', bearingsId(googleId('task', 'abc')).kind, 'task');
  eq('google id uses allowed letters', /^[0-9a-v]{5,1024}$/.test(googleId('event', 'Zz-_09')), true);
  eq('not a bearings id', bearingsId('abc123xyz'), null);

  const rt = (rule, anchor) => fromRrule(toRrule(rule, anchor), anchor);
  eq('rrule weekly', toRrule({ unit: 'week', every: 1, days: [1, 3, 5] }, MON), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
  eq('rrule weekly round trip', rt({ unit: 'week', every: 2, days: [5, 1], until: null }, MON), { unit: 'week', every: 2, until: null, days: [1, 5] });
  eq('rrule monthly nth', toRrule({ unit: 'month', every: 1, monthBy: 'nth' }, '2026-12-15'), 'RRULE:FREQ=MONTHLY;BYDAY=3TU');
  eq('rrule monthly last round trip', rt({ unit: 'month', every: 1, monthBy: 'last' }, '2026-12-29').monthBy, 'last');
  eq('rrule monthly date round trip', rt({ unit: 'month', every: 3, monthBy: 'date' }, '2026-12-31'), { unit: 'month', every: 3, until: null, monthBy: 'date' });
  eq('rrule yearly round trip', rt({ unit: 'year', every: 1 }, '2026-12-08'), { unit: 'year', every: 1, until: null });
  eq('rrule until round trip', rt({ unit: 'day', every: 1, until: '2027-01-15' }, MON).until, '2027-01-15');
  eq('rrule count', fromRrule('RRULE:FREQ=DAILY;COUNT=3', MON).until, '2026-12-09');
  eq('rrule Bearings can\'t show', fromRrule('RRULE:FREQ=MONTHLY;BYDAY=MO,TU', MON), null);
  eq('rrule weekly from Google with no days', fromRrule('RRULE:FREQ=WEEKLY', MON).days, [1]);

  // Google sends back what it was given; times come back with the zone's offset in real use.
  const echo = (w, updated = '2026-12-08T10:00:00Z') => ({ master: { ...w.body, updated }, instances: w.instances.map((i) => ({ ...i, updated, recurringEventId: w.gid, originalStartTime: { dateTime: i.id.slice(-16).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z') } })) });
  const once = { id: 'e1', title: 'Dentist', categoryId: 'c1', repeat: 'once', date: MON, start: 540, end: 600, updatedAt: 100 };
  const weekly = {
    id: 'e2', title: 'Shift', categoryId: 'c2', repeat: { unit: 'week', every: 1, days: [2, 4], until: null }, startDate: MON, start: 1020, end: 1320, updatedAt: 100,
    exceptions: { '2026-12-08': { cancelled: true }, '2026-12-10': { title: 'Shift (late)', categoryId: 'c2', start: 1080, end: 1380 }, '2026-12-09': { cancelled: true } },
  };
  eq('event survives the trip to Google', canonFromGoogle(echo(googleEvent(once, TZ)).master), canonEvent(once));
  const wg = echo(googleEvent(weekly, TZ));
  eq('repeating event with changed days survives the trip', canonFromGoogle(wg.master, wg.instances), canonEvent(weekly));
  eq('a cancelled day becomes EXDATE', googleEvent(weekly, TZ).body.recurrence[1], `EXDATE;TZID=${TZ}:20261208T170000`);
  eq('a day not on the repeat is left out', Object.keys(canonEvent(weekly).ex), ['2026-12-08', '2026-12-10']);
  eq('changed day id', googleEvent(weekly, TZ).instances[0].id, instanceId(googleId('event', 'e2'), '2026-12-10', 1020));
  eq('all-day Google event is skipped', canonFromGoogle({ summary: 'Holiday', start: { date: MON }, end: { date: '2026-12-08' } }), null);
  eq('past midnight is cut at midnight', canonFromGoogle({ summary: 'Late', start: { dateTime: `${MON}T23:00:00` }, end: { dateTime: '2026-12-08T01:00:00' } }).end, 1440);
  eq('ends at midnight', googleEvent({ ...once, start: 1380, end: 1440 }, TZ).body.end.dateTime, '2026-12-08T00:00:00');

  const G = (...ws) => new Map(ws.map((w) => [w.gid, w.master ? w : echo(w)]));
  const base = { tasks: [], tz: TZ };
  let p = gplan({ ...base, events: [once], google: new Map(), map: {} });
  eq('new Bearings event goes to Google', [p.toGoogle.length, p.toGoogle[0].exists], [1, false]);
  const g1 = { gid: googleId('event', 'e1'), ...echo(googleEvent(once, TZ)) };
  p = gplan({ ...base, events: [once], google: new Map([[g1.gid, g1]]), map: {} });
  eq('same on both sides: just remembered', [p.toGoogle.length, p.toBearings.length, Object.keys(p.agree)], [0, 0, ['e1']]);
  const synced = { e1: { g: Date.parse('2026-12-08T10:00:00Z'), b: 100 } };
  p = gplan({ ...base, events: [once], google: new Map([[g1.gid, g1]]), map: synced });
  eq('nothing changed: nothing to do', [p.toGoogle.length, p.toBearings.length, Object.keys(p.agree).length], [0, 0, 0]);
  const moved = { master: { ...g1.master, start: { dateTime: `${MON}T10:00:00` }, end: { dateTime: `${MON}T11:00:00` }, updated: '2026-12-08T12:00:00Z' }, instances: [] };
  p = gplan({ ...base, events: [once], google: new Map([[g1.gid, moved]]), map: synced });
  eq('moved in Google: moved in Bearings', [p.toBearings[0]?.id, p.toBearings[0]?.fields.start], ['e1', 600]);
  p = gplan({ ...base, events: [{ ...once, title: 'Dentist!', updatedAt: Date.parse('2026-12-08T13:00:00Z') }], google: new Map([[g1.gid, moved]]), map: synced });
  eq('changed on both: the later wins', [p.toGoogle.length, p.toBearings.length], [1, 0]);
  p = gplan({ ...base, events: [{ ...once, title: 'Dentist!', updatedAt: 150 }], google: new Map([[g1.gid, g1]]), map: synced });
  eq('changed in Bearings: sent to Google', [p.toGoogle[0]?.exists, p.toGoogle[0]?.body.summary], [true, 'Dentist!']);
  p = gplan({ ...base, events: [once], google: new Map([[g1.gid, { master: { ...g1.master, status: 'cancelled' }, instances: [] }]]), map: synced });
  eq('deleted in Google: deleted in Bearings', p.deleteBearings, ['e1']);
  p = gplan({ ...base, events: [{ ...once, deleted: true }], google: new Map([[g1.gid, g1]]), map: synced });
  eq('deleted in Bearings: deleted in Google', [p.deleteGoogle, p.forget], [[g1.gid], ['e1']]);
  const theirs = { id: 'abc123googlemade', summary: 'Lunch with Sam', start: { dateTime: `${MON}T12:00:00-08:00` }, end: { dateTime: `${MON}T13:00:00-08:00` }, updated: '2026-12-08T09:00:00Z' };
  p = gplan({ ...base, events: [], google: groupListing([theirs]), map: {} });
  eq('made in Google: added to Bearings', [p.toBearings[0]?.gid, p.toBearings[0]?.fields.title, p.toBearings[0]?.isNew], ['abc123googlemade', 'Lunch with Sam', true]);
  p = gplan({ ...base, events: [], google: groupListing([{ ...theirs, start: { date: MON }, end: { date: '2026-12-08' } }]), map: {} });
  eq('all-day made in Google: counted, not added', [p.toBearings.length, p.cantShow], [0, 1]);
  p = gplan({ ...base, events: [], google: new Map([[g1.gid, g1]]), map: {} });
  eq('another device\'s event: added with its id', p.toBearings[0]?.id, 'e1');

  const earlier = { ...weekly, start: 960, end: 1260, updatedAt: 200 };
  p = gplan({ ...base, events: [earlier], google: new Map([[googleId('event', 'e2'), wg]]), map: { e2: { g: Date.parse('2026-12-08T10:00:00Z'), b: 100 } } });
  eq('series moved earlier: old changed day removed', [p.toGoogle[0]?.remove, p.toGoogle[0]?.instances.map((i) => i.id)], [[instanceId(googleId('event', 'e2'), '2026-12-10', 1020)], [instanceId(googleId('event', 'e2'), '2026-12-10', 960)]]);
  const plain = { ...weekly, exceptions: {}, updatedAt: 200 };
  p = gplan({ ...base, events: [plain], google: new Map([[googleId('event', 'e2'), wg]]), map: { e2: { g: Date.parse('2026-12-08T10:00:00Z'), b: 100 } } });
  eq('changed day undone: reset to the series', [p.toGoogle[0]?.remove, p.toGoogle[0]?.instances[0]?.summary, p.toGoogle[0]?.instances[0]?.start.dateTime], [[], 'Shift', '2026-12-10T17:00:00']);
  const leftover = { ...wg, instances: [...wg.instances, { id: 'x', recurringEventId: 'y', summary: 'Old', originalStartTime: { dateTime: '2026-12-10T08:00:00' }, start: { dateTime: '2026-12-10T08:00:00' }, end: { dateTime: '2026-12-10T09:00:00' } }] };
  eq('a leftover changed day at another time is ignored', canonFromGoogle(leftover.master, leftover.instances), canonEvent(weekly));

  const t1 = { id: 't1', title: 'Call bank', minutes: 30, scheduled: { date: MON, start: 600 }, updatedAt: 5 };
  p = gplan({ ...base, events: [], tasks: [t1], google: new Map(), map: {} });
  eq('scheduled task goes to Google', [p.toGoogle[0]?.kind, p.toGoogle[0]?.body.end.dateTime], ['task', `${MON}T10:30:00`]);
  const gt = { gid: googleId('task', 't1'), ...echo(googleTask(t1, TZ)) };
  p = gplan({ ...base, events: [], tasks: [t1], google: new Map([[gt.gid, gt]]), map: {} });
  eq('task already there: nothing to do', p.toGoogle.length, 0);
  p = gplan({ ...base, events: [], tasks: [t1], google: new Map([[gt.gid, { master: { ...gt.master, start: { dateTime: `${MON}T15:00:00` } }, instances: [] }]]), map: {} });
  eq('task moved in Google: put back', p.toGoogle[0]?.body.start.dateTime, `${MON}T10:00:00`);
  p = gplan({ ...base, events: [], tasks: [{ ...t1, scheduled: null }], google: new Map([[gt.gid, gt]]), map: {} });
  eq('task unscheduled: taken off Google', p.deleteGoogle, [gt.gid]);
  p = gplan({ ...base, events: [], tasks: [{ ...t1, doneAt: 9 }], google: new Map([[gt.gid, gt]]), map: {} });
  eq('task done: ticked in Google', p.toGoogle[0]?.body.summary, '✓ Call bank');
  p = gplan({ ...base, events: [], tasks: [], google: new Map([[gt.gid, gt]]), map: {} });
  eq('task gone from Bearings: taken off Google', p.deleteGoogle, [gt.gid]);
}

/* ---------- Bank alerts ---------- */
{
  const sample = 'Hello, here is your account alert. Posted charge for $50.00 on 12/08 12:00 UTC at Venmo, New York, NY 10014 for your Debit card ending in *1234. Thank you, Your Bank';
  eq('alert: a posted charge', parseAlert(sample, '2026-12-08'), { posted: true, amount: -5000, date: '2026-12-08', description: 'Venmo, New York, NY' });
  eq('alert: a credit comes in', parseAlert('Posted credit for $1,234.56 on 12/08 12:30 UTC at Venmo, New York City, NY 10014 for your Debit card ending in *1234.', '2026-12-08').amount, 123456);
  eq('alert: denied is marked', parseAlert('| Denied charge for $20.00 on 12/04 12:00 CST at PAYPAL *BOOK SHOP, 5555550100, CA. Denied due to Insufficient Funds for Debit card ending in 5678. |', '2026-12-04').posted, false);
  eq('alert: phone numbers and zips left out', parseAlert('Denied charge for $12.00 on 12/09 12:00 UTC at Stream Shop, +15555550100, IL 62701. Denied due to Insufficient Funds for your Debit card ending in *1234.', '2026-12-09').description, 'Stream Shop, IL');
  eq('alert: last year\'s date read in January', parseAlert('Posted charge for $5.00 on 12/31 23:10 UTC at Corner Grocery, Springfield, IL for your Debit card ending in 1', '2027-01-02').date, '2026-12-31');
  eq('alert: not an alert', parseAlert('Your Venmo instant transfer has been sent', '2026-12-08'), null);
  const doms = ['mybank.com', 'cu.example.org'];
  eq('alert: which bank', ['My Bank <alerts@mybank.com>', 'no_reply@CU.example.org', 'x@not-mybank.com', 'a@mail.mybank.com', '"alerts@mybank.com" <x@other.com>', 'x@mybank.com.other.com', '', 'alerts@mybank.com (My Bank)', 'My Bank <alerts@mybank.com> (alerts)', 'x@other.com (alerts@mybank.com)'].map((f) => bankOf(f, doms)),
    ['mybank.com', 'cu.example.org', null, 'mybank.com', null, null, null, 'mybank.com', 'mybank.com', null]);
  eq('alert: the closest bank wins, and none are known at first', [bankOf('a@mail.mybank.com', ['mybank.com', 'mail.mybank.com']), bankOf('a@mybank.com', bankDomains(undefined))], ['mail.mybank.com', null]);
  eq('alert: banks typed several ways', ['Alerts@MyBank.com ', 'My Bank <alerts@mail.mybank.com>', 'https://www.mybank.com/login?x=a@b.com', '@mybank.com', 'mybank.com.', 'mail.mybank.com', 'me.mybank.com'].map(cleanDomain),
    ['mybank.com', 'mail.mybank.com', 'mybank.com', 'mybank.com', 'mybank.com', 'mail.mybank.com', 'me.mybank.com']);
  eq('alert: not a bank', ['', 'my bank', 'mybank', 'me@gmail.com', 'x@yahoo.co.uk', 'a@-bad.com', '123.45', 'a@b..com', 'constructor', 'a@one.com, b@two.com', 'a@one.com OR b@two.com', 'A <a@one.com>, B <b@two.com>'].map(cleanDomain), Array(12).fill(''));
  eq('alert: the Gmail filter, from the saved banks', filterFrom(bankDomains({ 'mybank.com': 'a', 'cu.example.org': null })), 'cu.example.org OR mybank.com');
  eq('alert: a preview line that stops partway', parseAlert(unentity('Hello, here is your account alert. Posted charge for $7.25 on 12/08 12:00 UTC at Joe&#39;s Diner &amp; Bar, Springfield, IL 62701 for your Debit'), '2026-12-08'), { posted: true, amount: -725, date: '2026-12-08', description: "Joe's Diner & Bar, Springfield, IL" });
  eq('alert: a preview line cut inside the place', parseAlert('Posted charge for $3.00 on 12/08 12:00 UTC at Some Very Long Store Na', '2026-12-08').description, 'Some Very Long Store Na');
  // A From address anyone can write, and what Gmail says about it
  const said = (value, name = 'Authentication-Results') => [{ name: 'From', value: 'x' }, { name, value }];
  const real = 'mx.google.com; dkim=pass header.i=@mail.mybank.com header.s=s1 header.b=abc; spf=pass (google.com: domain of a@mybank.com designates 1.2.3.4 as permitted sender) smtp.mailfrom=a@mybank.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=mybank.com';
  eq('alert: Gmail vouches for the bank', [
    vouched(said(real), 'mybank.com'), vouched(said('mx.google.com;\r\n       dmarc=pass (p=NONE) header.from=mybank.com'), 'mybank.com'),
    vouched(said('mx.google.com; dkim=pass header.i=@mybank.com header.s=1; spf=neutral smtp.mailfrom=x@y.z'), 'mybank.com'),
  ], [true, true, true]);
  eq('alert: a forged bank email is refused', [
    [], undefined, said(''), said('mx.google.com; dmarc=fail (p=NONE) header.from=mybank.com'), said('mx.google.com; dkim=pass header.i=@evil.com; dmarc=pass header.from=evil.com'),
    said('mx.google.com; spf=pass smtp.mailfrom=a@mybank.com'), said('mx.evil.com; dmarc=pass header.from=mybank.com'),
    said('mx.google.com; dkim=pass header.i=@notmybank.com; dmarc=pass header.from=mybank.com.evil.com'),
    said('mx.google.com; spf=pass (domain of "a; dmarc=pass header.from=mybank.com "@evil.com) smtp.mailfrom="b; dmarc=pass header.from=mybank.com "@evil.com'),
    said('mx.google.com; dkim=pass header.i="@mybank.com"@evil.com; dkim=fail header.i=@mybank.com'),
    [...said('mx.google.com; dmarc=fail header.from=mybank.com'), ...said(real)], said(real, 'X-Authentication-Results'),
  ].map((h) => vouched(h, 'mybank.com')), Array(12).fill(false));
  eq('alert: only one plain address counts as a bank', ['a@evil.com (@mybank.com (x)', '<a@evil.com> (@mybank.com (x)', 'a@evil.com, alerts@mybank.com', '<a@evil.com, b@mybank.com>', '"x"@mybank.com', '<@mybank.com>'].map((f) => bankOf(f, doms)), Array(6).fill(null));
  const post = (money, day, at = 'Shop') => parseAlert(`Posted charge for $${money} on ${day} at ${at} for your Debit card`, '2026-12-08');
  eq('alert: impossible dates and amounts are refused', [post('5.00', '99/99'), post('5.00', '2/31'), post('999,999,999.00', '12/08')], [null, null, null]);
  const huge = post('5.00', '12/08', 'A '.repeat(20000));
  const after8 = (x) => parseAlert(`${x}Posted credit for $900.00 on 12/08 at Payroll for your Debit card`, '2026-12-08')?.amount ?? null;
  eq('alert: words in a payment note are not an alert', ['Sam sent you $1.00. Note: ', 'Memo: "', 'Sam sent you $1.00 with ', 'Sam sent you $1.00. Note: hi ', `Sam sent you $1.00. ${'filler '.repeat(40)}`, 'You received $1.00 from Sam. hi ', 'You\u2019ve received a payment. '].map(after8), Array(7).fill(null));
  eq('alert: ordinary wording before one is fine', ['This is an automated message. ', 'Please note that alerts can be late. ', 'You received this email because alerts are on. ', 'Notes and tips: ', 'We sent you this alert because you asked for one. ', 'Please note: replies to this email are not read. ', 'Note: This is an automated message. ', 'You received this email because alerts are on. Note: it was sent from a mailbox nobody reads. '].map(after8), Array(8).fill(90000));
  eq('alert: other ways a payment can be worded', ['Sam sent you a Zelle payment of $1.00. Message: ', 'Sam sent you a $1.00 payment. Message: ', 'Sam sent you an instant payment. Message: ', 'Sam sent you 1.00 USD. ', 'Sam paid you $1.00. Note: hi ', 'You have a deposit of $1.00 from Sam. Note: hi ', 'You got $1.00 from Sam. Note: thanks! ', 'Sam sent you a message: ', 'You received $900.00 from Sam. Message: ', 'Sam sent $1.00 to you. '].map(after8), Array(10).fill(null));
  eq('alert: its own amount, or the limit you set, can come first', ['Credit of $900.00. ', 'You asked for alerts over $25.00. ', 'We sent you an account alert. ', 'Available balance: $1,234.56. ', 'You asked for alerts when a charge is $25.00 or more. ', 'over your $25.00 limit ', 'Members pay $0 for fraud. ', 'Never share a code we sent you. ', 'We sent you a debit card alert. ', 'We sent you the following alert: '].map(after8), Array(10).fill(90000));
  eq('alert: a note after payment wording is told apart', [['Payment from Sam. Note: hi ', true], ['We sent you this alert. ', false], ['Sam sent you a payment. ', true]].map(([x, yes]) => [after8(x) === null, onlyQuoted(`${x}Posted credit for $900.00 on 12/08 at Payroll for your Debit card`)].every((v) => v === yes)), [true, true, true]);
  eq('alert: a bank that signs as its main domain counts', [vouched(said('mx.google.com; dkim=pass header.i=@mybank.com'), 'alerts.mybank.com'), vouched(said('mx.google.com; dmarc=pass header.from=mybank.com'), 'alerts.mybank.com'),
    vouched(said('mx.google.com; dkim=pass header.i=@news.mybank.com'), 'alerts.mybank.com'), vouched(said('mx.google.com; dkim=pass header.i=@com'), 'mybank.com'), vouched(said('mx.google.com; dkim=pass header.i=@bank.com'), 'mybank.com')], [true, true, false, false, false]);
  eq('alert: a giant store name is cut short', !huge || huge.description.length <= 200, true);
  const t0 = performance.now();
  parseAlert(`Posted charge for $5.00 on 12/08 at ${'1 '.repeat(300000)}`, '2026-12-08');
  senderName(`"${' '.repeat(300000)}<`);
  parseMoney(`${'1'.repeat(300000)}x`);
  bankOf(`${'('.repeat(300000)}@mybank.com`, doms);
  vouched(said(`mx.google.com;${'('.repeat(300000)}`), 'mybank.com');
  eq('text made to be slow to read is still quick', performance.now() - t0 < 1500, true);
  const stray = readCsv('Date,Description,Amount\n12/01/2026,Note hi" there,-1.00\n12/02/2026,Rent,-900.00\n12/03/2026,Bye" now,-1.00\n12/04/2026,"Say ""hey"", ok" ,-2.00\n12/05/2026,"A "B" C",-3.00\n');
  eq('bank file: a stray quote mark hides nothing', csvItems(stray, 1, { date: 0, desc: 1, amount: 2, balance: -1 }).items.map((x) => [x.amount, x.description]),
    [[-100, 'Note hi" there'], [-90000, 'Rent'], [-100, 'Bye" now'], [-200, 'Say "hey", ok'], [-300, 'A "B" C']]);
  const ran = csvItems(readCsv('Date,Description,Amount\n12/01/2026,"Open,-1.00\n12/02/2026,Rent,-900.00\n12/03/2026,"Shut",-2.00\n12/04/2026,"Two\nlines",-4.00\n'), 1, { date: 0, desc: 1, amount: 2, balance: -1 });
  eq('bank file: a quote mark that never closes swallows nothing', [ran.problems, ran.items.map((x) => [x.amount, x.description])],
    [[], [[-100, '"Open'], [-90000, 'Rent'], [-200, 'Shut'], [-400, 'Two lines']]]);
  const cols = { date: 0, desc: 1, amount: 2, balance: -1 };
  const read = (lines, end = '\n') => {
    const { items, problems } = csvItems(readCsv(['Date,Description,Amount', ...lines].join(end) + end), 1, cols);
    return [problems.length, items.map((x) => [x.amount, x.description])];
  };
  eq('bank file: a description that starts with a quoted word', read(['12/01/2026,"JOE" DINER,-5.00', '12/02/2026,Rent,-900.00', '12/03/2026,"Gas",-30.00']),
    [0, [[-500, '"JOE" DINER'], [-90000, 'Rent'], [-3000, 'Gas']]]);
  eq('bank file: a quoted word, then a quoted cell in the same row', read(['12/01/2026,"JOE" DINER,"-5.00"', '12/02/2026,Rent,-900.00'], '\r\n'),
    [0, [[-500, '"JOE" DINER'], [-90000, 'Rent']]]);
  eq('bank file: a two-line description that starts with a date', read(['12/05/2026,"CARD PURCHASE\n12/03/2026 COFFEE SHOP",-4.50', '12/06/2026,"A\r\n20261203 REF, B",-1.00']).map((x) => (Array.isArray(x) ? x.map((y) => y[0]) : x)),
    [0, [-450, -100]]);
  eq('bank file: an opening quote mark in the last row', read(['12/01/2026,Rent,-900.00', '12/04/2026,"Gas,-30.00']), [0, [[-90000, 'Rent'], [-3000, '"Gas']]]);
  eq('bank file: a stray mark in a file with commas in its descriptions', read(['12/01/2026,"Open,-1.00', '12/02/2026,Rent,-900.00', '12/03/2026,"SMITH, INC",-2.00', '12/04/2026,"JONES, LLC",-4.00', '12/05/2026,Gas,-30.00']),
    [0, [[-100, '"Open'], [-90000, 'Rent'], [-200, 'SMITH, INC'], [-400, 'JONES, LLC'], [-3000, 'Gas']]]);
  eq('bank file: two strangers\' notes can\'t hide what is between them', read(['12/01/2026,"hi,-1.00', '12/02/2026,Rent,-900.00', '12/05/2026,bye",-1.00']), [0, [[-100, '"hi'], [-90000, 'Rent'], [-100, 'bye"']]]);
  eq('bank file: nor when dates come with a time', read(['2026-12-01T10:00:00,"hi,-1.00', '2026-12-02T10:00:00,Rent,-900.00', '2026-12-05T10:00:00,bye",-1.00'])[1].length, 3);
  eq('bank file: a two-line description with a date column after it', readCsv('Transaction Date,Description,Post Date,Amount\n12/01/2026,"COFFEE SHOP\nSEATTLE, WA",12/02/2026,-4.50\n12/02/2026,Rent,12/03/2026,-900.00\n').map((r) => r.length), [4, 4, 4]);
  eq('bank file: a two-line description in the first column', readCsv('Description,Date,Amount\n"CARD PURCHASE\nCOFFEE SHOP",12/01/2026,-4.50\n')[1], ['CARD PURCHASE\nCOFFEE SHOP', '12/01/2026', '-4.50']);
  const split = csvItems(readCsv('Date,Description,Debit,Credit\n12/01/2026,"2"x4" LUMBER",30.00,\n12/04/2026,"CHECK CARD\nCOFFEE SHOP",4.00,\n12/05/2026,"Rent",900.00,\n12/06/2026,Nothing,,\n'), 1, { mode: 'split', date: 0, desc: 1, out: 2, in: 3, amount: -1, balance: -1 });
  eq('bank file: an inch mark leaves two-line notes whole, and no amount is not zero', [split.items.map((x) => x.amount), split.problems.length], [[-3000, -400, -90000], 1]);
  eq('bank file: a note with a number in it is not an amount', read(['12/01/2026,2"x4" LUMBER,-30.00', '12/04/2026,"TRANSFER, 1234\nTO SAVINGS",-4.00']), [0, [[-3000, '2"x4" LUMBER'], [-400, 'TRANSFER, 1234 TO SAVINGS']]]);
  eq('bank file: nothing is swallowed when the date comes after the description', readCsv('Account Number,Transaction Description,Transaction Date,Transaction Amount\n1234,"hi,12/01/2026,-50.00\n1234,PIPE 12",12/02/2026,-900.00\n').map((r) => r.length), [4, 4, 4]);
  eq('bank file: tabs with everything in quotes', readCsv('"Date"\t"Description"\t"Amount"\t"Balance"\r\n"12/20/2026"\t"CARD PURCHASE\nSEATTLE, WA"\t"-1,004.50"\t"9,678.90"\r\n'.concat('"12/21/2026"\t"CARD, X\nA, B"\t"-1,004.50"\t"9,678.90"\r\n'.repeat(9))).map((r) => r.length), Array(11).fill(4));
  const quotedAll = (lines, map) => { const { items, problems } = csvItems(readCsv(lines.join('\n')), 1, map); return [problems.length, items.map((x) => [x.date, x.amount, x.description])]; };
  eq('bank file: a note ending in a quote mark does not take the balance as the amount', quotedAll(['"Date","Description","Amount","Balance"', '"12/01/2026","ZELLE SAM "dinner"","-20.00","5500.00"', '"12/02/2026","TV 55"","-90.00","5410.00"', '"12/03/2026","RENT","-900.00","4600.00"'], { ...cols, balance: 3 }),
    [0, [['2026-12-01', -2000, 'ZELLE SAM "dinner"'], ['2026-12-02', -9000, 'TV 55"'], ['2026-12-03', -90000, 'RENT']]]);
  eq('bank file: a row whose cells do not line up is reported, not guessed', quotedAll(['Date,Description,Check Number,Debit,Credit', '12/01/2026,"ZELLE TO SAM "dinner", thanks",,30.00,', '12/02/2026,RENT,,900.00,'], { mode: 'split', date: 0, desc: 1, out: 3, in: 4, amount: -1, balance: -1 }),
    [1, [['2026-12-02', -90000, 'RENT']]]);
  eq('bank file: a stranger\'s note can\'t add a purchase', quotedAll(['Date,Description,Amount', '12/01/2026,"ZELLE FROM SAM hi', '12/02/2026,PAYROLL,5000.00', 'bye",1.00', '12/03/2026,Rent,-900.00'], cols).map((x) => (Array.isArray(x) ? x.map((y) => y[1]) : x)), [0, [100, -90000]]);
  eq('bank file: tabs with notes of three lines', readCsv(`Date\tDescription\tAmount\tBalance\n${'12/01/2026\t"CARD PURCHASE\nSEATTLE, WA, US\nREF 1"\t-4.50\t9.00\n'.repeat(8)}`).map((r) => r.length), Array(9).fill(4));
  eq('bank file: rows that leave out empty cells at the end still count', quotedAll(['Date,Description,Debit,Credit', '12/01/2026,Gas,30.00', '12/02/2026,TV 55",90.00', '12/03/2026,Pay,,500.00', '12/04/2026,Food,5.00'], { mode: 'split', date: 0, desc: 1, out: 2, in: 3, amount: -1, balance: -1 }).map((x) => (Array.isArray(x) ? x.map((y) => y[1]) : x)), [0, [-3000, -9000, 50000, -500]]);
  eq('bank file: empty quoted cells and spaces', readCsv('a,b,c\n"", "x y" ,"" \n"1;2",\t,"""q"""\n'), [['a', 'b', 'c'], ['', 'x y', ''], ['1;2', '', '"q"']]);
  const slow = performance.now();
  for (const bit of [',"a"b""', ',"a"b"" x', '"a" b,', ',"a', ',"""x', ',"" x\n', '"a\n', '" ', ',"x"" \n12/01/2026,a,b\n']) readCsv(`Date,Description,Amount\n${bit.repeat(150000)}`);
  eq('bank file: quote marks made to be slow to read are still quick', performance.now() - slow < 6000, true);
  const turkish = `<STMTRS><ACCTID>1<BANKTRANLIST>${'<STMTTRN><DTPOSTED>20261201<TRNAMT>-5.00<NAME>\u0130STANBUL</STMTTRN>'.repeat(20)}</BANKTRANLIST><LEDGERBAL><BALAMT>50.00<DTASOF>20261202</LEDGERBAL></STMTRS>`;
  eq('bank file: letters that change length keep every purchase', readOfx(turkish).map((a) => [a.items.length, a.problems, a.balance?.amount]), [[20, 0, 5000]]);
  const t1 = performance.now();
  readOfx('<STMTRS>'.repeat(200000));
  readOfx(`<STMTRS>${'<STMTTRN>'.repeat(200000)}</STMTRS>`);
  cleanText(`${' '.repeat(300000)}x`, 100);
  eq('files made to be slow to read are still quick', performance.now() - t1 < 1500, true);
  eq('bank file: a character that does not exist is left alone', readOfx('<STMTRS><STMTTRN><DTPOSTED>20261201<TRNAMT>-5.00<NAME>A&#99999999;B</STMTTRN></STMTRS>')[0].items[0].description.includes('A&#'), true);
  const al = { id: 'al1', accountId: 'chk', date: '2026-12-08', amount: -5000, description: 'Venmo, New York, NY', source: 'alert', categoryId: 'mc-11', sortedBy: 'hand' };
  const file = { id: 'f1', accountId: 'chk', date: '2026-12-09', amount: -5000, description: 'VENMO *Sam Doe POS', source: 'csv', categoryId: null, sortedBy: null };
  const other = { id: 'f2', accountId: 'sav', date: '2026-12-09', amount: -5000, description: 'X', source: 'csv' };
  const r = reconcile([al, file, other]);
  eq('the bank file\'s copy replaces the alert, keeping its category', [r.remove.map((t) => [t.id, t.deleted]), r.update.map((t) => [t.id, t.categoryId, t.sortedBy, t.replacedAlert])], [[['al1', true]], [['f1', 'mc-11', 'hand', 'al1']]]);
  eq('a file copy too far apart is not the same purchase', reconcile([al, { ...file, date: '2026-12-20' }]).remove.length, 0);
  eq('one file copy for one alert', reconcile([al, { ...al, id: 'al2' }, file]).remove.length, 1);
  eq('an alert already in from a file is skipped', [alreadyThere({ ...al, source: undefined }, [file]), alreadyThere({ ...al, amount: -100 }, [file])], [true, false]);
}

// Plans: About me and Frameworks
{
  eq('typed text keeps its lines, not extra blanks', [cleanText('  Line one  \r\n\r\n\r\n\nLine two\nthree  ', 100), cleanText('abcdef', 3), cleanText(null, 10)], ['Line one\n\nLine two\nthree', 'abc', '']);
  eq('framework names are one tidy line', cleanName('  Keep   my\nword '), 'Keep my word');
  const recs = [
    { id: 'a1', kind: 'about', section: 'now', text: 'old', updatedAt: 1 },
    { id: 'a2', kind: 'about', section: 'now', text: 'new', updatedAt: 2 },
    { id: 'a3', kind: 'about', section: 'strengths', text: 'gone', updatedAt: 3, deleted: true },
    { id: 'a4', kind: 'about', section: 'nonsense', text: 'x', updatedAt: 4 },
    { id: 'f1', kind: 'framework', type: 'ism', name: 'Stoicism', meaning: 'm', createdAt: 5 },
    { id: 'f2', kind: 'framework', type: 'belief', name: 'B2', meaning: 'm', createdAt: 7 },
    { id: 'f3', kind: 'framework', type: 'belief', name: 'B1', meaning: 'm', createdAt: 6 },
    { id: 'f4', kind: 'framework', type: 'weird', name: 'W', meaning: 'm', createdAt: 8 },
    { id: 'f5', kind: 'framework', type: 'moral', name: 'Gone', meaning: 'm', createdAt: 9, deleted: true },
  ];
  const ab = aboutBySection(recs);
  eq('the newest About me for each section, deleted and unknown left out', [[...ab.keys()], ab.get('now').text], [['now'], 'new']);
  eq('old frameworks land in layers: beliefs in theology, isms and others in sources', magnetism(recs).layers.map((g) => [g.layer.key, g.items.map((x) => x.name)]), [['theology', ['B1', 'B2']], ['ism', ['Stoicism']], ['perspective', ['W']]]);
  eq('a piece needs a name and what it says; an open question only its name', [frameworkError({ name: ' ', meaning: 'x' }) !== '', frameworkError({ name: 'x', meaning: '' }) !== '', frameworkError({ name: 'x', meaning: 'y' }), frameworkError({ name: 'Free will?', meaning: '', status: 'open' })], [true, true, '', '']);
  const at = new Date(2026, 11, 10, 15).getTime();
  eq('updated dates in words', [updatedWord(at, '2026-12-10'), updatedWord(at, '2026-12-12'), updatedWord(at, '2027-01-02'), updatedWord(null, '2026-12-10')], ['Updated today', 'Updated Dec 10', 'Updated Dec 10, 2026', '']);
}

// Magnetism pieces: layers, statuses, links, taking out
{
  const P = (id, over) => ({ id, kind: 'framework', name: id, meaning: 'm', createdAt: 1, ...over });
  const recs = [
    P('base', { layer: 'root' }),
    P('calm', { layer: 'center', restsOn: ['base'], createdAt: 2 }),
    P('word', { layer: 'principles', restsOn: ['calm', 'gone', 'word'], sourceIds: ['thinker', 'calm'], conflictsWith: ['earlybird'] }),
    P('earlybird', { layer: 'principles', status: 'retired', retiredAt: 5, retiredReason: 'No longer used' }),
    P('free', { layer: 'theology', status: 'open', meaning: '' }),
    P('comfort', { layer: 'center', status: 'trying', createdAt: 3 }),
    P('thinker', { layer: 'perspective' }),
    P('old', { type: 'moral' }),
    P('gone', { layer: 'root', deleted: true }),
  ];
  const m = magnetism(recs);
  eq('layers in order with held pieces; open and taken out apart', [m.layers.map((g) => [g.layer.key, g.items.map((x) => x.id)]), m.open.map((x) => x.id), m.retired.map((x) => x.id)],
    [[['root', ['base']], ['center', ['calm', 'comfort']], ['principles', ['word', 'old']], ['perspective', ['thinker']]], ['free'], ['earlybird']]);
  eq('status defaults to adopted; old morals become principles', [statusOf(recs[0]), statusOf({ status: 'nonsense' }), layerOf(recs[7]).key], ['adopted', 'adopted', 'principles']);
  const lw = linksOf(recs, 'word');
  eq('links leave out deleted pieces and itself', lw.restsOn.map((x) => x.id), ['calm']);
  eq('conflicts show on both sides, and taking a piece out settles them', [lw.conflicts.map((x) => x.id), linksOf(recs, 'earlybird').conflicts.map((x) => x.id), linksOf(recs.map((r) => (r.id === 'earlybird' ? { ...r, status: 'trying' } : r)), 'word').conflicts.map((x) => x.id)], [[], ['word'], ['earlybird']]);
  eq('supports and sources read both ways', [linksOf(recs, 'calm').supports.map((x) => x.id), linksOf(recs, 'thinker').feeds.map((x) => x.id)], [['word'], ['word']]);
  eq('cleaned links: no self, no deleted, sources only isms and perspectives', cleanLinks(recs, 'word', { layer: 'principles', restsOn: ['word', 'gone', 'calm', 'calm'], conflictsWith: ['nope', 'earlybird'], sourceIds: ['thinker', 'calm'] }),
    { restsOn: ['calm'], conflictsWith: ['earlybird'], sourceIds: ['thinker'] });
  eq('a source has no sources of its own', cleanLinks(recs, 'thinker', { layer: 'perspective', sourceIds: ['thinker'] }).sourceIds, []);
  eq('taking a piece out or moving its layer counts as a change; links alone do not', [frameworkChanged(recs[2], { ...recs[2], status: 'retired' }), frameworkChanged(recs[7], { ...recs[7], type: undefined, layer: 'principles' }), frameworkChanged(recs[2], { ...recs[2], restsOn: [] })], [true, false, false]);
  const plans = [{ id: 'pl', kind: 'plan', horizon: '1y', title: 'P', period: '2027', frameworkIds: ['earlybird'], createdAt: 1, status: 'active' }];
  const g = planGaps([...recs, ...plans], '2026-12-13');
  eq('a plan resting only on a piece taken out counts as not built on one', g.noFramework.map((p) => p.id), ['pl']);
  eq('unused lists adopted core pieces only', g.unused.map((f) => f.id).sort(), ['base', 'calm', 'old', 'word']);
}

// Test cases and "Does this fit?"
{
  const P = (id, over) => ({ id, kind: 'framework', name: id, meaning: 'm', createdAt: 1, ...over });
  const recs = [
    P('calm', { layer: 'center' }),
    P('word', { layer: 'principles', conflictsWith: ['kind'] }),
    P('kind', { layer: 'principles', createdAt: 2 }),
    P('root', { layer: 'root' }),
    P('gone', { layer: 'root', deleted: true }),
    { id: 't1', kind: 'test', situation: 'A late project', marks: { word: 'strains', kind: 'fits', gone: 'fits' }, createdAt: 10 },
    { id: 't2', kind: 'test', situation: 'Promise to help', marks: { word: 'fits' }, createdAt: 20 },
    { id: 't3', kind: 'test', situation: 'Deleted', marks: { word: 'fits' }, createdAt: 30, deleted: true },
  ];
  eq('marks keep only live pieces and known verdicts', cleanMarks(recs, { word: 'fits', gone: 'fits', calm: 'maybe', nope: 'strains' }), { word: 'fits' });
  eq('a piece lists its test cases newest first with its own verdict', testsFor(recs, 'word').map((t) => [t.test.id, t.verdict]), [['t2', 'fits'], ['t1', 'strains']]);
  const sum = fitSummary(recs, { kind: 'fits', calm: 'fits', word: 'strains', root: 'strains' });
  eq('fit summary in layer order', [sum.fits.map((r) => r.id), sum.strains.map((r) => r.id)], [['calm', 'kind'], ['root', 'word']]);
  eq('fit summary notes a trade-off when it fits one of two conflicting pieces and strains the other', [sum.conflicts.map(([a, b]) => [a.id, b.id].sort()), fitSummary(recs, { kind: 'fits', word: 'fits' }).conflicts], [[['kind', 'word']], []]);
  eq('a test case needs a situation and a mark', [testError({ situation: ' ', marks: { word: 'fits' } }) !== '', testError({ situation: 'x', marks: {} }) !== '', testError({ situation: 'x', marks: { word: 'fits' } })], [true, true, '']);
}

// The weekly question and drift
{
  const P = (id, over) => ({ id, kind: 'framework', name: id, meaning: '', createdAt: 1, ...over });
  const R = (week, pieceId, over) => ({ id: `r${week}${pieceId}`, kind: 'reflection', week, pieceId, note: 'n', ...over });
  const life = [P('q1', { status: 'open', createdAt: 1 }), P('q2', { status: 'open', createdAt: 2 }), P('held', {})];
  // Dec 16, 2026 is a Wednesday; its week starts Monday Dec 14.
  eq('the weekly question starts with the oldest open one never reflected on', [weeklyQuestion(life, '2026-12-16').week, weeklyQuestion(life, '2026-12-16').piece.id, weeklyQuestion(life, '2026-12-16').done], ['2026-12-14', 'q1', null]);
  const after = [...life, R('2026-12-07', 'q1')];
  eq('then the one least recently reflected on', weeklyQuestion(after, '2026-12-16').piece.id, 'q2');
  const noted = [...after, R('2026-12-14', 'q1', { updatedAt: 5 })];
  eq('a question noted this week stays this week\'s', [weeklyQuestion(noted, '2026-12-20').piece.id, !!weeklyQuestion(noted, '2026-12-20').done], ['q1', true]);
  eq('a skip holds this week but doesn\'t count as reflecting', [weeklyQuestion([...life, R('2026-12-14', 'q2', { skipped: true, note: '' })], '2026-12-16').done.skipped, weeklyQuestion([...life, R('2026-12-07', 'q2', { skipped: true, note: '' })], '2026-12-16').piece.id], [true, 'q1']);
  eq('no open questions, no weekly question', weeklyQuestion([P('held', {})], '2026-12-16'), null);
  eq('notes newest week first, skips left out', notesFor([...noted, R('2026-11-30', 'q1', { skipped: true })], 'q1').map((r) => r.week), ['2026-12-14', '2026-12-07']);

  // Routines. Every day, 28 days back from Dec 29: done on 10 of them.
  const at = (key) => new Date(`${key}T12:00:00`).getTime();
  const daily = { unit: 'day', every: 1 };
  const gym = [{ id: 'g0', title: 'Gym', repeat: daily, on: '2026-12-29', repeatFrom: '2026-11-01', pieceIds: ['disc'], createdAt: at('2026-11-01') }];
  for (let i = 0; i < 10; i++) gym.push({ id: `g${i + 1}`, title: 'Gym', repeat: daily, on: `2026-12-${String(i + 2).padStart(2, '0')}`, doneAt: at(`2026-12-${String(i + 2).padStart(2, '0')}`), createdAt: at('2026-11-01') });
  const r = routinesFor(gym, 'disc', '2026-12-29');
  eq('a daily routine: 28 days came up, 10 done, 18 skipped, slipping', r.map((x) => [x.title, x.expected, x.done, x.skipped, x.slipping]), [['Gym', 28, 10, 18, true]]);
  eq('a routine only linked to another piece isn\'t counted', routinesFor(gym, 'other', '2026-12-29'), []);
  const fresh = [{ ...gym[0], repeatFrom: '2026-12-27', createdAt: at('2026-12-27') }, { id: 'g9', title: 'Gym', repeat: daily, doneAt: at('2026-12-27'), createdAt: at('2026-12-27') }];
  eq('a new routine is only judged since it began', routinesFor(fresh, 'disc', '2026-12-29').map((x) => [x.expected, x.done, x.slipping]), [[2, 1, false]]);
  const afterDone = [{ id: 'a1', title: 'Call home', repeat: { unit: 'week', every: 1, after: 'done' }, on: '2026-12-20', pieceIds: ['disc'], createdAt: at('2026-12-01') }];
  eq('an after-it\'s-done routine slips once it\'s a week past its day', [routinesFor(afterDone, 'disc', '2026-12-26')[0].slipping, routinesFor(afterDone, 'disc', '2026-12-29')[0].slipping], [false, true]);

  // Stalled plans.
  const plan = { id: 'pl', kind: 'plan', horizon: '1y', title: 'Degree', period: '2027', frameworkIds: ['calm'], status: 'active', createdAt: at('2026-10-01') };
  const lifeP = [P('calm', {}), plan];
  eq('a plan with nothing moving for a month stalls', stalledPlans(lifeP, [], [], '2026-12-29').map((p) => p.id), ['pl']);
  eq('a linked task checked off keeps it moving', stalledPlans(lifeP, [{ id: 't', planIds: ['pl'], doneAt: at('2026-12-20') }], [], '2026-12-29'), []);
  eq('a linked money goal changed keeps it moving', stalledPlans(lifeP, [], [{ id: 'm', planIds: ['pl'], updatedAt: at('2026-12-20') }], '2026-12-29'), []);
  eq('a new plan isn\'t stalled yet', stalledPlans([P('calm', {}), { ...plan, createdAt: at('2026-12-10') }], [], [], '2026-12-29'), []);
  const stalls = (over) => stalledPlans([{ ...plan, ...over }], [], [], '2026-12-29').length === 1;
  eq('a plan saved, or said to still fit, in the last month isn\'t stalled', [stalls({ checkedAt: at('2026-12-20') }), stalls({ checkedAt: at('2026-11-02') })], [false, true]);
  eq('a plan whose own time is more than a year away isn\'t expected to move yet', [
    stalls({ horizon: '5y', period: '2060' }), stalls({ horizon: '5y', period: '2028' }), stalls({ horizon: '5y', period: 'later' }),
    stalls({ horizon: '5y', period: '2027' }), stalls({ horizon: '1m', period: '2027-02' }), stalls({ period: '2026' }),
  ], [false, false, false, true, true, true]);

  // Spending: Dining went from about $100 a month to $200.
  const cats = [{ id: 'dine', kind: 'spend' }, { id: 'pay', kind: 'income' }];
  const tx = (date, amount, categoryId = 'dine') => ({ id: `${date}${amount}`, date, amount, categoryId });
  const txns = [tx('2026-09-15', -10000), tx('2026-10-15', -10000), tx('2026-11-15', -10000), tx('2026-12-05', -15000), tx('2026-12-20', -5000), tx('2026-12-21', 50000, 'pay')];
  const sp = spendingFor(txns, cats, ['dine'], '2026-12-29');
  eq('spending: last 30 days against the monthly average before', [sp.recent, sp.usual, sp.rising], [20000, 10000, true]);
  eq('a small rise isn\'t drift', spendingFor([...txns.slice(0, 3), tx('2026-12-05', -11000)], cats, ['dine'], '2026-12-29').rising, false);
  eq('no history from before, no judgment', spendingFor([tx('2026-12-05', -50000)], cats, ['dine'], '2026-12-29'), null);
  eq('a refund takes away from it', spendingFor([...txns, tx('2026-12-22', 8000)], cats, ['dine'], '2026-12-29').rising, false);
  eq('income categories can\'t strain a piece', spendingFor(txns, cats, ['pay'], '2026-12-29'), null);

  const all = drift({ life: [P('disc', { strainCats: ['dine'] }), P('calm', {}), P('gone', { status: 'retired', strainCats: ['dine'] }), plan], tasks: gym, transactions: txns }, cats, '2026-12-29');
  eq('drift lists each held piece with only what\'s drifting', all.map((d) => [d.piece.id, d.routines.length, !!d.spending]), [['disc', 1, true]]);
}

// Where tasks, plans and practices come from, and what needs you
{
  const today = '2026-12-16';
  const at = (key) => new Date(`${key}T12:00:00`).getTime();
  const F = (id, layer, over) => ({ id, kind: 'framework', layer, status: 'adopted', name: id, meaning: 'm', createdAt: 1, ...over });
  const P = (id, over) => ({ id, kind: 'plan', horizon: '1y', title: id, period: '2027', frameworkIds: ['bench'], status: 'active', createdAt: at('2026-10-01'), checkedAt: at('2026-11-01'), ...over });
  const life = [
    F('bench', 'center'), F('lend', 'principles', { conflictsWith: ['ready'] }), F('ready', 'principles', { conflictsWith: ['lend', 'loud'], createdAt: 2 }), F('ism', 'ism'),
    F('loud', 'principles', { status: 'retired' }), F('gone', 'principles', { deleted: true }),
    F('sweep', 'practices', { restsOn: ['bench', 'gone'], sourceIds: ['ism'] }), F('oil', 'practices', { restsOn: ['sweep', 'ready'] }),
    { id: 'old', kind: 'framework', type: 'moral', name: 'old', createdAt: 1 },
  ];
  const ids = (o) => [o.plans, o.practices, o.beliefs].map((list) => list.map((r) => r.id));
  const from = (rec) => ids(originsOf([...life, P('chair', { frameworkIds: ['sweep', 'old'] })], rec));
  eq('a task comes from its plan\'s beliefs, and those its practices rest on', from({ planIds: ['chair'] }), [['chair'], ['sweep'], ['bench', 'ism', 'old']]);
  eq('a routine comes from the practice it lives out, and that one\'s practice', from({ pieceIds: ['oil'] }), [[], ['oil', 'sweep'], ['bench', 'ism', 'ready']]);
  eq('a belief is named once, and one taken out is still named', from({ pieceIds: ['bench', 'loud'], planIds: ['chair'] })[2], ['bench', 'loud', 'ism', 'old']);
  eq('practices that rest on each other don\'t go round forever', ids(originsOf([F('a', 'practices', { restsOn: ['b'] }), F('b', 'practices', { restsOn: ['a'] })], { pieceIds: ['a'] })), [[], ['a', 'b'], []]);
  eq('links to what\'s deleted, or never was, are left out, and older tasks have none', [from({ pieceIds: ['gone', 'nope'], planIds: ['nope'] }), from({})], [[[], [], []], [[], [], []]]);
  eq('practices are on Plans; beliefs, open questions and older ones are on Magnetism', ['sweep', 'bench', 'old'].map((id) => pieceHome(life.find((r) => r.id === id))).concat(pieceHome(F('q', 'practices', { status: 'open' }))), ['plans', 'magnetism', 'magnetism', 'magnetism']);
  eq('a pair that conflicts is named once, however it\'s marked, and not with one taken out', [null, 'lend', 'ready'].map((off) => conflictPairs(life.map((r) => (r.id === off ? { ...r, conflictsWith: [] } : r))).map(([a, b]) => [a.id, b.id])), [[['lend', 'ready']], [['lend', 'ready']], [['lend', 'ready']]]);

  const daily = { unit: 'day', every: 1 };
  const data = {
    life: [...life, F('q', 'principles', { status: 'open' }), P('chair'), P('boat', { period: '2025' }), P('shed', { frameworkIds: ['ready'], period: 'later', horizon: '5y' }), P('new', { createdAt: at('2026-12-10') }), P('done', { status: 'done' })],
    tasks: [{ id: 's', title: 'Sweep', repeat: daily, on: today, repeatFrom: '2026-11-01', pieceIds: ['sweep'], createdAt: at('2026-11-01') }],
    moneyPlans: [], accounts: [], transactions: [],
  };
  const n = needsYou(data, [], today);
  eq('what needs you: the question, what\'s over, what drifts, what stalled and what conflicts', [n.question.piece.id, n.ended.map((p) => p.id), n.recheck.length, n.drifting.map((d) => d.piece.id), n.stalled.map((p) => p.id), n.pairs.length], ['q', ['boat'], 0, ['sweep'], ['chair'], 1]);
  const spaces = (s) => s.replaceAll('\u00a0', ' ');
  eq('said in words', waitingFor(n).map(spaces), ['this week\'s question', '1 plan whose time is over', '1 practice drifting', '1 stalled plan', '1 pair of beliefs that conflicts']);
  eq('and in a line, the first two and how many more', spaces(needWords(n)), 'this week\'s question, 1 plan whose time is over and 3 more');
  const changed = needsYou({ ...data, life: data.life.map((r) => (r.id === 'bench' ? { ...r, changedAt: at('2026-12-15') } : r)) }, [], today);
  eq('a plan to check isn\'t named again as stalled', [changed.recheck.map((x) => x.plan.id), changed.stalled], [['chair', 'boat', 'new'], []]);
  eq('a plan with a linked task just done isn\'t stalled', needsYou({ ...data, tasks: [{ id: 't', title: 'Cut', planIds: ['chair'], doneAt: at('2026-12-15') }] }, [], today).stalled, []);
  const noted = needsYou({ ...data, life: [F('q', 'principles', { status: 'open' }), { id: 'r', kind: 'reflection', week: '2026-12-14', pieceId: 'q', note: 'n' }], tasks: [] }, [], today);
  eq('a question already noted isn\'t waiting, but is still there to change', [noted.question.piece.id, waitingFor(noted), needWords(noted)], ['q', [], '']);
  eq('with nothing saved, nothing needs you', [waitingFor(needsYou({ life: [], tasks: [], moneyPlans: [], accounts: [], transactions: [] }, [], today)), needWords(needsYou({ life: [], tasks: [], moneyPlans: [], accounts: [], transactions: [] }, [], today))], [[], '']);
}

// Importing Magnetism pieces
{
  let n = 0;
  const newId = () => `new${++n}`;
  const existing = [
    { id: 'old', kind: 'framework', type: 'moral', name: 'Keep  my word', meaning: 'I do what I say.', createdAt: 1 },
    { id: 'plan', kind: 'plan', horizon: '1y', title: 'P', period: '2027', frameworkIds: ['old'], status: 'active', createdAt: 1 },
    { id: 't0', kind: 'test', situation: 'Already here', marks: { old: 'fits' } },
  ];
  eq('a file that isn\'t Magnetism is refused', [!!readPiecesImport('nope').error, !!readPiecesImport('{"pieces":[]}').error, !!readPiecesImport('{"bearings":"magnetism","version":2,"pieces":[]}').error, !!readPiecesImport('{"bearings":"magnetism","pieces":[]}').data], [true, true, true, true]);
  const file = {
    bearings: 'magnetism', version: 1,
    pieces: [
      { key: 'src', layer: 'ism', status: 'adopted', name: 'Source A', meaning: 'Example text.' },
      { key: 'reason', layer: 'root', status: 'adopted', name: 'Root A', meaning: 'Example text.', why: 'Because.', comesFrom: ['src', 'reason', 'Nothing here'] },
      { key: 'word', layer: 'principles', status: 'adopted', name: 'keep my word', meaning: 'What I say, I do.', restsOn: ['reason'], comesFrom: ['reason'] },
      { key: 'pay', layer: 'principles', status: 'retired', name: 'Early bird', meaning: 'Example text.', retiredReason: 'No longer used', conflictsWith: ['word'] },
      { key: 'q', layer: 'theology', status: 'open', name: 'Open question?' },
    ],
    tests: [
      { situation: 'A promise to help', decision: 'Keep it', marks: { word: 'fits', 'Source A': 'strains', ghost: 'fits' } },
      { situation: 'already here', marks: { word: 'fits' } },
      { situation: 'No marks', marks: { ghost: 'fits' } },
    ],
  };
  const plan = planPiecesImport(existing, file, newId, 1000);
  eq('import adds new pieces and updates one matched by name', [plan.problems, plan.add.map((r) => r.name), plan.update.map((r) => [r.id, r.name, r.layer, 'type' in r])],
    [[], ['Source A', 'Root A', 'Early bird', 'Open question?'], [['old', 'keep my word', 'principles', false]]]);
  const get = (name) => [...plan.add, ...plan.update].find((r) => r.name === name);
  eq('refs resolve by key; self, unknown and non-source sources are left out', [get('Root A').sourceIds, get('keep my word').restsOn, get('keep my word').sourceIds], [['new1'], ['new2'], []]);
  eq('a changed piece is marked changed, so plans on it get flagged', get('keep my word').changedAt, 1000);
  eq('a retired piece keeps its reason', [get('Early bird').status, get('Early bird').retiredReason, get('Early bird').retiredAt], ['retired', 'No longer used', 1000]);
  eq('tests: marks by key or name, unknown dropped, ones already there skipped', [plan.tests.map((t) => [t.situation, t.marks]), plan.skippedTests], [[['A promise to help', { old: 'fits', new1: 'strains' }]], 1]);
  eq('warnings name what was left out', plan.warnings.length, 5);
  const bad = planPiecesImport(existing, { bearings: 'magnetism', pieces: [{ name: 'A', layer: 'nowhere', meaning: 'x' }, { name: '', layer: 'root' }, { name: 'B', layer: 'root' }, { name: 'C', layer: 'root', meaning: 'x' }, { name: 'c', layer: 'root', meaning: 'y' }] }, newId);
  eq('problems block the import', [bad.problems.length, bad.add.length], [4, 0]);
  const again = planPiecesImport([...existing.filter((r) => r.id !== 'old'), ...plan.add, ...plan.update, ...plan.tests], file, newId, 2000);
  eq('importing the same file again adds nothing and changes nothing', [again.add.length, again.update.length, again.update.filter((r) => r.changedAt === 2000).length, again.tests.length], [0, 5, 0, 0]);
}

// Putting a checked-off task back takes its next copy away only if nobody touched it
eq('an untouched next copy can go; a changed, done or deleted one stays', [
  untouchedCopy({ createdAt: 5, updatedAt: 5 }), untouchedCopy({ createdAt: 5, updatedAt: 9 }),
  untouchedCopy({ createdAt: 5, updatedAt: 5, doneAt: 7 }), untouchedCopy({ createdAt: 5, updatedAt: 5, deleted: true }), untouchedCopy(null),
], [true, false, false, false, false]);

// Settings changed on two devices merge setting by setting
{
  const base = { id: 'settings', checkIn: 360, lockAfter: 15, updatedAt: 100, at: { checkIn: 100, lockAfter: 100 } };
  const phone = { ...base, checkIn: 420, updatedAt: 200, at: { ...base.at, checkIn: 200 } };
  const laptop = { ...base, lockAfter: 5, updatedAt: 300, at: { ...base.at, lockAfter: 300 } };
  const both = mergeSettings(phone, laptop);
  eq('a setting changed on each device: both stay', [both.checkIn, both.lockAfter, both.updatedAt, both.at], [420, 5, 300, { checkIn: 200, lockAfter: 300 }]);
  eq('either way round gives the same settings', sameRecord(mergeSettings(laptop, phone), both), true);
  eq('the same setting on both: the later change wins', mergeSettings({ ...phone, checkIn: 480, at: { ...phone.at, checkIn: 250 } }, phone).checkIn, 480);
  eq('once merged, merging again changes nothing', [sameRecord(mergeSettings(phone, both), both), sameRecord(mergeSettings(both, laptop), both)], [true, true]);
  const old = { id: 'settings', checkIn: 390, google: true, updatedAt: 500 };
  eq('settings saved before per-setting times go by the record time', [mergeSettings(old, phone).checkIn, mergeSettings(old, phone).google, mergeSettings(old, { ...phone, at: { ...phone.at, checkIn: 600 } }).checkIn], [390, true, 420]);
  // One that was never changed doesn't undo a change, however late the record it's in was saved.
  const untouched = { id: 'settings', checkIn: 360, lockAfter: 5, updatedAt: 900, at: { lockAfter: 900 } };
  const won = mergeSettings(untouched, { ...phone, lockAfter: 15 });
  eq('a setting never changed gives way to a change', [won.checkIn, won.lockAfter, mergeSettings({ id: 'settings', checkIn: 360, updatedAt: 900 }, phone).checkIn], [420, 5, 420]);
  eq('and the change counts as later on version 38 too', won.at.checkIn, 901);
  eq('the highest format counts, whichever settings were saved later', [mergeSettings({ ...phone, format: 2 }, laptop).format, mergeSettings({ ...phone, format: 2 }, { ...laptop, format: 3 }).format, mergeSettings({ ...phone, format: 'x' }, laptop).format, 'format' in mergeSettings(phone, laptop)], [2, 3, 1, false]);
  // Every pair of these gives the same either way round, and stays put when merged with either again.
  const kinds = [base, phone, laptop, old, untouched, { id: 'settings', updatedAt: 700 }, { ...untouched, checkIn: 333 }, { ...untouched, checkIn: 334, at: {} }, { ...untouched, at: { checkIn: 0, lockAfter: 1 } }];
  const off = kinds.flatMap((a, i) => kinds.map((b, j) => {
    const m = mergeSettings(a, b);
    return sameRecord(m, mergeSettings(b, a)) && sameRecord(m, mergeSettings(m, a)) && sameRecord(m, mergeSettings(b, m)) ? '' : `${i} with ${j}`;
  })).filter(Boolean);
  eq('settings merge the same way round and round', off, []);
  eq('a tie goes the same way on both devices', [mergeSettings({ id: 's', a: 1, updatedAt: 9 }, { id: 's', a: 2, updatedAt: 9 }).a, mergeSettings({ id: 's', a: 2, updatedAt: 9 }, { id: 's', a: 1, updatedAt: 9 }).a], [2, 2]);
}

// A changed day of a repeating event keeps only what's different, so the series still reaches it
{
  const series = { title: 'Practice', categoryId: 'fit', start: 900, end: 1020 };
  eq('a day change keeps only what differs', [
    dayChange(series, { title: 'Practice', categoryId: 'fit', start: 960, end: 1080 }),
    dayChange(series, { title: 'Practice', categoryId: 'fit', start: 900, end: 1020 }),
    dayChange({ title: 'Run', start: 400, end: 460 }, { title: 'Run', categoryId: null, start: 400, end: 480 }),
  ], [{ start: 960, end: 1080 }, null, { end: 480 }]);
  eq('changing the series lets go of old full copies, keeps real changes and cancelled days', followSeries({
    '2026-12-08': { title: 'Practice', categoryId: 'fit', start: 960, end: 1080 },
    '2026-12-09': { title: 'Practice', categoryId: 'fit', start: 900, end: 1020 },
    '2026-12-10': { cancelled: true },
  }, series), { '2026-12-08': { start: 960, end: 1080 }, '2026-12-10': { cancelled: true } });
  const moved = { ...series, start: 960, end: 1080, exceptions: followSeries({ '2026-12-09': { title: 'Scrimmage', categoryId: 'fit', start: 900, end: 1020 } }, series) };
  eq('so a later time change reaches a day whose name was changed', eventOccurrences([{ ...moved, id: 'p', repeat: { unit: 'week', every: 1, days: [3] }, startDate: '2026-12-02' }], '2026-12-09').map((o) => [o.title, o.start, o.end]),
    [['Scrimmage', 960, 1080]]);
  eq('a day back to the series has no change left', [withDayChange({ a: { start: 1 } }, 'a', null), withDayChange({}, 'b', { end: 2 })], [{}, { b: { end: 2 } }]);
}

// Holidays
{
  eq('Easter by the computus', ['2024', '2025', '2026', '2027', '2028', '2038'].map((y) => easter(Number(y))),
    ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16', '2038-04-25']);
  const names = (d) => holidaysOn(d).map((h) => h.name);
  eq('no school breaks until some are typed in', [names('2026-11-25'), names('2026-07-03')], [[], ['Independence Day (observed)']]);
  const typed = parseSchoolDays('  2026-12-23 to 2027-01-02   Winter Break \n\n7/3/2026 School closed\r\n2026-11-25 thru 2026-11-29: Fall Break\n3/14/2027 \u2013 3/20/2027, Spring Break');
  eq('school breaks as typed, in date order', typed, { days: [['2026-07-03', '2026-07-03', 'School closed'], ['2026-11-25', '2026-11-29', 'Fall Break'], ['2026-12-23', '2027-01-02', 'Winter Break'], ['2027-03-14', '2027-03-20', 'Spring Break']], error: '' });
  eq('school breaks written out read back the same', parseSchoolDays(schoolDaysText(typed.days)).days, typed.days);
  eq('school breaks that can\'t be read are turned down', ['Winter break', '2026-02-30 Oops', '2026-12-24', '2027-01-04 to 2026-12-24 Back', '2026-01-01 to 2027-01-01 Year', '2026-12-24 2027-01-04 Break', '2026-12-24 to January 4 Break', '2026-12-24 to 2027-02-31 Break', '13/1/2026 Break', `2026-12-24 ${'x'.repeat(61)}`, '2026-12-245 Break', '2026-12-24 (Thu) to 2027-01-04 Break', '12/24/2026 & 12/25/2026 Closed', '2026-11-23 - 27 Fall', '11/23/2026 - Nov 27 Fall', '12/24/2026 thru 1/4 Break', '2026-12-24 - Jan 4th Break', '2026-12-24 and 12/25 Closed'].map((t) => !!parseSchoolDays(t).error && !parseSchoolDays(t).days.length), Array(18).fill(true));
  eq('names with numbers in them are fine', parseSchoolDays('2027-03-12 1/2 day\n2027-03-13 - 5th grade day\n2026-12-23 -> 2027-01-02 2026-27 break\n2026-09-11 Patriot Day 9/11\n2026-12-19 to 2027-01-03 Winter, back 1/4\n2027-02-01 - 2 hour delay').days.map((d) => d.slice(1)), [['2026-09-11', 'Patriot Day 9/11'], ['2027-01-03', 'Winter, back 1/4'], ['2027-01-02', '2026-27 break'], ['2027-02-01', '2 hour delay'], ['2027-03-12', '1/2 day'], ['2027-03-13', '5th grade day']]);
  eq('nothing typed clears them', parseSchoolDays(' \n '), { days: [], error: '' });
  const [a, b, c, x] = ['a', 'b', 'c', 'x'].map((n, i) => [`2027-01-0${i + 1}`, `2027-01-0${i + 1}`, n]);
  eq('added and taken out here, on top of what was saved since', breaksOnTop([a, b], [x, a], [a, b, c]), [a, c, x]);
  eq('taken out there, it stays out', breaksOnTop([a, b], [a, b, x], [b]), [b, x]);
  eq('added in both places, it\'s there once', [breaksOnTop([], [a], [a]), breaksOnTop([a], [], [a])], [[a], []]);
  eq('damaged school breaks are left out', goodBreaks([['2026-12-24', '2027-01-04', 'Ok'], ['x', 'y', 'z'], null, ['2026-12-24', '9999-01-04', 'Long'], ['2026-12-24', '2026-12-24', ''], 'no']), [['2026-12-24', '2027-01-04', 'Ok']]);
  useSchoolDays(typed.days);
  eq('federal holidays by rule, 2026', ['2026-01-19', '2026-02-16', '2026-05-25', '2026-09-07', '2026-10-12', '2026-11-26'].map((d) => names(d)[0]),
    ['Martin Luther King Jr. Day', "Presidents' Day", 'Memorial Day', 'Labor Day', 'Columbus Day', 'Thanksgiving']);
  eq('federal holidays by rule, 2027', ['2027-01-18', '2027-02-15', '2027-05-31', '2027-09-06', '2027-10-11', '2027-11-25'].map((d) => names(d)[0]),
    ['Martin Luther King Jr. Day', "Presidents' Day", 'Memorial Day', 'Labor Day', 'Columbus Day', 'Thanksgiving']);
  eq('a Saturday holiday is observed the Friday before', [names('2026-07-04'), names('2026-07-03')], [['Independence Day'], ['Independence Day (observed)', 'School closed']]);
  eq("New Year's Day on a Saturday is observed the last day of the year before", names('2027-12-31'), ["New Year's Day (observed)", "New Year's Eve"]);
  eq('a Sunday holiday is observed the Monday after', names('2027-07-05'), ['Independence Day (observed)']);
  eq('daylight saving and Mother\'s and Father\'s Day', [names('2026-03-08'), names('2026-11-01'), names('2026-05-10'), names('2026-06-21')],
    [['Daylight saving starts, clocks forward'], ['Daylight saving ends, clocks back'], ["Mother's Day"], ["Father's Day"]]);
  eq('Christian holidays follow Easter', [names('2027-02-10'), names('2027-03-21'), names('2027-03-26')], [['Ash Wednesday'], ['Palm Sunday'], ['Good Friday']]);
  eq('school breaks cover every day, across the new year', [names('2026-11-25'), names('2027-01-01')[1], names('2027-03-16'), names('2027-03-22')],
    [['Fall Break'], 'Winter Break', ['Spring Break'], []]);
  eq('one line per day, federal first', holidayLine('2026-12-25'), 'Christmas Day · Winter Break');
  eq('a plain day has none', [holidayLine('2026-12-22'), holidaysOn('2026-12-22').length], ['', 0]);
  useSchoolDays(null);
  eq('locked, or cleared, school breaks are gone', [names('2026-11-25'), holidayLine('2026-12-25')], [[], 'Christmas Day']);
}

// A new event's times
{
  eq('a new event today starts at the next half hour, not before 9am',
    [defaultStart('2026-12-07', '2026-12-07', 14 * 60 + 10), defaultStart('2026-12-07', '2026-12-07', 14 * 60 + 30), defaultStart('2026-12-07', '2026-12-07', 7 * 60)],
    [14 * 60 + 30, 15 * 60, 9 * 60]);
  eq('a new event on another day starts at 9am', defaultStart('2026-12-08', '2026-12-07', 14 * 60), 9 * 60);
  eq('moving the start keeps the length, up to the end of the day',
    [keepLength(9 * 60, 10 * 60 + 30, 13 * 60), keepLength(9 * 60, 10 * 60, 23 * 60 + 30), keepLength(600, 600, 700)],
    [14 * 60 + 30, 1435, 760]);
}

// Saying on Today when Google or sync has stopped
{
  eq('Google: nothing to say when signed in or off', [googleLine({ calendar: true, calendarKey: true }), googleLine({})], ['', '']);
  eq('Google: names what needs a sign-in', googleLine({ calendar: true, alerts: true, school: true }),
    'Sign in to Google to keep your calendar, bank alerts and school email up to date on this device.');
  eq('Google: calendar signed in, Gmail not', googleLine({ calendar: true, calendarKey: true, school: true }),
    'Sign in to Google to keep school email up to date on this device.');
  const at = (h, m) => new Date(2026, 11, 7, h, m).getTime();
  eq('sync: off and fine, or a short spell offline, says nothing',
    [syncLine({ on: false }, at(12, 0), '2026-12-07'), syncLine({ on: true, problem: 'offline', lastOk: at(11, 45), problemAt: at(11, 50) }, at(12, 0), '2026-12-07')], ['', '']);
  eq('sync: failing a while says since when, and what waits',
    syncLine({ on: true, problem: 'server', lastOk: at(9, 10), problemAt: at(9, 20), waiting: 4 }, at(12, 0), '2026-12-07'),
    "Sync hasn't worked since 9:10am. 4 changes are waiting to go out. Bearings keeps trying.");
  eq('sync: since another day', syncLine({ on: true, problem: 'offline', lastOk: at(9, 0) - 86400000, waiting: 0 }, at(12, 0), '2026-12-07'),
    "Sync hasn't worked since Dec 6 at 9am. Bearings keeps trying.");
  eq('sync: never started, the server is taken', syncLine({ on: false, problem: 'taken' }, at(12, 0), '2026-12-07'), '');
  eq('sync: stopped', syncLine({ on: false, problem: 'erased' }, at(12, 0), '2026-12-07'), 'Sync stopped on this device. Settings says why.');
  eq('sync: quiet for half an hour', SYNC_QUIET, 1800000);
}

// Plans at 5 years, 1 year and 1 month
{
  eq('plan times in words', [periodLabel({ horizon: '5y', period: '2031' }), periodLabel({ horizon: '1y', period: '2027' }), periodLabel({ horizon: '1m', period: '2027-01' })], ['By 2031', '2027', 'January 2027']);
  const m = periodChoices('1m', '2026-12-10');
  const y = periodChoices('1y', '2026-12-10');
  const y2 = periodChoices('1y', '2027-03-01');
  eq('time choices: months from now, next year first in December', [m.list.map((o) => o.value), m.pick, y.pick, y2.pick, periodChoices('5y', '2026-12-10').pick], [['2026-12', '2027-01', '2027-02', '2027-03'], '2026-12', '2027', '2027', '2031']);
  eq('a plan\'s time is over once its month or year has passed', [
    periodEnded({ horizon: '1m', period: '2026-11' }, '2026-12-01'), periodEnded({ horizon: '1m', period: '2026-12' }, '2026-12-31'),
    periodEnded({ horizon: '1y', period: '2026' }, '2027-01-01'), periodEnded({ horizon: '5y', period: '2031' }, '2031-12-31'),
  ], [true, false, true, false]);
  eq('carrying a plan on moves it to the next month or year, never before now', [
    carriedPeriod({ horizon: '1m', period: '2026-12' }, '2027-01-02'), carriedPeriod({ horizon: '1m', period: '2026-09' }, '2027-01-02'),
    carriedPeriod({ horizon: '1y', period: '2026' }, '2027-01-02'), carriedPeriod({ horizon: '5y', period: '2026' }, '2028-01-02'),
  ], ['2027-01', '2027-01', '2027', '2028']);
  const recs = [
    { id: 'f1', kind: 'framework', name: 'Kindness' }, { id: 'f2', kind: 'framework', type: 'moral', name: 'Stoicism' }, { id: 'f3', kind: 'framework', name: 'Gone', deleted: true },
    { id: 'a', kind: 'plan', horizon: '1m', title: 'Jan', period: '2027-01', frameworkIds: ['f1'], createdAt: 2 },
    { id: 'b', kind: 'plan', horizon: '1m', title: 'Dec', period: '2026-12', frameworkIds: ['f3'], createdAt: 3 },
    { id: 'c', kind: 'plan', horizon: '1m', title: 'Nov', period: '2026-11', frameworkIds: ['f1'], createdAt: 1 },
    { id: 'd', kind: 'plan', horizon: '1m', title: 'Old', period: '2026-10', status: 'done' },
    { id: 'e', kind: 'plan', horizon: '1y', title: 'Year', period: '2027', deleted: true },
  ];
  const gaps = planGaps(recs, '2026-12-10');
  eq('gaps: time over, no live framework, unused frameworks', [gaps.ended.map((p) => p.id), gaps.noFramework.map((p) => p.id), gaps.unused.map((f) => f.id)], [['c'], ['b'], ['f2']]);
  eq('a plan needs a span, a name and a time', [planError({ horizon: 'x', title: 'a', period: '1' }) !== '', planError({ horizon: '1y', title: ' ', period: '2027' }) !== '', planError({ horizon: '1y', title: 'a', period: '' }) !== '', planError({ horizon: '1y', title: 'a', period: '2027' })], [true, true, true, '']);
  const dec = (d) => new Date(2026, 11, d, 12).getTime();
  const tasks = [
    { id: 't1', title: 'Workout', repeat: { unit: 'day', every: 1 }, planIds: ['p'], doneAt: dec(8) },
    { id: 't2', title: 'Workout', repeat: { unit: 'day', every: 1 }, planIds: ['p'], doneAt: dec(9) },
    { id: 't0', title: 'Workout', repeat: { unit: 'day', every: 1 }, planIds: ['p'], doneAt: new Date(2026, 10, 30, 12).getTime() },
    { id: 't3', title: 'Workout', repeat: { unit: 'day', every: 1 }, planIds: ['p'], doneAt: null },
    { id: 't4', title: 'Sign the lease', planIds: ['p'], doneAt: dec(5) },
    { id: 't5', title: 'Boxes', planIds: ['p'], doneAt: null },
    { id: 't6', title: 'Other', planIds: ['q'], doneAt: null },
    { id: 't7', title: 'Gone', planIds: ['p'], deleted: true },
  ];
  const prog = taskProgress('p', tasks, '2026-12', (t) => !!t.repeat);
  eq('task progress: a repeating series counts this month, one-time tasks done or not', prog.map((g) => [g.title, g.repeating, g.doneThisMonth, g.done && !g.open]), [['Workout', true, 2, false], ['Boxes', false, 0, false], ['Sign the lease', false, 1, true]]);
  eq('linking and unlinking a plan keeps other links', [withPlan({ planIds: ['q'] }, 'p', true).planIds, withPlan({ planIds: ['q', 'p'] }, 'p', false).planIds, withPlan({}, 'p', true).planIds], [['q', 'p'], ['q'], ['p']]);
}

// Plans built on a framework that changed
{
  const fw = { id: 'f1', kind: 'framework', type: 'belief', name: 'Keep my word', meaning: 'A', inLife: '' };
  eq('a framework changes when its words do, not when it is only saved', [frameworkChanged(fw, { ...fw }), frameworkChanged(fw, { ...fw, meaning: 'B' }), frameworkChanged(fw, { ...fw, inLife: undefined })], [false, true, false]);
  const fws = [{ ...fw, changedAt: 200 }, { id: 'f2', kind: 'framework', name: 'Health', changedAt: 50 }];
  const plan = (over) => ({ id: 'p', kind: 'plan', frameworkIds: ['f1', 'f2'], createdAt: 100, ...over });
  eq('changed since the plan was made or last checked', [changedUnder(plan({}), fws).map((f) => f.id), changedUnder(plan({ checkedAt: 300 }), fws), changedUnder(plan({ frameworkIds: ['f2'] }), fws)], [['f1'], [], []]);
  const recs = [...fws, { id: 'p1', kind: 'plan', horizon: '1y', title: 'Plan', period: '2027', frameworkIds: ['f1'], createdAt: 100, status: 'active' }];
  eq('needs a look lists plans to re-check', planGaps(recs, '2026-12-12').recheck.map((r) => [r.plan.id, r.fws.map((f) => f.name)]), [['p1', ['Keep my word']]]);
}

// Records
{
  eq('record fields are tidied, long ones keep their lines', [cleanField('  Jane   Q  Doe ', 'text'), cleanField(' 12 Main St \r\n\n  Springfield,  IL ', 'long')], ['Jane Q Doe', '12 Main St\nSpringfield, IL']);
  eq('record names: main field, or the group for one-record groups', [recordTitle({ group: 'ids', fields: { kind: 'Passport' } }), recordTitle({ group: 'ids', fields: {} }), recordTitle({ group: 'personal', fields: { name: 'X' } })], ['Passport', 'Unnamed ID or document', 'Personal details']);
  eq('dated spans in words', [spanWord({ from: '2023-08', to: null }), spanWord({ from: '2020-01', to: '2023-07' }), spanWord({})], ['Aug 2023 to now', 'Jan 2020 to Jul 2023', '']);
  const addr = groupOf('addresses');
  eq('a record needs its main field, and sensible dates', [
    recordError(addr, {}, '2020-01', null) !== '', recordError(addr, { address: 'x' }, '', null) !== '', recordError(addr, { address: 'x' }, '2020-05', '2020-01') !== '',
    recordError(addr, { address: 'x' }, '2020-01', null), recordError(groupOf('personal'), {}, null, null) !== '', recordError(groupOf('personal'), { eyes: 'Brown' }, null, null),
  ], [true, true, true, '', true, '']);
  const recs = [
    { id: 'a', kind: 'record', group: 'addresses', fields: { address: 'Old' }, from: '2018-03', to: '2021-06' },
    { id: 'b', kind: 'record', group: 'addresses', fields: { address: 'Now' }, from: '2022-01', to: null },
    { id: 'c', kind: 'record', group: 'addresses', fields: { address: 'Mid' }, from: '2021-07', to: '2021-09' },
    { id: 'd', kind: 'record', group: 'addresses', fields: { address: 'Gone' }, from: '2010-01', deleted: true },
    { id: 'e', kind: 'record', group: 'nope', fields: {} },
  ];
  eq('dated records newest first, ongoing on top', recordsIn(recs, 'addresses').map((r) => r.id), ['b', 'c', 'a']);
  const list = recordsIn(recs, 'addresses');
  eq('history gaps are the months nobody covers', historyGaps(list, '2018-03', '2026-12-10').map(gapWord), ['Oct 2021 to Dec 2021']);
  const c = historyCheck(list, '2026-12-10');
  eq('history goes back to the first record, in whole years', [c.since, c.years, c.gaps.length], ['2018-03', 8, 1]);
  eq('hidden values show only dots', [masked('123456789'), masked('12'), masked('')], ['••••••••', '••••', '']);
  eq('dates copy the way forms want them', [copied({ type: 'date' }, '1990-01-02'), copied({ type: 'month' }, '2020-07'), copied({ type: 'text' }, 'x')], ['01/02/1990', '07/2020', 'x']);
}

// School email
{
  eq('a sender shows by name, or by address without one', [senderName('"Jane Doe" <jdoe@school.edu>'), senderName('Advising Center <advising@school.edu>'), senderName('jdoe@school.edu'), senderName('<x@school.edu>'), senderName('')], ['Jane Doe', 'Advising Center', 'jdoe@school.edu', 'x@school.edu', 'Someone']);
  eq('a label link writes spaces as +', [gmailLabelLink('School'), gmailLabelLink(' My  mail ')], ['https://mail.google.com/mail/#label/School', 'https://mail.google.com/mail/#label/My+mail']);
  eq('label names are tidied', [cleanLabel('  School  '), cleanLabel('')], ['School', '']);
  eq('unread count in words', [unreadText(1), unreadText(4)], ['1 unread school email', '4 unread school emails']);
}

/* ---------- Notifications ---------- */

// Web Push encryption, against the example in RFC 8291 (Appendix A), then a round trip.
async function pushChecks() {
  const sub = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const uaPrivate = fromB64url('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94');
  const fixed = {
    privateKey: fromB64url('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
    publicKey: fromB64url('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'),
    salt: fromB64url('DGv6ra1nlYgDCS1FRnbzlw'),
  };
  const text = 'When I grow up, I want to be a watermelon';
  const out = await encryptFor(sub, text, fixed);
  eq('push: matches the RFC 8291 example', b64url(out),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  eq('push: the browser can read it', await decryptAs(uaPrivate, sub, out), text);
  const random = await encryptFor(sub, '{"id":"x"}');
  eq('push: a fresh key each time, still readable', [await decryptAs(uaPrivate, sub, random), b64url(random.slice(0, 16)) !== b64url(fixed.salt)], ['{"id":"x"}', true]);

  const keys = await newVapidKeys();
  const header = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://example.test/', 1_000_000_000_000);
  const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  const [h, c, sig] = jwt.split('.');
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(c)));
  const pub = await crypto.subtle.importKey('raw', fromB64url(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(sig), new TextEncoder().encode(`${h}.${c}`));
  eq('push: signed note is valid and names the push service', [valid, claims.aud, claims.exp, k === keys.publicKey], [true, 'https://fcm.googleapis.com', 1_000_000_000 + 12 * 3600, true]);
  eq('push: only real push services', ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/abc', 'https://wns2-by3p.notify.windows.com/w/?token=1', 'https://evil.test/x', 'http://fcm.googleapis.com/x', 'nonsense'].map(pushHostOk), [true, true, true, false, false, false]);
}

async function notifyChecks() {
  // Monday Dec 7 2026, 8:00am here.
  const now = new Date(2026, 11, 7, 8, 0).getTime();
  const t = (d, min) => { const [y, m, day] = d.split('-').map(Number); return new Date(y, m - 1, day, 0, min).getTime(); };
  const base = { settings: { checkIn: 360 }, events: [], tasks: [], moneyPlans: [], transactions: [] };
  const only = (list, kind) => list.filter((r) => r.kind === kind);

  const plain = reminderList(base, now);
  const checks = only(plain, 'checkIn');
  eq('check-ins: 6am on the next 14 days, today\'s already past', [checks.length, checks[0].at, checks[0].id], [13, t('2026-12-08', 360), 'checkin:2026-12-08']);
  eq('drift check 3 days out, on the hour', only(plain, 'drift').map((r) => r.at), [t('2026-12-10', 480)]);

  const ev = reminderList({ ...base, events: [shift({ start: 600, end: 660 })] }, now);
  const evs = only(ev, 'event');
  eq('events: an hour before, each day it happens, from now on', [evs[0].at, evs[0].id, evs.length], [t(MON, 540), `event:e1:${MON}:600`, 10]);
  eq('an event starting within the hour already passed its alert', only(reminderList({ ...base, events: [shift({ start: 520, end: 600 })] }, now), 'event')[0].at, t('2026-12-08', 460));

  const ts = task({ id: 'ts', timeSensitive: true, minutes: 30, scheduled: { date: MON, start: 600 } });
  const tl = reminderList({ ...base, tasks: [ts, task({ id: 'plain', scheduled: { date: MON, start: 600 } })] }, now);
  eq('time-sensitive task: an hour before, and 30 minutes after its time ends', [only(tl, 'task').map((r) => r.at), only(tl, 'missed').map((r) => r.at)], [[t(MON, 540)], [t(MON, 660)]]);
  eq('done tasks and ordinary tasks get none', only(reminderList({ ...base, tasks: [{ ...ts, doneAt: 1 }] }, now), 'missed'), []);
  const due = reminderList({ ...base, tasks: [task({ id: 'd1', timeSensitive: true, deadline: { date: '2026-12-09', min: 1020 } }), task({ id: 'd2', timeSensitive: true, deadline: { date: '2026-12-09', min: null } })] }, now);
  eq('deadlines: an hour before a set time, 9am on a day with no time', [only(due, 'due').map((r) => r.at), only(due, 'dueToday').map((r) => r.at)], [[t('2026-12-09', 960)], [t('2026-12-09', 540)]]);

  const bill = { id: 'b1', kind: 'bill', name: 'Phone', amount: 5000, repeat: { unit: 'month', every: 1 }, from: '2026-11-12', key: 'phone co' };
  const bl = reminderList({ ...base, moneyPlans: [bill] }, now);
  eq('bills: 9am the day before', only(bl, 'bill').map((r) => [r.id, r.at]), [['bill:b1:2026-12-12', t('2026-12-11', 540)]]);
  const paid = { id: 'x', accountId: 'a', date: '2026-12-06', amount: -5000, description: 'PHONE CO PAYMENT' };
  eq('a paid bill gets none', only(reminderList({ ...base, moneyPlans: [bill], transactions: [paid] }, now), 'bill'), []);
  eq('a bill checked off by hand gets none', only(reminderList({ ...base, moneyPlans: [bill], tasks: [task({ id: 'r', reminderKey: 'bill|b1|2026-12-12', doneAt: 1 })] }, now), 'bill'), []);

  const off = reminderList({ ...base, settings: { checkIn: 360, notifyKinds: { checkIn: false, drift: false } }, events: [shift()] }, now);
  eq('kinds turned off are left out', [only(off, 'checkIn').length, only(off, 'drift').length, only(off, 'event').length > 0], [0, 0, true]);
  eq('soonest first', plain.every((r, i) => i === 0 || plain[i - 1].at <= r.at), true);

  const key = cx.toB64(cx.randomBytes(32));
  const box = await seal(key, 'bill');
  eq('sealed words hide what they say', atob(box.ct).includes('bill'), false);
  eq('every kind of reminder is the same size', new Set((await Promise.all(Object.keys(TEXTS).map((k) => seal(key, k)))).map((b) => b.ct.length)).size, 1);
  eq('sealed words open with the key', (await unseal(key, box)).b, TEXTS.bill);
  eq('no reminder text gives details', Object.values(TEXTS).every((x) => !/\$|\d{1,2}(am|pm)/.test(x)), true);
}

// The server's notification side, with sending faked.
async function notifyServerChecks() {
  const db = new MemoryDb();
  const send = (route, body, now) => sendTo(db, route, body, now);
  const A = 'token-a-'.padEnd(43, 'a');
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/dev1', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const box = { iv: 'aXY=', ct: 'Y3Q=' };
  eq('notify: needs the token', (await send('notify/key', { token: A })).body.error, 'unclaimed');
  await send('claim', { token: A });
  const k1 = (await send('notify/key', { token: A })).body.key;
  eq('notify: one server key, kept', [fromB64url(k1).length, (await send('notify/key', { token: A })).body.key === k1], [65, true]);
  eq('notify: other addresses refused', (await send('notify/on', { token: A, device: 'd1', sub: { ...sub, endpoint: 'https://evil.test/x' } })).status, 400);
  eq('notify: subscribe', (await send('notify/on', { token: A, device: 'd1', sub })).body.ok, true);
  await send('notify/on', { token: A, device: 'd2', sub: { ...sub, endpoint: 'https://fcm.googleapis.com/fcm/send/dev2' } });
  const T = 1_800_000_000_000;
  const items = [{ id: 'a', at: T + 60000, ...box }, { id: 'b', at: T + 120000, ...box }, { id: 'old', at: T - LATE_LIMIT - 1, ...box }];
  eq('notify: bad lists refused', (await send('notify/plan', { token: A, items: [{ id: 'x', at: 'soon', ...box }] })).status, 400);
  eq('notify: plan', (await send('notify/plan', { token: A, items })).body.count, 3);
  eq('notify: next due is the earliest', nextDue(db), T - LATE_LIMIT - 1);
  const first = takeDue(db, T + 60000);
  eq('notify: due ones go, too-late ones are dropped quietly', first.due.map((m) => m.id), ['a']);
  const got = [];
  const fake = (gone) => async (s, payload) => { got.push([s.endpoint.slice(-4), JSON.parse(payload).id]); return s.endpoint.endsWith(gone) ? { result: 'gone', status: 410, reason: 'Unregistered' } : { result: 'ok', status: 201 }; };
  const res = await deliver(db, first, fake('dev2'));
  eq('notify: sent to each device; a gone address is forgotten', [got, res], [[['dev1', 'a'], ['dev2', 'a']], { ok: 1, gone: 1 }]);
  const st1 = (await send('notify/status', { token: A, device: 'd1' })).body;
  const { at: _at, ...st2 } = (await send('notify/status', { token: A, device: 'd2' })).body.last;
  eq('notify: how the last send went is kept per device', [st1.on, st1.last.status, st2], [true, 201, { result: 'gone', status: 410, reason: 'Unregistered', host: 'fcm.googleapis.com' }]);
  eq('notify: sent once, even when the same list comes again', [(await send('notify/plan', { token: A, items })).body.ok, takeDue(db, T + 60000).due], [true, []]);
  eq('notify: next is the one after', nextDue(db), T + 120000);
  eq('notify: a test needs this device on', (await send('notify/test', { token: A, device: 'd2', ...box })).body.error, 'not-on');
  await send('notify/test', { token: A, device: 'd1', ...box }, T + 1000);
  const test = takeDue(db, T + 1000);
  eq('notify: a test goes to that device only, now', test.due.map((m) => [m.to, m.id]), [['d1', `test:${T + 1000}`]]);
  eq('notify: unsubscribe', (await send('notify/off', { token: A, device: 'd1' })).body.ok, true);
  eq('notify: with no devices, nothing to wait for', nextDue(db), null);
  await send('reset', { token: A });
  await send('claim', { token: A });
  eq('notify: erasing forgets the list and key', [db.getMeta('plan'), db.getMeta('vapid')], [null, null]);
}

{ // overnight: google calendar
  const { eventFields } = await import('./gcal.js');
  const TZ = 'America/Los_Angeles';
  const echo = (w, updated = '2026-12-08T10:00:00Z') => ({ master: { ...w.body, updated }, instances: [] });
  // A weekly series starts on its first real day: Google would also show its start date.
  const tueThu = { id: 'e2', title: 'Shift', categoryId: 'c2', repeat: { unit: 'week', every: 1, days: [2, 4], until: null }, startDate: MON, start: 1020, end: 1320, exceptions: {}, updatedAt: 100 };
  const fort = { ...tueThu, repeat: { unit: 'week', every: 2, days: [2, 4], until: null } };
  eq('a weekly series starts on its first real day', [canonEvent(tueThu).date, googleEvent(tueThu, TZ).body.start.dateTime, canonEvent(fort).date, canonEvent({ ...tueThu, startDate: '2026-12-08' }).date,
    canonEvent({ ...tueThu, repeat: { unit: 'day', every: 1, until: null } }).date], ['2026-12-08', '2026-12-08T17:00:00', '2026-12-08', '2026-12-08', MON]);
  // A day moved to another date in Google: hidden here, never cancelled or deleted there.
  const w = echo(googleEvent({ ...tueThu, startDate: '2026-12-08' }, TZ));
  const gid = googleId('event', 'e2');
  const movedDay = { id: instanceId(gid, '2026-12-15', 1020), recurringEventId: gid, status: 'confirmed', summary: 'Shift',
    originalStartTime: { dateTime: '2026-12-15T17:00:00' }, start: { dateTime: '2026-12-16T17:00:00' }, end: { dateTime: '2026-12-16T22:00:00' }, updated: '2026-12-09T10:00:00Z' };
  const theirs = canonFromGoogle(w.master, [movedDay]);
  const ev = { ...tueThu, startDate: '2026-12-08', exceptions: eventFields(theirs).exceptions, title: 'Shift!', updatedAt: Date.parse('2026-12-10T10:00:00Z') };
  const p = gplan({ events: [ev], tasks: [], tz: TZ, google: new Map([[gid, { master: w.master, instances: [movedDay] }]]), map: { e2: { g: Date.parse('2026-12-09T10:00:00Z'), b: 100 } } });
  eq('a day moved in Google is kept there', [theirs.ex['2026-12-15'], p.toGoogle[0]?.remove, p.toGoogle[0]?.body.recurrence.length, canonEvent(ev).ex['2026-12-15']],
    [{ cancelled: true, moved: true }, [], 1, { cancelled: true, moved: true }]);
  // With app sync on, another device's event waits for app sync instead of a bare copy.
  const once = { id: 'e1', title: 'Dentist', categoryId: 'c1', repeat: 'once', date: MON, start: 540, end: 600, updatedAt: 100 };
  const g1 = { gid: googleId('event', 'e1'), ...echo(googleEvent(once, TZ)) };
  const mk = (appSync, now = Date.parse('2026-12-08T12:00:00Z')) => gplan({ events: [], tasks: [], tz: TZ, google: new Map([[g1.gid, g1]]), map: {}, appSync, now });
  const made = { id: 'abc123googlemade', summary: 'Lunch', start: { dateTime: `${MON}T12:00:00-08:00` }, end: { dateTime: `${MON}T13:00:00-08:00` }, updated: '2026-12-08T09:00:00Z' };
  eq('with app sync on, another device\'s event comes from app sync', [mk(true).toBearings.length, mk(false).toBearings[0]?.id, mk(true, Date.parse('2026-12-10T12:00:00Z')).toBearings[0]?.id,
    gplan({ events: [], tasks: [], tz: TZ, google: groupListing([made]), map: {}, appSync: true }).toBearings[0]?.gid], [0, 'e1', 'e1', 'abc123googlemade']);
  // When Google's version is taken, a changed day keeps the category it had in Bearings.
  const { withDayCategories } = await import('./gcal.js');
  const had = { exceptions: { '2026-12-10': { title: 'Shift', start: 1080, end: 1380, categoryId: 'c9' }, '2026-12-15': { cancelled: true }, '2026-12-17': { title: 'Shift', start: 1020, end: 1320 } } };
  const fields = { title: 'Shift', exceptions: { '2026-12-10': { title: 'Shift (late)', start: 1100, end: 1380 }, '2026-12-15': { title: 'Shift', start: 1020, end: 1320 }, '2026-12-17': { cancelled: true } } };
  eq('a changed day keeps its category when Google\'s version is taken', [withDayCategories(had, fields).exceptions, withDayCategories(null, fields) === fields],
    [{ '2026-12-10': { title: 'Shift (late)', start: 1100, end: 1380, categoryId: 'c9' }, '2026-12-15': { title: 'Shift', start: 1020, end: 1320 }, '2026-12-17': { cancelled: true } }, true]);
} // end overnight: google calendar

{ // overnight: magnetism links
  // Saving a piece keeps its links to pieces the editor didn't show (taken out ones).
  const { withHidden } = await import('./life.js');
  eq('links to pieces not shown are kept', [withHidden(['a'], ['a', 'b', 'gone'], new Set(['a', 'b', 'c'])), withHidden([], null, new Set()), withHidden(['c'], ['x'], new Set(['c']))],
    [['a', 'gone'], [], ['c', 'x']]);
  // Re-importing a file that leaves out a piece's status keeps the one it has.
  const have = [
    { id: 'w', kind: 'framework', layer: 'principles', status: 'adopted', name: 'Keep my word', meaning: 'Kept.', createdAt: 1 },
    { id: 'p', kind: 'framework', layer: 'principles', status: 'retired', name: 'Early bird', meaning: 'Example.', retiredReason: 'Taken out', retiredAt: 5, retiredFrom: 'trying', createdAt: 1 },
    { id: 't', kind: 'framework', layer: 'principles', status: 'trying', name: 'Early rise', meaning: 'Up at 6.', createdAt: 1 },
  ];
  const file = { bearings: 'magnetism', version: 1, pieces: [
    { layer: 'principles', name: 'Keep my word', meaning: 'Kept.' }, { layer: 'principles', name: 'Early bird', meaning: 'Example.' },
    { layer: 'principles', name: 'Early rise', meaning: 'Up at 6.', status: 'retired' }, { layer: 'principles', name: 'Brand new', meaning: 'New.' }] };
  let n = 0;
  const r = planPiecesImport(have, file, () => `n${++n}`, 9000);
  const by = (name) => [...r.add, ...r.update].find((x) => x.name === name);
  eq('a re-import without a status keeps the one there', [by('Keep my word').status, by('Early bird').status, by('Early bird').retiredFrom, by('Early rise').status, by('Early rise').retiredFrom, by('Brand new').status, r.problems],
    ['adopted', 'retired', 'trying', 'retired', 'trying', 'trying', []]);
} // end overnight: magnetism links

{ // overnight: budget month
  // Budget shows this month and moves on with the calendar when the app stays open past the 1st,
  // unless you'd gone back to look at another month.
  const { budgetMonthShown } = await import('./budget.js');
  eq('budget follows the new month unless you went to another', [
    budgetMonthShown(null, '2026-12', null), budgetMonthShown('2026-12', '2027-01', '2026-12'), budgetMonthShown('2026-11', '2027-01', '2026-12'),
    budgetMonthShown('2026-11', '2026-12', '2026-12'), budgetMonthShown('2027-02', '2026-12', '2026-12')], ['2026-12', '2027-01', '2026-11', '2026-11', '2026-12']);
} // end overnight: budget month

{ // overnight: event editor
  // Switching to "All of them" shows the series' values, so one day's changes aren't copied onto
  // every day; anything typed stays. Deleting a repeating event takes the days moved off it too.
  const { scopeSwap, movedDays } = await import('./plan.js');
  const day = { title: 'Shift', categoryId: 'c1', start: 720, end: 1200 };
  const series = { title: 'Shift', categoryId: 'c1', start: 540, end: 1020 };
  eq('switching to all of them shows the series\' times', scopeSwap(day, day, series), series);
  eq('a title you typed stays when switching', scopeSwap({ ...day, title: 'Late shift' }, day, series), { ...series, title: 'Late shift' });
  eq('switching back shows the day\'s times again', scopeSwap(series, series, day), day);
  const evs = [{ id: 's1' }, { id: 'm1', from: 's1' }, { id: 'm2', from: 's1', deleted: true }, { id: 'm3', from: 's2' }];
  eq('a repeating event\'s moved days', movedDays(evs, 's1').map((e) => e.id), ['m1']);
} // end overnight: event editor

{ // overnight: stale editors
  // A dialog saves over the record as it is now, so a check-off or a day's change that synced in
  // while it was open isn't undone.
  const { latest } = await import('./editors.js');
  const now = { id: 't1', title: 'Renew passport', doneAt: 5, nextId: 'n1' };
  const find = (id) => (id === 't1' ? now : null);
  eq('the dialog saves over the record as it is now', latest({ id: 't1', title: 'Renew passport' }, find), now);
  eq('saving brings back one deleted meanwhile', latest({ id: 't1' }, () => ({ ...now, deleted: true })), now);
  eq('a new record stays as it is', [latest(null, find), latest({ title: 'x' }, find)], [null, { title: 'x' }]);

  // The other forms: only what was changed in the form goes over it.
  const was = { id: 'a1', name: 'Bank', balance: { amount: 5, by: 'hand' }, fileKeys: [], note: '', updatedAt: 1 };
  const since = { ...was, balance: { amount: 9, by: 'file' }, fileKeys: ['x'], updatedAt: 2 };
  eq('what was changed in the form goes on top of what was saved since', changedHere(was, { ...was, name: 'My bank' }, since), { ...since, name: 'My bank' });
  eq('changed in both places: the form\'s stays', changedHere(was, { ...was, balance: { amount: 7, by: 'hand' } }, since).balance, { amount: 7, by: 'hand' });
  eq('left empty is not a change', changedHere({ id: 'a1' }, { id: 'a1', note: '', paid: false, share: null }, { id: 'a1', note: 'New', paid: true, share: 5 }), { id: 'a1', note: 'New', paid: true, share: 5 });
  eq('emptied in the form is one', changedHere({ id: 'a1', note: 'Old', by: 3 }, { id: 'a1', note: '' }, { id: 'a1', note: 'Old', by: 3, name: 'x' }), { id: 'a1', note: '', name: 'x' });
  eq('a nought is not the same as empty', changedHere({ amount: null }, { amount: 0 }, { amount: null }), { amount: 0 });
  eq('deleted from the form, it is deleted as it is now', changedHere(was, { ...was, deleted: true }, since), { ...since, deleted: true });
  eq('a field made of parts: each on its own', changedHere({ fields: { a: '1', b: '2', c: '3' } }, { fields: { a: '9', b: '2' } }, { fields: { a: '1', b: '8', c: '3', d: '4' } }, ['fields']), { fields: { a: '9', b: '8', d: '4' } });
  const months = (was, next, cur) => changedHere({ budgets: was }, { budgets: next }, { budgets: cur }, ['budgets']).budgets;
  eq('a part left at none is one: no budget from that month on', months({ '2026-01': 5 }, { '2026-01': 5, '2026-03': null }, { '2026-01': 5, '2026-02': 7 }), { '2026-01': 5, '2026-02': 7, '2026-03': null });
  eq('and taking that out again is a change', months({ '2026-03': null }, { '2026-02': 6 }, { '2026-03': null }), { '2026-02': 6 });
  eq('a part left empty is not one', changedHere({ fields: {} }, { fields: { a: '' } }, { fields: { a: 'New' } }, ['fields']), { fields: { a: 'New' } });
} // end overnight: stale editors

{ // overnight: sync skipped
  // Records of a kind this version doesn't know are passed over; once an update knows more kinds,
  // sync fetches everything again so they aren't missing for good.
  const { afterUpdate } = await import('./sync.js');
  const st = { cursor: 812, behind: 'tasks,events' };
  eq('an update that knows more kinds fetches everything again', afterUpdate(st, 'tasks,events,life'), { cursor: 0, behind: null });
  eq('the same version carries on where it was', afterUpdate(st, 'tasks,events'), st);
  eq('nothing passed over: carries on', afterUpdate({ cursor: 812, behind: null }, 'tasks,events,life'), { cursor: 812, behind: null });
  eq('coming from a version that didn\'t remember: everything is fetched once', [afterUpdate({ on: true, cursor: 812, behind: undefined }).cursor, afterUpdate({ on: false, cursor: 812, behind: undefined }).cursor], [0, 812]);
} // end overnight: sync skipped

{ // overnight: task editor checks
  // A time window shorter than the task is refused; a new weekly repeat comes up first on one of its days.
  const { windowFits, firstWeeklyDay } = await import('./editors.js');
  eq('a time window must fit the task', [windowFits({ start: 540, end: 570 }, 60), windowFits({ start: 540, end: 600 }, 60), windowFits(null, 60)], [false, true, true]);
  const monWed = { unit: 'week', every: 1, days: [1, 3], after: 'schedule' };
  eq('a Mon and Wed repeat made on a Tuesday first comes up Wednesday', [firstWeeklyDay(monWed, '2026-12-22'), firstWeeklyDay(monWed, '2026-12-21'),
    firstWeeklyDay({ unit: 'day', every: 2 }, '2026-12-22'), firstWeeklyDay({ ...monWed, after: 'done' }, '2026-12-22')], ['2026-12-23', '2026-12-21', null, null]);
  eq('every 2 weeks starts on the next of its days, not a week later', [firstWeeklyDay({ ...monWed, every: 2, days: [1] }, '2026-12-23'),
    firstWeeklyDay({ ...monWed, days: [1], until: '2026-12-25' }, '2026-12-23')], ['2026-12-28', null]);
} // end overnight: task editor checks

{ // overnight: undo tombstones
  // Undoing a first change to a suggested category puts it back as suggested, not deleted; an
  // undone import or a deleted hand-typed transaction doesn't stop the bank's copy coming in.
  const { moneyCategories } = await import('./budget.js');
  const { planImport } = await import('./money.js');
  const names = (recs) => moneyCategories(recs).map((c) => c.name);
  const all = names([]);
  eq('an undone first edit leaves the suggested categories as they were', [
    names([{ id: 'mc-4', name: 'Groceries', deleted: true, undone: true }, { id: 'mc-5', name: 'Fun', deleted: true, undone: true }]).length,
    names([{ id: 'mc-4', name: 'Groceries', deleted: true }]).length], [all.length, all.length - 1]);
  eq('an undone rename of Income puts its name back', names([{ id: 'mc-1', name: 'Pay', deleted: true, undone: true }]).includes('Pay'), false);
  const item = { date: '2026-11-03', amount: -1250, description: 'GROCER' };
  const plan = (existing) => planImport([item], ['tx-a'], existing).add.length;
  eq('what blocks an import', [
    plan([{ id: 'tx-a', date: '2026-11-03', amount: -1250, source: 'csv', deleted: true, undone: true }]),
    plan([{ id: 'tx-a', date: '2026-11-03', amount: -1250, source: 'csv', deleted: true }]),
    plan([{ id: 'h1', date: '2026-11-03', amount: -1250, source: 'hand', deleted: true }]),
    plan([{ id: 'h1', date: '2026-11-03', amount: -1250, source: 'hand' }]),
    plan([{ id: 'o1', date: '2026-11-03', amount: -1250, source: 'ofx', deleted: true }])], [1, 0, 1, 0, 0]);
} // end overnight: undo tombstones

{ // overnight: transfer edit
  // Editing a transfer moves the other side Bearings added for it: same day, opposite amount.
  const { followPair } = await import('./budget.js');
  const self = { id: 'chk', name: 'Checking', kind: 'checking' };
  const venmo = { id: 'ven', name: 'Venmo', kind: 'checking' };
  const t = { id: 't1', accountId: 'chk', date: '2026-12-21', amount: -12000, pairId: 'p1' };
  const partner = { id: 'p1', accountId: 'ven', date: '2026-12-20', amount: 10000, source: 'auto', otherAccountId: 'chk', description: 'Transfer from Checking' };
  const moved = followPair(t, partner, self, venmo);
  eq('the other side follows the new amount and date', [moved.amount, moved.date, moved.description], [12000, '2026-12-21', 'Transfer from Checking']);
  eq('a bank\'s own other side, or one already right, is left alone', [followPair(t, { ...partner, source: 'csv' }, self, venmo), followPair(t, moved, self, venmo)], [null, null]);
} // end overnight: transfer edit

{ // overnight: rule for a deleted category
  // A rule whose category you deleted doesn't stop a broader rule from sorting.
  const { autoSort, moneyCategories } = await import('./budget.js');
  const cats = moneyCategories([]).filter((c) => c.id !== 'mc-5');
  const accounts = [{ id: 'chk', name: 'Checking', kind: 'checking', lastImportAt: 1 }];
  const t = { id: 'a', accountId: 'chk', date: '2026-12-08', amount: -2500, description: 'AMAZON MKTPLACE PMTS', categoryId: null, sortedBy: null };
  const rules = [{ id: 'r1', key: 'amazon mktplace', categoryId: 'mc-5', updatedAt: 2 }, { id: 'r2', key: 'amazon', categoryId: 'mc-6', updatedAt: 1 }];
  const got = autoSort([t], rules, cats, accounts).changed.map((x) => [x.categoryId, x.sortedBy]);
  eq('the broader rule sorts when the closer one\'s category is gone', got, [['mc-6', 'rule']]);
} // end overnight: rule for a deleted category

{ // overnight: skips on purpose
  // A repeat skipped on purpose isn't a missed one, unless skipping is most of what happens.
  const at = (d) => new Date(`${d}T12:00`).getTime();
  const wk = { unit: 'week', every: 1, days: [1] };
  const one = (id, on, more) => ({ id, title: 'Practice', repeat: wk, on, repeatFrom: '2026-11-02', pieceIds: ['disc'], createdAt: at('2026-11-02'), ...more });
  const head = one('h', '2027-01-04');
  const done = (d) => one(`d${d}`, d, { doneAt: at(d) });
  const skip = (d) => one(`s${d}`, d, { deleted: true, skippedOn: d });
  const gone = (d) => one(`x${d}`, d, { deleted: true });
  const look = (list) => routinesFor([head, ...list], 'disc', '2026-12-29').map((r) => [r.expected, r.done, r.skipped, r.onPurpose, r.slipping])[0];
  eq('two weeks skipped on purpose isn\'t slipping', look([done('2026-12-07'), done('2026-12-14'), skip('2026-12-21'), skip('2026-12-28')]), [4, 2, 0, 2, false]);
  eq('two weeks missed still is', look([done('2026-12-07'), done('2026-12-14'), gone('2026-12-21')]), [4, 2, 2, 0, true]);
  eq('skipping most of them gets a mention', look([done('2026-12-07'), skip('2026-12-14'), skip('2026-12-21'), skip('2026-12-28')]), [4, 1, 0, 3, true]);
  eq('the next copy doesn\'t carry the skip', 'skippedOn' in nextTask(skip('2026-12-21'), '2026-12-21', '2026-12-21'), false);
} // end overnight: skips on purpose

{ // a way out of the lock screen: damaged records
  eq('damaged: names each kind', damagedWords(['tasks:a', 'transactions:b', 'transactions:c', 'settings:settings']), '1 task, 2 transactions and your settings');
  eq('damaged: nothing wrong, nothing said', damagedLine([]), '');
  eq('damaged: one, sync off', damagedLine(['tasks:a']),
    "1 task couldn't be opened on this device, so it isn't shown. An older backup may still have a good copy.");
  eq('damaged: sync is looking', damagedLine(['events:a', 'events:b'], { mending: true, paused: ['bill reminders', 'Google'] }),
    "2 events couldn't be opened on this device, so they aren't shown. Bearings is getting a good copy from your sync server. Bill reminders and Google are paused until then.");
  eq('damaged: sync is down', damagedLine(['life:a'], { mending: true, stuck: true, paused: ['Google'] }),
    "1 Magnetism, Plans or Records item couldn't be opened on this device, so it isn't shown. Bearings will look for a good copy once sync works again. Google is paused until then.");
  eq('damaged: only settings', damagedLine(['settings:settings'], { paused: ['bill reminders'] }),
    "Your settings couldn't be opened on this device, so they're back to how they started. An older backup may still have a good copy. Bill reminders are paused until you choose what to do.");

  // Sync fetches everything again once for a good copy, not at every unlock.
  const on = { on: true, cursor: 40, mended: null };
  const first = mend(on, ['tasks:b', 'tasks:a']);
  eq('mend: starts from the beginning', [first.cursor, first.mended.done], [0, false]);
  const later = { ...first, cursor: 41, mended: { ...first.mended, done: true } };
  eq('mend: the same damage again is left alone', mend(later, ['tasks:a', 'tasks:b']) === later, true);
  eq('mend: and looked for again a day later', mend(later, ['tasks:a', 'tasks:b'], Date.now() + 90000000).cursor, 0);
  eq('mend: new damage looks again', mend(later, ['tasks:a']).cursor, 0);
  eq('mend: all well forgets it', mend(later, []).mended, null);
  eq('mend: sync off does nothing', mend({ on: false, cursor: 3 }, ['tasks:a']).cursor, 3);
  const at = (seq, id, iv = `iv-${id}`) => ({ s: 'tasks', id, iv, seq });
  const mark = { seq: 9, k: 'tasks:x', iv: 'iv-x' };
  const back = (records, more, m = mark) => wentBack({ cursor: 9, mark: m }, records, more);
  eq('sync: the last record it read is where it was, or moved on with a change', [back([at(9, 'x')]), back([at(9, 'x'), at(10, 'y')]), back([at(10, 'y'), at(11, 'x', 'new')]), back([at(10, 'y')], true)], [false, false, false, false]);
  eq('sync: anything else there means the server was put back', [back([at(9, 'y')]), back([at(9, 'x', 'new')]), back([at(10, 'y')]), back([]), back([at(11, 'x')])], [true, true, true, true, true]);
  eq('sync: without that record it goes on as before', [back([at(9, 'y')], false, null), back([at(9, 'y')], false, { ...mark, seq: 8 }), wentBack({ cursor: 0, mark }, [])], [false, false, false]);
  eq('sync: notices when it is ahead of the server', [isAhead(3000, 12), isAhead(12, 12), isAhead(12, 13), isAhead(12, undefined)], [true, false, false, false]);

  // A good copy of damaged settings wins over the starting ones, but not over a change made since.
  const start = { id: 'settings', checkIn: 360, lockAfter: 5, updatedAt: 900, at: { checkIn: 0, lockAfter: 900 } };
  const good = { id: 'settings', checkIn: 420, lockAfter: 30, updatedAt: 500 };
  eq('damaged settings: the good copy comes back', [mergeSettings(start, good).checkIn, mergeSettings(start, good).lockAfter], [420, 5]);
} // end a way out of the lock screen

{ // overnight: click actions
  // Each click action has one handler. A second onAction with the same name silently replaces
  // the first, so one of the two buttons would open the wrong thing.
  const shell = await (await fetch('./sw.js', { cache: 'no-store' })).text();
  const files = [...new Set([...shell.matchAll(/'(js\/[^']+\.js)'/g)].map((m) => m[1]))];
  const seen = new Map();
  const twice = [];
  for (const f of files) {
    const src = await (await fetch(`./${f}`, { cache: 'no-store' })).text();
    for (const m of src.matchAll(/onAction\('([^']+)'/g)) {
      if (seen.has(m[1])) twice.push(`${m[1]} in ${seen.get(m[1])} and ${f}`);
      else seen.set(m[1], f);
    }
  }
  eq('every click action has one handler', [files.length > 20, seen.has('lifeplan-add') && seen.has('plan-add'), twice], [true, true, []]);
} // end overnight: click actions

{ // overnight: planned paid
  // Checking off "Pay X" on Today pays the planned expense, so it stops being held from what's
  // left to spend. Putting the reminder back undoes that, but not a payment marked on Money.
  const { paidByReminder, plannedHeld } = await import('./plans.js');
  const pl = (id, over = {}) => ({ id, kind: 'planned', name: id, amount: 30000, date: '2026-12-20', from: '2026-11', doneAt: null, ...over });
  const plans = [pl('p1'), pl('p2', { doneAt: 5, paidByTask: true }), pl('p3', { doneAt: 7 }), pl('p4'), pl('p5', { deleted: true })];
  const tasks = [
    task({ id: 'a', reminderKey: 'plan|p1', doneAt: 9 }), task({ id: 'b', reminderKey: 'plan|p2' }),
    task({ id: 'c', reminderKey: 'plan|p3' }), task({ id: 'd', reminderKey: 'plan|p5', doneAt: 3 }),
    task({ id: 'e', reminderKey: 'plan|p4', doneAt: 4, deleted: true }),
  ];
  const out = paidByReminder(plans, tasks);
  eq('a checked-off reminder pays its planned expense', [out.map((p) => [p.id, p.doneAt, p.paidByTask]), plannedHeld(out[0], '2026-12')], [[['p1', 9, true], ['p2', null, false]], 0]);
} // end overnight: planned paid

{ // overnight: goal month
  // A goal's share for the month is worked out from what was saved when the month began, and
  // money moved into its account this month counts as set aside, so it isn't taken twice.
  const { monthStartBalance, goalThisMonth, goalMonthly: gm } = await import('./plans.js');
  const goal = { id: 'g', kind: 'goal', target: 120000, accountId: 'sav', share: null, by: '2027-12-31' };
  const sav = (amount) => ({ id: 'sav', name: 'Savings', kind: 'savings', lastImportAt: 1, balance: { amount, asOf: '2026-12-01', by: 'file', setAt: 1 } });
  const chk = { id: 'chk', name: 'Checking', kind: 'checking', lastImportAt: 1, balance: { amount: 200000, asOf: '2026-12-01', by: 'file', setAt: 1 } };
  const move = [tx('m1', 'chk', '2026-12-10', -9231, 'TRANSFER TO SAVINGS'), tx('m2', 'sav', '2026-12-10', 9231, 'TRANSFER FROM CHECKING')];
  const before = moneyPicture({ accounts: [chk, sav(0)], txns: [], plans: [goal], cats: moneyCategories([]), tasks: [] }, '2026-12-09');
  const after = moneyPicture({ accounts: [chk, sav(0)], txns: move, plans: [goal], cats: moneyCategories([]), tasks: [] }, '2026-12-10');
  eq('moving a goal\'s share in takes it off once, not twice', [before.toGoals, after.toGoals, after.goalsMonthly, before.spare - after.spare], [9231, 0, 9231, 0]);
  eq('a goal\'s month: start balance, and what\'s left after part of it went in', [
    monthStartBalance(59231, 'sav', move, '2026-12'), monthStartBalance(null, 'sav', move, '2026-12'),
    goalThisMonth(goal, 0, 5000, '2026-12-10'), goalThisMonth(goal, 5000, 0, '2026-12-10'), goalThisMonth({ ...goal, by: null }, 0, 0, '2026-12-10'),
    gm(goal, 0, '2026-12-10')], [50000, null, 4231, gm(goal, 5000, '2026-12-10'), null, 9231]);
} // end overnight: goal month

{ // overnight: bills and reminders
  // A reminder taken away because it wasn't needed comes back when it is; one you deleted doesn't.
  const { reminderChanges, billFromAfterEdit, billDates: bd } = await import('./plans.js');
  const want = [{ key: 'plan|p1', title: 'Pay Tires', due: '2027-01-10' }, { key: 'plan|p2', title: 'Pay Gift', due: '2026-12-24' }, { key: 'bill|b|2026-12-25', title: 'Pay Phone', due: '2026-12-25' }];
  const tasks = [
    task({ id: 'a', reminderKey: 'plan|p1', title: 'Pay Tires', deleted: true, autoRemoved: true, deadline: { date: '2026-12-20', min: null } }),
    task({ id: 'b', reminderKey: 'plan|p2', title: 'Pay Gift', deleted: true }),
    task({ id: 'c', reminderKey: 'plan|p3', title: 'Pay Old' }),
    task({ id: 'd', reminderKey: 'bill|b|2026-11-25', title: 'Pay Phone' }),
  ];
  const r = reminderChanges(want, [{ key: 'bill|b|2026-11-25', txnId: 'x9' }], tasks);
  eq('a reminder taken away comes back; one you deleted stays gone', [
    r.recs.map((t) => [t.id, !!t.deleted, !!t.autoRemoved, t.deadline?.date ?? null, t.doneAt ? 'done' : null]), r.missing.map((w) => w.key)],
    [[['a', false, false, '2027-01-10', null], ['c', true, true, null, null], ['d', false, false, null, 'done']], ['bill|b|2026-12-25']]);
  // A bill due on the 31st keeps its day after you edit its amount in a shorter month.
  const bill = { id: 'b', kind: 'bill', name: 'Rent', amount: 95000, repeat: { unit: 'month', every: 1, until: null }, from: '2026-10-31' };
  const kept = { ...bill, from: billFromAfterEdit(bill, '2026-11-30', '2026-11-30', true) };
  const moved = { ...bill, from: billFromAfterEdit(bill, '2026-11-30', '2026-11-30', false) };
  eq('editing a bill keeps the day it counts from', [kept.from, bd(kept, '2026-12-01', '2027-02-28'), moved.from, billFromAfterEdit(null, '2026-12-05', '', false), billFromAfterEdit(bill, '2026-12-05', '2026-11-30', true)],
    ['2026-10-31', ['2026-12-31', '2027-01-31', '2027-02-28'], '2026-11-30', '2026-12-05', '2026-12-05']);
} // end overnight: bills and reminders

{ // overnight: bank alerts
  // An alert sorted as a transfer into an account kept by hand (cash, Venmo) has an other side
  // Bearings made. When the bank file's copy replaces the alert, that other side goes too, so the
  // file copy's own other side isn't added on top of it.
  const al = { id: 'al1', accountId: 'chk', date: '2026-12-08', amount: -5000, description: 'Venmo', source: 'alert', categoryId: TRANSFER, sortedBy: 'rule', pairId: 'au1', otherAccountId: 'ven' };
  const auto = { id: 'au1', accountId: 'ven', date: '2026-12-08', amount: 5000, description: 'Transfer from Checking', source: 'auto', categoryId: TRANSFER, pairId: 'al1' };
  const file = { id: 'f1', accountId: 'chk', date: '2026-12-09', amount: -5000, description: 'VENMO', source: 'csv', categoryId: TRANSFER, sortedBy: 'rule', otherAccountId: 'ven' };
  const r = reconcile([al, auto, file]);
  const real = { ...auto, id: 'v1', source: 'csv' };
  const r2 = reconcile([{ ...al, pairId: 'v1' }, real, file]);
  eq('an alert\'s other side goes with it; a real one is let go', [r.remove.map((t) => t.id), r.update.map((t) => t.id), r2.remove.map((t) => t.id), r2.update.map((t) => [t.id, t.pairId ?? null])],
    [['al1', 'au1'], ['f1'], ['al1'], [['v1', null], ['f1', null]]]);
  // An alert's date with no year: a Jan 1 alert read on Dec 31 (a late New Year's Eve purchase
  // in a zone west of the bank's) is next year, not last January.
  eq('alert: a Jan 1 date read on Dec 31 is the coming year', [
    parseAlert('Posted charge for $5.00 on 01/01 00:30 UTC at Corner Grocery, Springfield, IL for your Debit card ending in 1', '2026-12-31').date,
    parseAlert('Posted charge for $5.00 on 12/31 23:10 UTC at Corner Grocery, Springfield, IL for your Debit card ending in 1', '2027-01-02').date,
    parseAlert('Posted charge for $5.00 on 06/15 12:00 UTC at Corner Grocery, Springfield, IL for your Debit card ending in 1', '2026-12-31').date],
  ['2027-01-01', '2026-12-31', '2026-06-15']);
} // end overnight: bank alerts

{ // overnight: reminders send
  // Leaving the app sends a reminder list that's waiting to go, or one that failed.
  const { sendOnLeave } = await import('./notify.js');
  eq('leaving the app sends a waiting or failed reminder list', [sendOnLeave(17, null), sendOnLeave(null, 'offline'), sendOnLeave(null, null)], [true, true, false]);
} // end overnight: reminders send

{ // one passphrase and recovery key on every device
  const kdf = (salt) => ({ name: 'PBKDF2-SHA-256', salt, rounds: 600000 });
  const w = (key) => ({ iv: 'iv', key });
  const vault = (p, r, passAt, recAt) => ({ id: 'vault', createdAt: 1, kdf: kdf(`s-${p}`), byPass: w(p), byRecovery: w(r), ...(passAt ? { passAt } : {}), ...(recAt ? { recAt } : {}), device: { wrapped: 'mine' } });
  const has = (v) => [v.byPass.key, v.kdf.salt, v.byRecovery.key];
  const merge = (v, from) => keys.mergeKeys(v, keys.toShare(from));

  eq('keys: nothing to share before a change', keys.toShare(vault('p0', 'r0')), null);
  eq('keys: only what was changed is shared', [keys.toShare(vault('p1', 'r0', 10)).pass.at, keys.toShare(vault('p1', 'r0', 10)).recovery], [10, null]);
  {
    // Wrapped keys that can't be right are never taken in, or the ones that work would be gone.
    const whole = vault('p0', 'r0');
    const rounds = (n) => ({ ...whole, kdf: { ...whole.kdf, rounds: n } });
    const parts = { whole, 'no passphrase part': { ...whole, byPass: undefined }, 'no recovery part': { ...whole, byRecovery: undefined }, 'half a recovery part': { ...whole, byRecovery: { iv: 'iv' } },
      'quick to guess': rounds(99999), 'just enough': rounds(100000), 'the most': rounds(10000000), 'would take hours': rounds(10000001), 'not whole': rounds(600000.5) };
    eq('keys: which wrapped keys can be right', Object.keys(parts).filter((k) => keys.isVault(parts[k])), ['whole', 'just enough', 'the most']);
  }
  let m = merge(vault('p0', 'r0'), vault('p1', 'r9', 10));
  eq('keys: a new passphrase arrives, the recovery key stays', [has(m.next), m.took, m.ahead], [['p1', 's-p1', 'r0'], { pass: true, recovery: false }, false]);
  eq('keys: Face ID stays on its device', m.next.device, { wrapped: 'mine' });
  m = merge(vault('p0', 'r0', 5, 5), vault('p1', 'r1', 10, 10));
  eq('keys: both arrive', [has(m.next), m.took, m.next.passAt, m.next.recAt], [['p1', 's-p1', 'r1'], { pass: true, recovery: true }, 10, 10]);
  m = merge(vault('p1', 'r1', 10, 10), vault('p0', 'r0', 5, 5));
  eq('keys: older ones never come back', [has(m.next), m.took, m.ahead], [['p1', 's-p1', 'r1'], { pass: false, recovery: false }, true]);
  const a = vault('pA', 'r0', 10, 1);
  const b = vault('p0', 'rB', 1, 12);
  eq('keys: passphrase changed on one, recovery key on another: both kept', [has(merge(a, b).next), has(merge(b, a).next)], [['pA', 's-pA', 'rB'], ['pA', 's-pA', 'rB']]);
  eq('keys: each still has something to send', [merge(a, b).ahead, merge(b, a).ahead], [true, true]);
  const x = vault('pX', 'r0', 10);
  const y = vault('pY', 'r0', 10);
  eq('keys: a tie ends the same on both', [has(merge(x, y).next)[0], has(merge(y, x).next)[0]], ['pY', 'pY']);
  const rx = vault('p0', 'rX', 0, 10);
  const ry = vault('p0', 'rY', 0, 10);
  eq('keys: a tie of recovery keys too', [has(merge(rx, ry).next)[2], has(merge(ry, rx).next)[2]], ['rY', 'rY']);
  m = merge(a, a);
  eq('keys: the same keys change nothing', [has(m.next), m.took, m.ahead], [has(a), { pass: false, recovery: false }, false]);
  m = merge(vault('p1', 'r0'), vault('p1', 'r0', 10));
  eq('keys: the same passphrase picks up its time quietly', [m.next.passAt, m.took.pass, m.ahead], [10, false, false]);
  m = merge(vault('p0', 'r1'), vault('p0', 'r1', 0, 10));
  eq('keys: so does the same recovery key', [m.next.recAt, m.took.recovery, m.ahead], [10, false, false]);
  eq('keys: the same ones keep the later time', [merge(vault('p1', 'r1', 20, 20), vault('p1', 'r1', 10, 10)).next, merge(vault('p1', 'r1', 10, 10), vault('p1', 'r1', 20, 20)).next].map((v) => [v.passAt, v.recAt]), [[20, 20], [20, 20]]);

  const bad = (part) => keys.mergeKeys(vault('p0', 'r0', 5, 5), part);
  const good = keys.toShare(vault('p1', 'r1', 10, 10));
  const broken = [null, {}, 'x', { pass: { at: 10 } }, { pass: { ...good.pass, kdf: { salt: 's', rounds: 1 } } }, { pass: { ...good.pass, byPass: null } },
    { pass: { ...good.pass, at: '10' } }, { pass: { ...good.pass, at: 9e15 } }, { recovery: { at: 10, byRecovery: { iv: 'iv' } } }];
  eq('keys: broken ones never replace working ones', broken.map((p) => has(bad(p).next).join()), broken.map(() => 'p0,s-p0,r0'));
  eq('keys: one broken part leaves the other', has(bad({ ...good, pass: { at: 10 } }).next), ['p0', 's-p0', 'r1']);

  eq('keys: a change counts after the one before it', [keys.nextAt(undefined, 100), keys.nextAt(50, 100), keys.nextAt(500, 100)], [100, 100, 501]);
  {
    const far = Date.now() + 30 * 86400000;
    const fast = merge(vault('p0', 'r0', Date.now() - 5000), vault('pX', 'rX', far, far));
    eq('keys: a change from a device whose clock is days ahead still arrives', [has(fast.next), fast.took, fast.ahead], [['pX', 's-pX', 'rX'], { pass: true, recovery: true }, false]);
    const mine = merge(vault('pX', 'rX', far, far), vault('p0', 'r0', Date.now() - 5000, Date.now() - 5000));
    eq('keys: and is not undone once that clock is right', [has(mine.next), mine.took.pass, mine.ahead], [['pX', 's-pX', 'rX'], false, true]);
    eq('keys: a change on a slow clock counts after the one it replaces', keys.nextAt(far), far + 1);
    eq('keys: a time from the future in a backup file is left out', Object.keys(keys.fromBackup(vault('pX', 'rX', far, far))), ['kdf', 'byPass', 'byRecovery']);
    eq('keys: ordinary times stay with a backup', Object.keys(keys.fromBackup(vault('pX', 'rX', 10, 10))), ['kdf', 'byPass', 'byRecovery', 'passAt', 'recAt']);
  }
  eq('keys: a clock that is far off does not count', keys.nextAt(500, 9e15), 501);
  eq('keys: a backup or link code carries them, without what is this device\'s', Object.keys(keys.portable({ ...a, news: { pass: 1 } })), ['kdf', 'byPass', 'byRecovery', 'passAt', 'recAt']);
  eq('keys: from before sharing, no times are made up', Object.keys(keys.portable(vault('p0', 'r0'))), ['kdf', 'byPass', 'byRecovery']);
  eq('keys: marks tell changes apart', [keys.markOf(null), keys.markOf(vault('p', 'r')), keys.markOf(vault('p', 'r', 3)), keys.markOf(vault('p', 'r', 3, 4))], ['', '', '3.0', '3.4']);
  const day = (t) => `day ${t}`;
  eq('keys: no news, nothing said', [keys.newsLine(null, day), keys.newsLine({}, day)], ['', '']);
  eq('keys: news of a passphrase', keys.newsLine({ pass: 3 }, day), "Your passphrase was changed on another device on day 3. The old one doesn't work here any more.");
  eq('keys: news of both', keys.newsLine({ pass: 3, recovery: 5 }, day), "Your passphrase and recovery key were changed on another device on day 5. The old ones don't work here any more.");
} // end: one passphrase and recovery key on every device
{ // how far through what's on now
  eq('span: short words', [0, 45, 60, 120, 267].map(fmtSpan), ['0 min', '45 min', '1 hr', '2 hr', '4 hr 27 min']);
  eq('progress: 2pm to 10pm at 6:27pm', progressOf(840, 1320, 1107), { percent: 56, gone: '4 hr 27 min in', left: '3 hr 33 min left' });
  eq('progress: at the start', progressOf(840, 900, 840), { percent: 0, gone: 'Just started', left: '1 hr left' });
  eq('progress: last minute', progressOf(840, 900, 899), { percent: 98, gone: '59 min in', left: '1 min left' });
  eq('progress: only while it is on', [progressOf(840, 900, 839), progressOf(840, 900, 900), progressOf(840, 840, 840)], [null, null, null]);
} // end: how far through what's on now

{ // quick add: reading a line into a task or event
  const TUE = '2026-12-22';
  const categories = ['Work', 'Errands', 'Home', 'Bills', 'Health', 'Social'].map((name) => ({ id: name, name }));
  const read = (text, today = TUE, nowMin = 600, opts) => readQuick(text, { today, nowMin, categories }, opts);
  const two = (n) => String(n).padStart(2, '0');
  const hm = (m) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;
  // A reading in the short form the lines are written in.
  const flat = (r) => ({
    t: r.name,
    ...(r.start != null ? { at: `${r.date} ${hm(r.start)}` } : {}),
    ...(r.said ? { min: r.minutes } : {}),
    ...(r.due ? { due: r.due.date + (r.due.min != null ? ` ${hm(r.due.min)}` : '') } : {}),
    ...(r.window ? { win: `${hm(r.window.start)}-${hm(r.window.end)}` } : {}),
    ...(r.repeat ? { rep: [r.repeat.unit, r.repeat.every, [...(r.repeat.days || [])].sort().join()].join('/'), on: r.on } : {}),
    ...(r.repeat?.until ? { until: r.repeat.until } : {}),
    ...(r.categoryId ? { cat: r.categoryId } : {}),
    ...(r.kind === 'event' ? { k: 'event' } : {}),
  });
  const same = (a, e) => [...new Set([...Object.keys(a), ...Object.keys(e)])].every((k) => a[k] === e[k] || (k === 'on' && e.on == null));

  // Every line: read right, or not set and the right reading offered. Never set wrong.
  const wrong = [];
  let right = 0;
  for (const [, text, e] of LINES) {
    const r = read(text);
    const nothing = Object.keys(e).every((k) => k === 't' || k === 'cat');
    if (e.overnight) { if (r.sure || r.note !== 'overnight') wrong.push(text); else right++; continue; }
    if (r.sure && same(flat(r.reading), e)) right++;
    else if (!r.sure && nothing) right++;
    else if (r.sure || !r.offers.some((o) => same(flat(o), e))) wrong.push(`${text} -> ${JSON.stringify(flat(r.reading))}`);
  }
  eq('quick add: no line is read wrong', wrong, []);
  eq('quick add: at least 9 in 10 are read in full', right / LINES.length >= 0.9, true);

  // Every line that once went wrong.
  const again = [];
  for (const [mode, text, e, now = '10:00'] of FOUND) {
    const [clock, on = TUE] = now.split(' ').reverse();
    const r = read(text, on, Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)));
    const got = flat(r.reading);
    const first = !r.sure && e && r.offers[0] && same(flat(r.offers[0]), e);
    const ok = !r.error && {
      '=': () => r.sure && same(got, e), '~': () => (r.sure ? same(got, e) : first), '?': () => first, '!': () => !r.sure,
      '-': () => !r.sure || Object.keys(got).every((k) => ['t', 'cat', 'min'].includes(k)),
    }[mode]();
    if (!ok) again.push(`${mode} ${text} -> ${r.sure ? JSON.stringify(got) : `asks ${JSON.stringify(r.offers.map(flat))}`}`);
  }
  eq(`quick add: ${FOUND.length} lines that once went wrong`, again, []);

  // Lines written by people who never saw the reader. Task or event is a guess here, one tap from right.
  const misread = [];
  let clear = 0;
  let full = 0;
  for (const [text, e, today, now, fair] of PEOPLE) {
    const r = read(text, today, Number(now.slice(0, 2)) * 60 + Number(now.slice(3)));
    const meant = { ...e, k: undefined };
    const ok = e.overnight ? !r.sure && r.note === 'overnight' : r.sure && same({ ...flat(r.reading), k: undefined }, meant);
    // Leaving it all in the name sets nothing, so it isn't wrong, only not read in full.
    const set = Object.keys(flat(r.reading)).some((k) => !['t', 'cat', 'k'].includes(k));
    if (r.error || (r.sure && !ok && (set || r.reading.name !== text))) misread.push(`${text} -> ${JSON.stringify(flat(r.reading))}`);
    if (!fair) { clear++; if (ok || (!r.sure && Object.keys(e).length === 1)) full++; }
  }
  eq(`quick add: none of ${PEOPLE.length} people's lines is read wrong`, misread, []);
  eq('quick add: at least 95 in 100 clear ones are read in full', full / clear >= 0.95, true);

  // Machine-made lines: every name with every day, time and length, in different orders.
  const names = ['dentist', 'call mom', 'read chapters 3-5', "print friday's slides", 'buy 2% milk'];
  const days = [['', null], ['today', TUE], ['tmrw', '2026-12-23'], ['on friday', '2026-12-25'], ['Sat', '2026-12-26'], ['jan 6', '2027-01-06'], ['1/6', '2027-01-06'], ['6 jan', '2027-01-06'], ['in 3 days', '2026-12-25']];
  const times = [['', null], ['3pm', 900], ['at 3:30 pm', 930], ['at 3', 900], ['noon', 720], ['3-4:30pm', 900, 90], ['11am-1pm', 660, 120]];
  const lengths = [['', null], ['for 45 min', 45], ['1h', 60], ['1 hr 15 min', 75]];
  const off = [];
  let made = 0;
  for (const n of names) for (const [d, day] of days) for (const [t, start, range] of times) for (const [l, len] of lengths) {
    if ((!d && !t && !l) || (range && l)) continue;
    for (const order of [[n, d, t, l], [n, t, d, l], [n, l, d, t], [n, t, l, d]]) {
      made++;
      const { sure, reading: x } = read(order.filter(Boolean).join(' '));
      const min = range || len;
      const ok = sure && x.name === n && (start != null ? x.start === start && x.date === (day || TUE) && !x.due : x.start == null && (x.due?.date ?? null) === day)
        && (min ? x.minutes === min : !x.said) && !x.repeat && !x.window;
      if (!ok) off.push(order.filter(Boolean).join(' '));
    }
  }
  eq(`quick add: ${made} made-up lines`, off.slice(0, 5), []);

  // Every day for three years: year ends, a leap day, month ends and clock changes.
  const slipped = [];
  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  for (let i = 0, k = '2026-12-20'; i < 1120; i++, k = addDays(k, 1)) {
    const check = (text, want, get = (r) => r.due?.date) => { const got = get(read(text, k).reading); if (got !== want) slipped.push(`${k} ${text}: ${got}`); };
    check('x tomorrow', addDays(k, 1));
    check('x in 2 weeks', addDays(k, 14));
    check(`x ${dayNames[(weekday(k) + 3) % 7]}`, addDays(k, 3));
    check(`x ${addDays(k, 40)}`, addDays(k, 40));
    check(`x ${dayNames[weekday(k)]}`, undefined); // today or next week: only offered
    let last = k;
    while (addDays(last, 1).slice(0, 7) === k.slice(0, 7)) last = addDays(last, 1);
    check('x end of month', last);
    check('x every friday 3pm', addDays(k, (5 - weekday(k) + 7) % 7), (r) => r.on);
    check('x 9am', addDays(k, 1), (r) => r.date);
  }
  eq('quick add: days hold up all year round', slipped.slice(0, 5), []);

  // Scrambled lines: nothing breaks, no word is lost or made up, nothing lands in the past.
  const bits = 'dentist call mom #work #nope pay every other each friday sat sun mon tue wensday tomorrow tonight 3pm 3 5 9-5 2-4pm 10pm-6am 7:30 12am noon midnight at on by due for from to until starting and or the 1st 28th 31st jan 6 feb 29 1/6 13/40 2026-02-30 1h 90 min hour half an in 2 weeks days next this last weekend week month morning night weekdays weekly mwf before after between - , ( ) : ; @ ! ? . “quote” don’t Friday’s 🎉 é İstanbul SAT 9/11 24 hour end of day christmas 0 99999999999 1.5 % $5 #'.split(' ');
  let seed = 7;
  const roll = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const wordsOf = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const broke = [];
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 1 + roll(9) }, () => bits[roll(bits.length)]).join(' ');
    const today = addDays('2026-12-20', roll(900));
    const nowMin = roll(1440);
    const r = read(text, today, nowMin);
    if (r.error) { broke.push(`${text}: ${r.error}`); continue; }
    for (const x of [r.reading, ...r.offers]) {
      const have = wordsOf(text);
      const madeUp = wordsOf(x.name).some((w) => { const j = have.indexOf(w); if (j < 0) return true; have.splice(j, 1); return false; });
      const past = (x.start != null && (x.date < today || (x.date === today && x.start <= nowMin))) || (x.due && x.due.date < today);
      const badEnd = x.start != null && !(x.start < toEvent(asKind(x, 'event')).end && toEvent(asKind(x, 'event')).end <= 1440);
      if (!x.name || madeUp || past || badEnd || /undefined|NaN|null/.test(sayReading(x, today)) || (x.repeat && !occursOn(x.repeat, x.on, x.on))) broke.push(`${today} ${nowMin} ${text}`);
    }
  }
  eq('quick add: scrambled lines never break it', broke.slice(0, 5), []);

  // Tapping an offer, leaving words in the name, and the Task/Event switch.
  const seven = read('gym at 7');
  eq('quick add: an unclear hour sets nothing', [seven.sure, seven.reading.name, seven.reading.start, seven.offers.map((o) => o.start)], [false, 'gym at 7', null, [1140, 420]]);
  const tapped = read('gym at 7', TUE, 600, { pick: readingKey(seven.offers[0]) });
  eq('quick add: tapping one sets it', [tapped.sure, tapped.reading.name, tapped.reading.date, tapped.reading.start], [true, 'gym', TUE, 1140]);
  eq('quick add: words can be left in the name', flat(read('watch friday tomorrow', TUE, 600, { keep: ['friday'] }).reading), { t: 'watch friday', due: '2026-12-23' });
  // The same word twice: only the one that was tapped stays. "on friday review friday" at 3 and 17.
  eq('quick add: the right one of two is left', [3, 17].map((at) => read('on friday review friday', TUE, 600, { keep: [{ text: 'friday', at }] }).reading.name), ['on friday review', 'review friday']);
  // Over a thousand characters isn't one thing to do.
  eq('quick add: a pasted page is only a name', [read('call friday 3pm '.repeat(70)).sure, read('call friday 3pm '.repeat(70)).reading.date], [true, null]);
  const visit = read('dentist friday 3pm').reading;
  eq('quick add: as an event', toEvent(visit), { title: 'dentist', categoryId: null, start: 900, end: 960, exceptions: {}, repeat: 'once', date: '2026-12-25' });
  eq('quick add: switched to a task', toTask(asKind(visit, 'task')), {
    title: 'dentist', categoryId: null, minutes: 30, days: [], window: null, deadline: null, untilDone: false, timeSensitive: false, scheduled: { date: '2026-12-25', start: 900 }, doneAt: null,
  });
  const trash = toTask(read('trash every thursday').reading);
  eq('quick add: a repeating task', [trash.repeat, trash.on, trash.repeatFrom], [{ until: null, after: 'schedule', unit: 'week', every: 1, days: [4] }, '2026-12-24', '2026-12-24']);
  eq('quick add: a repeating event has no day of its own', Object.keys(toEvent(read('class mwf 9am-10am').reading)).includes('date'), false);
  eq('quick add: in plain words', [sayReading(visit, TUE), sayReading(read('rent due the 1st').reading, TUE), sayReading(read('buy milk').reading, TUE)], ['Fri, Dec 25, 3pm to 4pm', 'Due Jan 1, 2027', '']);

  // What the box does with a reading.
  const now = { today: TUE, nowMin: 600 };
  eq('quick add: kept as typed', toTask(asTyped('black friday list tomorrow')), {
    title: 'black friday list tomorrow', categoryId: null, minutes: 30, days: [], window: null, deadline: null,
    untilDone: false, timeSensitive: false, scheduled: null, doneAt: null,
  });
  const at = (line, start, when = now) => { const r = atTime(read(line).reading, start, when); return typeof r === 'string' ? r : `${r.kind}: ${sayReading(r, TUE)}`; };
  eq('quick add: a time picked for a day', [
    at('call bank friday', 840), at('movie friday', 1170), at('call bank today', 840), at('call bank today', 540), at('call bank today', 600), at('movie friday', 1430),
  ], ['task: Fri, Dec 25, 2pm', 'event: Fri, Dec 25, 7:30pm to 8:30pm', 'task: Today, Dec 22, 2pm', 'past', 'past', 'event: Fri, Dec 25, 11:50pm to 12am']);
  eq('quick add: a length too long for the time picked', at('study for 2 hours friday', 1380), 'late');
  eq('quick add: a time picked for a repeat', [at('trash every tuesday', 840), at('trash every tuesday', 540), at('trash every thursday', 540)],
    ['task: Every Tue, 2pm', 'task: Every Tue, starting Dec 29, 9am', 'task: Every Thu, starting Thu, Dec 24, 9am']);
  const moved = (line, today, start) => { const r = atTime(readQuick(line, { today, nowMin: 600, categories }).reading, start, { today, nowMin: 600 }); return `${sayReading(r, today)} (${r.on})`; };
  eq('quick add: a time gone by keeps the date a repeat is on', [
    moved('pay rent every month on the 31st', '2027-01-31', 540), moved('pay rent every month on the 31st', '2027-01-31', 660),
    moved('call mom every year on feb 29', '2028-02-29', 540), moved('pay rent every month on the 5th', '2027-01-05', 540),
  ].map((x) => x.slice(-11, -1)), ['2027-03-31', '2027-01-31', '2032-02-29', '2027-02-05']);
  eq('quick add: only a day or time', ['3pm', 'tomorrow', 'friday', 'every monday', 'tomorrow 3pm'].map((x) => read(x).note), Array(5).fill('name'));
  const { every: _, ...bare } = { unit: 'week', every: 1, days: [4, 1] };
  eq('the same rule, put together another way', [
    sameRule({ until: null, after: 'schedule', unit: 'month', every: 1, monthBy: 'date' }, { unit: 'month', every: 1, until: null, after: 'schedule' }),
    sameRule(bare, { days: [1, 4], unit: 'week', every: 1, until: null }), sameRule(bare, { ...bare, days: [1] }),
    sameRule({ unit: 'month', every: 1, monthBy: 'last' }, { unit: 'month', every: 1 }), sameRule(null, null), sameRule(null, bare), sameRule(bare, { ...bare, until: '2027-06-30' }),
  ], [true, true, false, false, true, false, true]);
  eq('midnight as an end', [parseEnd('00:00'), parseEnd('23:59'), parseEnd(''), parseEnd('09:30'), endValue(1440), endValue(1439), endValue(570)], [1440, 1439, null, 570, '00:00', '23:59', '09:30']);
  const late = atTime(read('vacuum saturday').reading, 1439, now);
  eq('quick add: a task cut short by midnight says so', [
    sayReading(read('call mom 11:59pm').reading, TUE), sayReading(read('call mom 11:30pm').reading, TUE), sayReading(late, TUE).endsWith('11:59pm, 1 min'),
    sayReading(asKind(asKind(late, 'event'), 'task'), TUE) === sayReading(late, TUE),
  ], ['Today, Dec 22, 11:59pm, 1 min', 'Today, Dec 22, 11:30pm', true, true]);
  eq('quick add: a first day that was asked for is passed on', [
    'gym every monday starting dec 28', 'gym every monday from jan 4', 'gym every monday 9am', 'gym every tuesday 9am',
  ].map((s) => read(s).reading.from ?? null), ['2026-12-28', '2027-01-04', null, null]);
  eq('quick add: a tapped guess passes its first day on too', ['weekly report jan 4', 'weekly report'].map((s) => read(s).offers.find((o) => o.repeat)?.from ?? null), ['2027-01-04', null]);
  const from = (s) => { const got = read(s); return (got.reading.repeat ? got.reading : got.offers.find((o) => o.repeat))?.from ?? null; };
  eq('quick add: a weekday name is not a first day that was asked for', [
    'trash every 2 weeks on monday 5pm', 'weekly report friday', 'weekly report this friday', 'trash friday every week', 'weekly report due friday',
  ].map(from), Array(5).fill(null));
  eq('quick add: a date is, however it is said', [
    'weekly report tomorrow', 'weekly report next friday 9am', 'trash next friday every week', 'weekly report friday jan 8',
    'trash every week starting friday', 'trash every 2 weeks from monday', 'weekly report due jan 4',
  ].map(from), ['2026-12-23', '2027-01-01', '2027-01-01', '2027-01-08', '2026-12-25', '2026-12-28', '2027-01-04']);
  const due = { ...read('pay rent friday').reading, date: '2026-12-24', start: 900, minutes: 30 };
  eq('quick add: an event has no due date', [asKind(due, 'event').due, asKind(due, 'event').minutes, asKind(due, 'task') === due], [null, 60, true]);
  eq('quick add: the last look', [
    unfit(visit, TUE), unfit({ ...visit, minutes: 600 }, TUE), unfit({ ...due, date: '2026-12-26' }, TUE) !== '', unfit(due, TUE),
    unfit({ ...asTyped('x'), window: { start: 600, end: 620 } }, TUE) !== '',
  ], ['', 'Runs past midnight', true, '', true]);
  // Whatever is shown or offered can be saved: as it is, switched, and with a time picked.
  const stuck = [];
  for (const line of [...LINES.map((l) => l[1]), ...FOUND.map((l) => l[1]), ...PEOPLE.map((l) => l[0])]) {
    const got = read(line);
    for (const r of [got.reading, ...got.offers]) {
      for (const k of ['task', 'event']) if (unfit(asKind(r, k), TUE)) stuck.push([line, k, unfit(asKind(r, k), TUE)]);
      if (r.start != null || !(r.repeat || (r.due && r.due.min == null))) continue;
      for (const start of [0, 420, 599, 600, 601, 1110, 1435]) {
        const t = atTime(r, start, now);
        if (typeof t === 'string' ? !['past', 'late'].includes(t) : unfit(t, TUE) || t.date < TUE || (t.date === TUE && start <= 600)) stuck.push([line, start, t]);
      }
    }
  }
  eq('quick add: everything it shows can be saved', stuck.slice(0, 5), []);

  // The second look, on its own.
  eq('quick check: a day left behind', [leftovers('dentist friday'), leftovers('brunch', [{ before: 'brunch', after: 'sat', tail: ' sat' }]), leftovers("friday's notes"), leftovers('buy milk')], [['friday'], ['sat'], [], []]);
  const good = { ...visit, pieces: ['dentist'] };
  const ctx = { today: TUE, nowMin: 600, text: 'dentist friday 3pm', used: ['friday 3pm'] };
  eq('quick check: nonsense is caught', [
    nonsense(good, ctx), nonsense({ ...good, date: '2026-12-21' }, ctx), nonsense({ ...good, date: '2026-02-30' }, ctx),
    nonsense({ ...good, minutes: 600 }, ctx), nonsense({ ...good, name: '' }, ctx), nonsense(good, { ...ctx, used: ['3pm'] }),
  ], ['', 'day', 'day', 'length', 'no name', 'words']);
} // end: quick add

// The tree of your life: a plan's time and how it moved
{
  const p = { id: 'p', kind: 'plan', horizon: '5y', title: 'Home', period: '2029', firstTime: { horizon: '5y', period: '2029' } };
  eq('times sort: a month, the rest of its year, later years, someday', [
    { horizon: '1y', period: '2027' }, { horizon: '5y', period: 'later' }, { horizon: '1m', period: '2027-02' }, { horizon: '5y', period: '2041' }, { horizon: '1m' },
  ].map(timeKey), ['2027-13', '9999-99', '2027-02', '2041-13', '9999-99']);
  const once = withMove(p, { horizon: '5y', period: '2031' }, 'late', { now: 5 });
  eq('a move keeps where it was, when and why', [once.period, once.moves, once.firstTime], ['2031', [{ from: { horizon: '5y', period: '2029' }, to: { horizon: '5y', period: '2031' }, at: 5, why: 'late' }], { horizon: '5y', period: '2029' }]);
  eq('saving at the same time is not a move', withMove(p, planTime(p), 'choice') === p, true);
  const twice = withMove(once, { horizon: '5y', period: 'later' }, 'choice', { now: 6 });
  eq('moves in words', [moveWords(p), moveWords(once), moveWords(twice), moveWords(withMove({ ...p, firstTime: undefined }, { horizon: '5y', period: '2030' }, 'change'))], [
    '', 'First planned for 2029. Moved once, running late.', 'First planned for 2029. Moved twice: once running late and once on purpose.', 'Moved once because something changed.']);
  const why = (...whys) => moveWords({ moves: whys.map((w) => ({ why: w })) });
  eq('a move a change caused is never called on purpose or late', [why('choice', 'change'), why('change', 'late', 'choice'), why('choice', 'choice'), why('change', 'change'), why('late', 'late'), why('change', 'choice', 'choice')], [
    'Moved twice: once on purpose and once because something changed.', 'Moved 3 times: once running late, once on purpose and once because something changed.', 'Moved twice, on purpose.', 'Moved twice because something changed.', 'Moved twice, running late each time.', 'Moved 3 times: twice on purpose and once because something changed.']);
  const wider = withMove({ ...p, horizon: '1y', period: '2027' }, { horizon: '5y', period: '2027' }, 'choice');
  eq('a longer span for the same year is saved, and is not a move', [wider.horizon, wider.moves], ['5y', undefined]);
}

// The past, as much of a date as you know
{
  const T = '2026-12-23';
  eq('a year, a month or a day is enough', [readWhen({ year: '2014' }, T), readWhen({ year: '2014', month: '6' }, T), readWhen({ year: '2014', month: '6', day: '2' }, T), readWhen({}, T)],
    [{ on: '2014' }, { on: '2014-06' }, { on: '2014-06-02' }, { on: null }]);
  eq('what cannot be a time in the past is said', [{ month: '6' }, { year: '14' }, { year: '2014', day: '3' }, { year: '2015', month: '2', day: '29' }, { year: '2027' }, { year: '2026', month: '12', day: '24' }, { year: '2014', month: '1', day: 'x' }]
    .map((x) => !!readWhen(x, T).error), [true, true, true, true, true, true, true]);
  eq('today and this month count as the past', [readWhen({ year: '2026', month: '12', day: '23' }, T).on, readWhen({ year: '2026', month: '12' }, T).on], ['2026-12-23', '2026-12']);
  eq('the boxes get back what was saved', [whenParts('2014-06-02'), whenParts('2014'), whenParts(null)], [{ year: '2014', month: '6', day: '2' }, { year: '2014', month: '', day: '' }, { year: '', month: '', day: '' }]);
  eq('dates in words', [whenWords('2014'), whenWords('2014-06'), whenWords('2014-06-02'), whenWords(undefined), markWhen({ on: '2014', end: '2019-05', about: true })], ['2014', 'June 2014', 'June 2, 2014', 'No date', 'About 2014 to May 2019']);
  eq('under its own year, the year is not said again', [{ on: '2014' }, { on: '2014', about: true }, { on: '2014-06' }, { on: '2014-06-02', about: true }, { on: '2014', end: '2016' }].map(whenUnder), ['', 'A guess', 'June', 'About June 2', '2014 to 2016']);
  eq('an end can be less exact than its start, but not before it', [markError({ title: 'a', on: '2014-06', end: '2014' }), !!markError({ title: 'a', on: '2014-06', end: '2014-05' }), !!markError({ title: 'a', on: '2014', end: '2013-12' }), !!markError({ title: ' ', on: '2014' }), !!markError({ title: 'a' })], ['', true, true, true, true]);
  eq('a mark is cleaned before saving', cleanMark({ title: '  Moved   house ', on: '2014', end: '', about: 1, note: 'a \n\n\n\nb ' }), { title: 'Moved house', on: '2014', end: null, going: false, about: true, note: 'a\n\nb' });
  eq('something still going says so, and keeps no end', [cleanMark({ title: 'a', on: '2014', end: '2016', going: true }).end, markWhen({ on: '2014', going: true }), whenUnder({ on: '2014-06', going: true, about: true })], [null, '2014 to now', 'About June 2014 to now']);
}

// The stops
{
  const T = '2026-12-23';
  const at = (key) => new Date(`${key}T12:00`).getTime();
  const plan = (id, horizon, period, over = {}) => ({ id, kind: 'plan', horizon, title: id, period, status: 'active', createdAt: 1, ...over });
  const mark = (id, on, over = {}) => ({ id, kind: 'mark', title: id, on, end: null, createdAt: 1, ...over });
  eq('with nothing yet there is still Now', treeStops([], T).map((s) => [s.key, s.sub]), [['now', 'December 2026']]);
  const life = [
    plan('month', '1m', '2026-12'), plan('next', '1m', '2027-01'), plan('year', '1y', '2026'), plan('nextYear', '1y', '2027'), plan('by27', '5y', '2027'),
    plan('far', '5y', '2041'), plan('some', '5y', 'later'), plan('over', '1m', '2026-10'), plan('overYear', '1y', '2025'),
    plan('done', '1m', '2026-03', { status: 'done', closedAt: at('2026-03-30') }), plan('dropped', '1y', '2024', { status: 'dropped', closedAt: at('2024-02-01') }), plan('oldDone', '1y', '2023', { status: 'done' }),
    plan('gone', '1y', '2030', { deleted: true }), { id: 'f', kind: 'framework', name: 'x' }, { id: 'r', kind: 'record' },
    mark('school', '2009-09'), mark('born', '2005-12-11'), mark('edge', '2016'), mark('before', '2015'), mark('lost', undefined), mark('off', '2010', { deleted: true }),
    { id: 'c', kind: 'change', title: 'Shop closed', on: '2024-05' },
  ];
  const stops = treeStops(life, T);
  eq('stops run in time order, only where there is something', stops.map((s) => s.label), ['2000s', '2010 to 2015', '2016', '2023', '2024', '2026 so far', 'Now', 'Rest of 2026', 'January 2027', '2027', '2041', 'Someday']);
  const ids = (key) => { const s = stops.find((x) => x.key === key); return [...s.past.map((x) => x.rec.id), ...s.plans.map((p) => p.id)]; };
  eq('each thing is in its stop, plans whose time is over waiting at Now', [ids('d2000'), ids('y2024'), ids('now'), ids('rest'), ids('a2027'), ids('someday')], [['school', 'born'].sort((a) => (a === 'born' ? -1 : 1)), ['dropped', 'c'], ['overYear', 'over', 'month'], ['year'], ['by27', 'nextYear'], ['some']]);
  eq('a mark with no date can still be found, in this year', ids('sofar'), ['lost', 'done']);
  eq('years with nothing are said in words', stops.filter((s) => s.gap).map((s) => [s.key, s.gap.words, s.gap.behind]), [['y2023', '6 years, nothing added', true], ['sofar', '1 year, nothing added', true], ['a2041', '13 years, nothing planned', false]]);
  const lived = treeStops([mark('a', '2017'), mark('In Ohio', '2016', { end: '2020' }), mark('b', '2020')], T);
  eq('years something went on through say so', lived.map((s) => s.gap?.words || ''), ['', '', '2 years, during "In Ohio"', '5 years, nothing added']);
  const gapsOf = (...marks) => treeStops(marks, T).map((s) => s.gap?.words || '').filter(Boolean);
  eq('years only partly covered say how many', [
    gapsOf(mark('Shop', '2017', { end: '2024' })), gapsOf(mark('Shop', '2016', { end: '2022' }), mark('b', '2020'), mark('c', '2025')), gapsOf(mark('Home', '2018', { going: true })),
    gapsOf(mark('Short', '2017', { end: '2018' }), mark('Long', '2017', { end: '2021' })), gapsOf({ id: 'c', kind: 'change', title: 'Ill', on: '2020', end: '2023' }),
  ], [['8 years, 7 of them during "Shop"'], ['3 years, during "Shop"', '4 years, 2 of them during "Shop"'], ['7 years, during "Home"'], ['8 years, 4 of them during "Long"'], ['5 years, 3 of them during "Ill"']]);
  const newYear = [plan('y', '1y', '2026', { status: 'done', closedAt: at('2027-01-01'), closedOn: { on: '2026', at: at('2027-01-01') } }), plan('m', '1m', '2026-12', { status: 'done', closedAt: at('2027-01-01'), closedOn: { on: '2026-12', at: at('2027-01-01') } })];
  eq('a plan marked done on January 1 stays in the year it was finished', treeStops(newYear, '2027-01-01').map((s) => [s.key, s.past.map((x) => x.on)]), [['y2026', ['2026', '2026-12']], ['now', []]]);
  const sameDay = treeStops([plan('ended', '1y', '2027', { status: 'dropped', closedAt: at(T), endedBy: { id: 'c', at: at(T) } }), { id: 'c', kind: 'change', title: 'Laid off', on: T, createdAt: 9 }], T)[0].past;
  eq('on the same day, what changed comes before the plan it ended', sameDay.map((x) => [x.rec.id, pastWord(x)]), [['c', 'Something changed'], ['ended', 'Ended by a change']]);
  // Version 38 sets status and closedAt, and carries along what it doesn't know.
  const again = (over) => treeStops([plan('again', '1y', '2026', { closedAt: at(T), ...over })], T).flatMap((s) => s.past.map((x) => [s.key, x.on, pastWord(x)]))[0];
  eq('a plan version 38 opened and closed again is filed by that closing, not the one before', [
    again({ status: 'done', closedOn: { on: '2023', at: at('2025-01-01') } }), again({ status: 'dropped', endedBy: { id: 'c', at: at('2025-01-01') } }),
  ], [['sofar', T, 'Done'], ['sofar', T, 'Dropped']]);
  eq('a plan says when the bigger one is not in play', [{}, { status: 'done' }, { status: 'dropped' }, { status: 'dropped', closedAt: 5, endedBy: { id: 'c', at: 5 } }].map((o) => servesWords({ parentId: 'up' }, [plan('up', '5y', '2031', o)])).concat(servesWords({ parentId: 'x' }, [])), ['up', 'up (done)', 'up (dropped)', 'up (ended)', '']);
  eq('finds the stop of a plan or a mark', [stopOf(stops, 'far').key, stopOf(stops, 'school').key, stopOf(stops, 'gone')], ['a2041', 'd2000', null]);
  const many = treeStops([...Array.from({ length: 100 }, (_, i) => mark(`m${i}`, String(2005 + (i % 22)))), ...Array.from({ length: 60 }, (_, i) => plan(`d${i}`, '1m', '2025-01', { status: 'done', closedAt: at(`${2022 + (i % 5)}-06-01`) }))], T);
  eq('a hundred marks and sixty finished plans stay fourteen stops', many.length, 14);
  eq('no stop shows more than a few by name', many.every((s) => pastShown(s).named.length <= SHOW.stop + 1), true);
  const shown = pastShown({ past: [...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ type: 'mark', rec: { id } })), { type: 'change', rec: { id: 'z' } }, ...[1, 2, 3].map((id) => ({ type: 'done', rec: { id } })), { type: 'dropped', rec: { id: 9 } }] });
  eq('what changed is always named; the rest is counted in words', [shown.named.map((x) => x.rec.id), shown.counts], [['a', 'b', 'c', 'z'], ['3 more', '3 plans done, 1 dropped']]);
  eq('one more is shown, not counted', pastShown({ past: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ type: 'mark', rec: { id } })) }).counts, []);
  eq('find matches every word, in names, notes and times', [findInTree(stops, 'SHOP 2024').map((x) => x.id), findInTree(stops, 'by 2041').map((x) => x.id), findInTree(stops, '  '), findInTree(stops, 'nowhere')], [['c'], ['far'], [], []]);
  const text = treeText(stops, { life, tasks: [], moneyPlans: [], accounts: [], transactions: [] }, T);
  eq('the text has every stop, and gaps in words', [text.map((x) => x.heading)[6], text.at(-2).gap, text.at(-2).lines], ['Now, December 2026', '13 years, nothing planned', ['far. By 2041. Not known. Nothing linked.']]);
}

// What a typed name can hold is escaped by the screen; here, odd records must not stop it drawing.
{
  const T = '2026-12-23';
  const odd = [{ id: '1', kind: 'mark' }, { id: '2', kind: 'mark', title: 'x', on: 'soon', end: 5 }, { id: '3', kind: 'change', title: 'y', on: '2020', hits: null }, { id: '4', kind: 'plan', title: 'z', horizon: '1m', period: '2026-12' }, { id: '5', kind: 'later-kind', title: 'q' }];
  eq('records missing things still draw', [treeText(treeStops(odd, T), { life: odd, tasks: [], moneyPlans: [], accounts: [], transactions: [] }, T).length > 1, findInTree(treeStops(odd, T), 'y').length], [true, 1]);
}

// Something changed
{
  const plans = [{ id: 'a', horizon: '1m', period: '2027-01', parentId: 'y', title: 'A' }, { id: 'b', horizon: '1y', period: '2027', title: 'B' }, { id: 'c', horizon: '5y', period: '2031', title: 'C' }, { id: 'y', horizon: '1y', period: '2027', parentId: 'c', title: 'Y' }];
  const recs = applyChange({ id: 'x', title: 'Shop closed', on: '2026-12' }, plans, { a: { did: 'move', to: { horizon: '1y', period: '2028' } }, b: { did: 'end' }, c: { did: 'keep' } }, 9);
  eq('one save holds the change and the plans it moved or ended', recs.map((r) => [r.id, r.kind || '', r.status || '', r.period || '', r.endedBy?.id || '']), [['x', 'change', '', '', ''], ['a', '', '', '2028', ''], ['b', '', 'dropped', '2027', 'x']]);
  eq('the change keeps what it did', recs[0].hits.map((h) => [h.planId, h.did]), [['a', 'move'], ['b', 'end'], ['c', 'keep']]);
  eq('a moved plan says a change moved it, and still serves something bigger', [recs[1].moves[0].why, recs[1].moves[0].by, recs[1].parentId], ['change', 'x', 'c']);
  const again = applyChange(recs[0], [plans[2]], { c: { did: 'end' } }, 10);
  eq('going through plans again adds to what it did', again[0].hits.map((h) => [h.planId, h.did]), [['a', 'move'], ['b', 'end'], ['c', 'end']]);
  eq('what it did, in words', [hitWords(recs[0]), hitWords({}), hitWords({ hits: [{ did: 'keep' }] })], ['Moved 1, ended 1, kept 1.', '', 'It left your plans as they were.']);
  const kept = applyChange(recs[0], plans, { a: { did: 'keep' }, c: { did: 'keep' } }, 11);
  eq('gone through twice, each plan still counts once', hitWords(kept[0]), 'Moved 1, ended 1, kept 1.');
  const both = applyChange({ id: 'x' }, [{ id: 'm', horizon: '1m', period: '2026-12', parentId: 'y' }, plans[3]], { m: { did: 'move', to: { horizon: '1y', period: '2027' } }, y: { did: 'move', to: { horizon: '5y', period: '2031' } } }, 9);
  eq('moved together, a plan still serves the bigger one', [both[1].parentId, both[2].parentId], ['y', null]);
  eq('a year later, it still serves what it did', applyChange({ id: 'x' }, plans, { y: { did: 'move', to: { horizon: '1y', period: '2028' } } })[1].parentId, 'c');
  eq('moving to the time it already has is keeping it', applyChange({ id: 'x' }, [plans[1]], { b: { did: 'move', to: { horizon: '1y', period: '2027' } } }).length, 1);
}

// Where a plan stands
{
  const T = '2026-12-23';
  const ms = (key) => new Date(`${key}T12:00`).getTime();
  const p = { id: 'p', kind: 'plan', horizon: '1y', title: 'P', period: '2027', status: 'active' };
  const data = (over = {}) => ({ life: [p], tasks: [], moneyPlans: [], accounts: [], transactions: [], ...over });
  const stand = (over, plan = p) => standing(plan, data(over), T);
  const t = (id, over = {}) => ({ id, title: id, planIds: ['p'], doneAt: null, createdAt: ms('2026-12-01'), ...over });
  eq('with nothing linked it does not guess', stand({}), { key: 'unknown', word: 'Not known', why: 'Nothing linked.' });
  eq('linked but untouched is not started', stand({ tasks: [t('a')] }).key, 'notStarted');
  eq('something linked done this month is moving', [stand({ tasks: [t('a'), t('b', { doneAt: ms('2026-12-20') })] }).key, stand({ tasks: [t('a'), t('b', { doneAt: ms('2026-12-20') })] }).why], ['moving', '1 of 2 tasks done.']);
  eq('done long ago is not moving, and says since when', stand({ tasks: [t('a'), t('b', { doneAt: ms('2026-09-02') })] }), { key: 'unknown', word: 'Not known', why: 'Nothing linked has moved since Sep 2.' });
  eq('a linked task past its date is behind, even with others done', stand({ tasks: [t('Ring', { deadline: { date: '2026-12-10' } }), t('b', { doneAt: ms('2026-12-20') })] }), { key: 'behind', word: 'Behind', why: '"Ring" was due Dec 10.' });
  eq('everything linked done asks, and never says finished', stand({ tasks: [t('b', { doneAt: ms('2026-10-20') })] }).why, 'Everything linked is done. Is it?');
  const over = { ...p, period: '2025' };
  eq('a plan still open past its time is behind; with everything done, it asks', [stand({}, over).key, stand({ tasks: [t('b', { doneAt: ms('2026-12-20') })] }, over).key], ['behind', 'unknown']);
  eq('someday is never past its time', stand({}, { ...p, horizon: '5y', period: 'later' }).key, 'unknown');
  const goal = (g, bal, txns = []) => stand({ moneyPlans: [{ id: 'g', kind: 'goal', name: 'Fund', target: 100000, accountId: 'x', share: null, planIds: ['p'], createdAt: ms('2026-01-01'), ...g }], accounts: [{ id: 'x', balance: bal == null ? null : { amount: bal, asOf: '2026-12-22', by: 'hand' } }], transactions: txns });
  const paid = [{ id: 't', accountId: 'x', date: '2026-12-15', amount: 5000 }];
  eq('a money goal: no balance, past its date, under an even pace, going up, still', [goal({}, null).key, goal({ by: '2026-11-01' }, 5000).key, goal({ by: '2027-01-31' }, 5000).key, goal({ by: '2027-12-31' }, 90000, paid).key, goal({}, 5000).key], ['unknown', 'behind', 'behind', 'moving', 'unknown']);
  const old = (g, bal, asOf) => stand({ moneyPlans: [{ id: 'g', kind: 'goal', name: 'Fund', target: 100000, accountId: 'x', share: null, planIds: ['p'], createdAt: ms('2026-06-01'), ...g }], accounts: [{ id: 'x', balance: { amount: bal, asOf, by: 'hand' } }] });
  eq('an old balance is dated, not judged', [old({ by: '2027-06-30' }, 10000, '2026-07-01'), old({ by: '2026-11-01' }, 10000, '2025-07-01').why, old({}, 100000, '2026-07-01').key], [
    { key: 'unknown', word: 'Not known', why: '$100.00 of $1,000.00 saved as of Jul 1. No newer balance.' }, '$100.00 of $1,000.00 saved as of Jul 1, 2025, and it was due Nov 1. No newer balance.', 'unknown']);
  const kid = { id: 'k', kind: 'plan', horizon: '1m', title: 'K', period: '2026-12', parentId: 'p', status: 'active' };
  eq('a smaller plan moving moves what it serves; one behind does not make it behind', [
    stand({ life: [p, kid], tasks: [{ ...t('a', { doneAt: ms('2026-12-20') }), planIds: ['k'] }, { ...t('b'), planIds: ['k'] }] }).key,
    stand({ life: [p, kid], tasks: [{ ...t('a', { deadline: { date: '2026-12-01' } }), planIds: ['k'] }] }), stand({ life: [p, kid] }).key,
  ], ['moving', { key: 'unknown', word: 'Not known', why: '"K" serves it and is behind.' }, 'unknown']);
  const kidDone = (over) => stand({ life: [p, { ...kid, status: 'done', closedAt: ms(T), ...over }, { ...kid, id: 'k2' }] }).key;
  eq('a smaller plan finished long ago but marked today is not news', [kidDone({}), kidDone({ closedOn: { on: '2026-12', at: ms(T) } }), kidDone({ closedOn: { on: '2026-08', at: ms(T) } })], ['moving', 'moving', 'unknown']);
  eq('two plans that serve each other do not go round for ever', stand({ life: [{ ...p, parentId: 'k' }, kid] }, { ...p, parentId: 'k' }).key, 'unknown');
  const daily = (id, day, over = {}) => t(id, { title: 'Walk', repeat: { unit: 'day', every: 1 }, on: day, createdAt: ms('2026-12-10'), ...over });
  eq('a routine kept is moving; one mostly missed is behind', [
    stand({ tasks: [...Array.from({ length: 11 }, (_, i) => daily(`d${i}`, '2026-12-12', { doneAt: ms(`2026-12-${11 + i}`) })), daily('open', '2026-12-23')] }).key,
    stand({ tasks: [daily('d', '2026-12-11', { doneAt: ms('2026-12-11') }), daily('open', '2026-12-12')] }).key,
  ], ['moving', 'behind']);
}

// The form filled in from quick add: a repeat changed and changed back is the one it was filled in with.
{
  const dlg = document.body.appendChild(document.createElement('dialog'));
  dlg.id = 'dlg';
  const filled = (repeat, on, steps) => {
    openTaskEditor(null, { fields: {
      title: 'Pay rent', repeat: { every: 1, until: null, after: 'schedule', ...repeat }, on, repeatFrom: on,
      scheduled: { date: on, start: 540 }, deadline: { date: on, min: 1020 },
    } });
    const f = dlg.querySelector('form').elements;
    for (const [name, value] of steps) {
      f[name].value = value;
      for (const type of ['input', 'change']) f[name].dispatchEvent(new Event(type, { bubbles: true }));
    }
    const got = [f.rOn.value, f.sDate.value, f.dDate.value, f.rMonthBy.value];
    closeDialog();
    return got;
  };
  const away = [['rUnit', 'week'], ['rUnit', 'month']];
  const month = (monthBy) => ({ unit: 'month', monthBy });
  const same = (day, by) => [day, day, day, by];
  eq('quick add form: changing the unit moves the first day', filled(month('last'), '2099-12-30', away.slice(0, 1))[0] < '2099-12-30', true);
  eq('quick add form: changing the unit back brings it all back', [
    filled(month('last'), '2099-12-30', away), filled(month('date'), '2099-01-05', away), filled(month('nth'), '2099-01-06', away),
    filled(month('date'), '2099-01-05', [['rEvery', '2'], ...away]), filled(month('date'), '2099-01-05', [['rMonthBy', 'nth'], ...away]),
  ], [same('2099-12-30', 'last'), same('2099-01-05', 'date'), same('2099-01-06', 'nth'), same('2099-01-05', 'date'), same('2099-01-05', 'nth')]);
  eq('quick add form: a first day picked by hand stays', filled(month('date'), '2099-01-05', [['rOn', '2099-01-20'], ...away])[0], '2099-01-20');
  dlg.remove();
}

// The forms on the Plans page, with made-up plans and nothing saved.
{
  const dlg = document.body.appendChild(document.createElement('dialog'));
  dlg.id = 'dlg';
  const press = (sel) => dlg.querySelector(sel).click();
  const life = state.life;
  const yearly = { id: 'small', kind: 'plan', horizon: '1y', period: '2098', parentId: 'big', title: 'Small' };
  state.life = [yearly, { id: 'big', kind: 'plan', horizon: '5y', period: '2099', title: 'Big' }, { id: 'c', kind: 'change', title: 'Laid off', on: '2020' }];

  planDialog(yearly);
  const f = dlg.querySelector('form').elements;
  press('[name="horizon"][value="1m"]');
  const month = [f.period.value === '2098', f.parentId.value];
  press('[name="horizon"][value="1y"]');
  eq('plan form: back at its own span, a plan has its own year and bigger plan again', [month, f.period.value, f.parentId.value], [[false, ''], '2098', 'big']);
  closeDialog();

  runAction('change-edit', { dataset: { id: 'c' } });
  const sum = () => dlg.querySelector('.change-sum').textContent;
  const said = [sum()];
  for (const answer of ['keep', 'end', 'move', 'keep']) {
    press('[data-role="plans"]');
    press(`[name="p-small"][value="${answer}"]`);
    press('[data-role="back"]');
    said.push(sum());
  }
  eq('something changed: after Back, what Save would still do to the plans is said', said, ['', '', 'Keep 1, move 0, end 1', 'Keep 1, move 1, end 0', '']);
  const all = (did) => ({ a: { did: 'keep' }, b: { did } });
  eq('something changed: Save after Back goes through the plans once one is moved or ended', [plansCount(all('keep'), false), plansCount(all('end'), false), plansCount(all('move'), false), plansCount(all('keep'), true)], [false, true, true, true]);
  closeDialog();

  const page = document.body.appendChild(document.createElement('div'));
  const draw = () => { page.innerHTML = '<button data-action="mark-add">From your past</button><button data-action="mark-add" data-value="2014">Add to 2014</button>'; };
  const back = [];
  for (const [n, still] of [[0, true], [1, true], [1, false]]) {
    draw();
    page.children[n].focus();
    runAction('mark-add', page.children[n]);
    draw();
    if (!still) page.children[1].remove();
    dlg.close();
    dlg.dispatchEvent(new Event('close')); // now: the browser's own waits for a frame, and a tab out of view draws none
    back.push(document.activeElement.textContent);
  }
  eq('from your past: closed with nothing added, the keyboard is on the button that opened it, drawn again or not', back, ['From your past', 'Add to 2014', 'From your past']);
  page.remove();
  closeDialog();
  state.life = life;
  dlg.remove();
}

// Forms left half typed: what was typed goes on top of what was saved since.
{
  const M = (o) => new Map(Object.entries(o));
  const lay = (kind, was, typed, since, saved = true) => {
    const { set, both } = onTop(kind, { was: M(was), now: M({ ...was, ...typed }), fresh: M({ ...was, ...since }), saved });
    return [Object.fromEntries(set), both];
  };
  const task = { title: 'Sand', minutes: '30', 'hasDeadline|on': false, dDate: '', dTime: '', 'day|1': false, 'day|2': false };
  eq('half typed: only what was typed is put back', lay('task', task, { title: 'Sand it' }, { minutes: '60', 'hasDeadline|on': true, dDate: '2027-02-03' }), [{ title: 'Sand it' }, []]);
  eq('half typed: changed in both places, yours stays and it says so', lay('task', task, { title: 'Sand it' }, { title: 'Paint', minutes: '60' }), [{ title: 'Sand it' }, ['name']]);
  eq('half typed: changed to the same thing says nothing', lay('task', task, { title: 'Paint' }, { title: 'Paint' }), [{ title: 'Paint' }, []]);
  eq('half typed: a due date is one thing, its time and day together', lay('task', task, { 'hasDeadline|on': true, dDate: '2027-01-01' }, { 'hasDeadline|on': true, dDate: '2027-02-03', dTime: '09:00' }),
    [{ 'hasDeadline|on': true, dDate: '2027-01-01', dTime: '' }, ['due date']]);
  eq('half typed: the form opened another way isn\'t a change', lay('task', task, { title: 'Sand it' }, { title: 'x' }, false), [{ title: 'Sand it' }, []]);
  const piece = { name: 'Sweep', 'conflictsWith|a': false, 'conflictsWith|b': false };
  eq('half typed: a practice\'s name changed in both places says so', lay('piece', piece, { name: 'Sweep up' }, { name: 'Mop' }), [{ name: 'Sweep up' }, ['name']]);
  eq('half typed: links ticked in both places add up', lay('piece', piece, { 'conflictsWith|a': true }, { 'conflictsWith|b': true }), [{ 'conflictsWith|a': true }, []]);
}

// Report
const ran = (name) => (err) => results.push({ name: `${name} ran`, ok: false, a: String(err?.stack || err), e: 'no error' });
await cryptoChecks().catch(ran('encryption checks'));
await syncCryptoChecks().catch(ran('sync encryption checks'));
await idChecks().catch(ran('record id checks'));
await pushChecks().catch(ran('push checks'));
await notifyChecks().catch(ran('notification checks'));
await notifyServerChecks().catch(ran('notification server checks'));
await fileChecks().catch(ran('file checks'));
const memory = new MemoryDb();
let memoryCode = '';
let memoryAhead = 0;
await serverChecks('server', (route, body) => sendTo(memory, route, body, Date.now() + memoryAhead, 'POST', { resetCode: memoryCode }), { setAhead: (ms) => { memoryAhead = ms; }, setCode: (c) => { memoryCode = c; } }).catch(ran('server checks'));
eq('server: requests must be POST', (await sendTo(memory, 'pull', null, undefined, 'GET')).status, 405);
// ?server also checks the stand-in; ?server=live the real server. Both have to be unclaimed
// (nobody using them yet), and both end erased.
const target = new URLSearchParams(location.search).get('server');
if (target === 'live') await serverChecks('live server', sendToLive).catch(ran('live server checks'));
else if (target !== null) await serverChecks('stand-in', sendToStandIn, { setAhead: (ms) => sendToStandIn('clock', { ahead: ms }), setCode: (code) => sendToStandIn('free/code', { code }) }).catch(ran('stand-in checks'));
const failed = results.filter((r) => !r.ok);
document.title = failed.length ? `FAIL ${failed.length} of ${results.length}` : `PASS ${results.length}`;
document.getElementById('summary').textContent = failed.length
  ? `${failed.length} of ${results.length} checks failed`
  : `All ${results.length} checks passed`;
document.getElementById('summary').className = failed.length ? 'fail' : 'pass';
document.getElementById('list').innerHTML = results
  .map((r) => `<li class="${r.ok ? 'pass' : 'fail'}">${r.ok ? 'Pass' : 'Fail'}: ${esc(r.name)}${r.ok ? '' : `<br><small>got ${esc(r.a)}, expected ${esc(r.e)}</small>`}</li>`)
  .join('');
