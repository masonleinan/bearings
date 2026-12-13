// Checks for the date, timing, planning, money, encryption and sync logic. Open tests.html to run them.
// Uses fixed dates: 2026-12-07 is a Monday.
// tests.html?server also runs the sync server checks against the stand-in in tools/serve.py.
// It needs a fresh stand-in (restart serve.py) and erases it at the end.

import { fmtTime, fmtRangeShort, fmtDay, dayWord, addDays, startOfWeek, diffDays, weekday } from './dates.js';
import { daysLabel, timingLabel, checkPlacement, deadlineState } from './timing.js';
import {
  eventOccurrences, isMissed, findFreeSlot, laterToday, nextDaySlot, layoutLanes, blockedRanges, toBeScheduled,
  dueOn, oneOffDays,
} from './plan.js';
import * as cx from './crypto.js';
import { ruleOf, occursOn, nextOn, addUnits, describeRule, nextTask, monthChoices } from './repeat.js';
import { pick } from './merge.js';
import { handle, MemoryDb, PAGE, LINK_TRIES, nextDue, takeDue, deliver, LATE_LIMIT } from '../server/core.js';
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
import { parseAlert, bankOf, filterSearch, unentity, reconcile, alreadyThere } from './alerts.js';
import { senderName, gmailLabelLink, cleanLabel, unreadText } from './school.js';
import { groupOf, cleanField, recordTitle, spanWord, recordError, recordsIn, historyGaps, historyCheck, gapWord, masked, copied } from './records.js';
import { cleanText, cleanName, aboutBySection, magnetism, linksOf, cleanLinks, layerOf, statusOf, frameworkError, cleanMarks, testsFor, fitSummary, testError, updatedWord, periodLabel, periodChoices, periodEnded, carriedPeriod, plansAt, planError, planGaps, taskProgress, withPlan, frameworkChanged, changedUnder } from './life.js';
import { moneyPicture, checkPurchase, fitsOn, findPay, suggestWeekly } from './afford.js';
import { weeklyQuestion, notesFor, routinesFor, stalledPlans, spendingFor, drift, readPiecesImport, planPiecesImport } from './magnetism.js';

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
eq('fmtSigned', [fmtSigned(61200), fmtSigned(-4210)], ['+$612.00', '−$42.10']);
eq('date ISO', parseDate('2026-12-08'), '2026-12-08');
eq('date US', parseDate('12/08/2026'), '2026-12-08');
eq('date US short', parseDate('12/8/26'), '2026-12-08');
eq('date day first when it must be', parseDate('25/12/2026'), '2026-12-25');
eq('date OFX', parseDate('20261208120000.000[-7:MST]'), '2026-12-08');
eq('date with month name', [parseDate('Dec 8, 2026'), parseDate('8 Dec 2026'), parseDate('December 8 2026')], ['2026-12-08', '2026-12-08', '2026-12-08']);
eq('date with time after it', parseDate('12/08/2026 10:30 AM'), '2026-12-08');
eq('date not real', [parseDate('02/30/2026'), parseDate('13/13/2026'), parseDate('soon')], [null, null, null]);

// Money: CSV files
const csvA = '﻿Account: Checking ****1234\r\nExported 12/09/2026\r\n\r\n"Posting Date","Description","Amount","Balance"\r\n'
  + '12/08/2026,"GROCERY OUTLET, BOISE",-42.10,"1,570.00"\r\n12/08/2026,COFFEE,-5.00,"1,612.10"\r\n'
  + '12/07/2026,PAYROLL,612.00,"1,617.10"\r\nnot a date,odd,1.00,\r\n';
const rowsA = readCsv(csvA);
eq('csv skips the lines above the header', findHeader(rowsA), 2);
eq('csv keeps commas inside quotes', rowsA[3][1], 'GROCERY OUTLET, BOISE');
const mapA = guessColumns(rowsA[2]);
eq('csv guesses columns', [mapA.date, mapA.desc, mapA.amount, mapA.balance, mapA.mode], [0, 1, 2, 3, 'amount']);
const readA = csvItems(rowsA, 3, mapA);
eq('csv items', readA.items.map((i) => [i.date, i.amount, i.description]), [
  ['2026-12-08', -4210, 'GROCERY OUTLET, BOISE'], ['2026-12-08', -500, 'COFFEE'], ['2026-12-07', 61200, 'PAYROLL']]);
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
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261208120000.000[-7:MST]<TRNAMT>-42.10<FITID>A1<NAME>GROCERY OUTLET<MEMO>POS PURCHASE</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261207<TRNAMT>612.00<FITID>A2<NAME>PAYROLL &amp; CO</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>1570.00<DTASOF>20261208</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
eq('ofx is recognized', [isOfx(ofx), isOfx(csvA)], [true, false]);
const ofxSt = readOfx(ofx);
eq('ofx one account', [ofxSt.length, ofxSt[0].account, ofxSt[0].card, ofxSt[0].kind], [1, '987654321', false, 'checking']);
eq('ofx items', ofxSt[0].items.map((i) => [i.date, i.amount, i.description, i.fitid]), [
  ['2026-12-08', -4210, 'GROCERY OUTLET POS PURCHASE', 'A1'], ['2026-12-07', 61200, 'PAYROLL & CO', 'A2']]);
eq('ofx balance', ofxSt[0].balance, { amount: 157000, asOf: '2026-12-08' });
eq('ofx card statement', readOfx('<OFX><CCSTMTRS><CCACCTFROM><ACCTID>4111</CCACCTFROM><STMTTRN><DTPOSTED>20261201<TRNAMT>-9.99<FITID>C1<NAME>Stream</STMTTRN></CCSTMTRS></OFX>')
  .map((s) => [s.card, s.kind, s.account, s.items.length]), [[true, 'card', '4111', 1]]);

// Money: what's new in a download that overlaps an earlier one
const it = (date, amount, description, fitid) => ({ date, amount, description, fitid });
eq('ids tell twin purchases apart', idTexts('acc', [it('2026-12-08', -500, 'Coffee'), it('2026-12-08', -500, 'COFFEE')], 'csv'),
  ['acc|2026-12-08|-500|coffee|1', 'acc|2026-12-08|-500|coffee|2']);
eq('ofx ids use the bank\'s id', idTexts('acc', [it('2026-12-08', -500, 'Coffee', 'F9')], 'ofx'), ['acc|ofx|F9']);
const first = [it('2026-12-07', 61200, 'Pay'), it('2026-12-08', -500, 'Coffee')];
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
eq('sort key drops store numbers and card words', sortKey('POS PURCHASE GROCERY OUTLET #123 BOISE ID'), 'grocery outlet boise id');
eq('sort key keeps a one-word name', [sortKey('NETFLIX.COM'), sortKey('Trader Joe\'s #552'), sortKey('#1234')], ['netflix com', 'trader joes', '']);
const rule = (key, categoryId, updatedAt = 1) => ({ id: key, key, categoryId, updatedAt });
const rules = [rule('grocery outlet boise id', 'g'), rule('transfer from branch', TRANSFER), rule('netflix', 's'),
  rule('paypal inst xfer netflix', 's'), rule('paypal inst xfer spotify', 'f')];
const ruleFor = (d) => bestRule(rules, sortKey(d))?.categoryId ?? null;
eq('rule fits the same store in another town', ruleFor('GROCERY OUTLET #77 MERIDIAN ID'), 'g');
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
  { id: 'chk', name: 'ICCU Checking', kind: 'checking', lastImportAt: 1 },
  { id: 'sav', name: 'First Fed Savings', kind: 'savings', lastImportAt: 1 },
  { id: 'crd', name: 'Visa', kind: 'card', lastImportAt: 1 },
  { id: 'br', name: 'Branch', kind: 'other', lastImportAt: null },
];
eq('reads like a transfer', [looksLikeTransfer('ONLINE TRANSFER TO SAV'), looksLikeTransfer('PAYMENT THANK YOU'), looksLikeTransfer('DUTCH BROS')], [true, true, false]);
eq('guesses the other account from its name', [guessOtherAccount('TRANSFER FROM BRANCH', accts, 'chk'), guessOtherAccount('TRANSFER TO SAVINGS', accts, 'chk')], ['br', null]);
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
eq('no pair when nothing says transfer', byId(run([tx('o', 'chk', '2026-12-01', -5000, 'DUTCH BROS'), tx('i', 'sav', '2026-12-01', 5000, 'REFUND')])), {});
eq('no pair more than four days apart', byId(run([tx('o', 'chk', '2026-12-01', -10000, 'TRANSFER TO SAV'), tx('i', 'sav', '2026-12-06', 10000, 'TRANSFER FROM CHK')])), {});
eq('something you sorted as a bill isn\'t paired', byId(run([tx('o', 'chk', '2026-12-01', -8000, 'VERIZON PAYMENT', { categoryId: 'mc-7', sortedBy: 'hand' }), tx('i', 'crd', '2026-12-01', 8000, 'PAYMENT THANK YOU')])), {});
const brRules = [{ ...rule('transfer from branch', TRANSFER), otherAccountId: 'br' }];
const brRun = run([tx('t', 'chk', '2026-12-05', 61200, 'TRANSFER FROM BRANCH')], brRules);
eq('adds Branch\'s side of a transfer', [byId(brRun), brRun.add.map((x) => [x.forId, x.record.accountId, x.record.amount, x.record.description, x.record.source])],
  [{ t: [TRANSFER, 'rule', null] }, [['t', 'br', -61200, 'Transfer to ICCU Checking', 'auto']]]);
const brTyped = run([tx('t', 'chk', '2026-12-05', 61200, 'TRANSFER FROM BRANCH'), tx('h', 'br', '2026-12-04', -61200, 'To ICCU', { categoryId: TRANSFER, sortedBy: 'hand' })], brRules);
eq('pairs with one you typed instead of adding another', [brTyped.add.length, byId(brTyped).t, byId(brTyped).h], [0, [TRANSFER, 'pair', 'h'], [TRANSFER, 'hand', 't']]);
eq('a pair you undid stays undone', run([tx('o', 'chk', '2026-12-01', -10000, 'TRANSFER TO SAV', { noPair: true }), tx('i', 'sav', '2026-12-01', 10000, 'TRANSFER FROM CHK', { noPair: true })]).changed.length, 0);

// Budget: a month's sums and balances
const monthTx = [
  tx('1', 'br', '2026-12-04', 61200, 'Pay', { categoryId: INCOME }),
  tx('2', 'chk', '2026-12-05', 61200, 'TRANSFER FROM BRANCH', { categoryId: TRANSFER }),
  tx('3', 'chk', '2026-12-08', -4210, 'GROCERY OUTLET', { categoryId: 'mc-4' }),
  tx('4', 'chk', '2026-12-09', 1000, 'GROCERY REFUND', { categoryId: 'mc-4' }),
  tx('5', 'chk', '2026-12-09', -500, 'DUTCH BROS'),
  tx('6', 'chk', '2026-11-30', -9999, 'LAST MONTH', { categoryId: 'mc-4' }),
  tx('7', 'chk', '2026-12-10', -800, 'GONE', { categoryId: 'mc-4', deleted: true }),
  tx('8', 'chk', '2026-12-10', -300, 'OLD CATEGORY', { categoryId: 'deleted-cat' }),
];
const dec = monthSummary(monthTx, cats0, '2026-12');
eq('month sums', [dec.income, dec.spent, dec.byCat['mc-4'], dec.unsorted, dec.unsortedOut], [61200, 3210, 3210, 2, 800]);
const chkBal = { id: 'chk', balance: { amount: 100000, asOf: '2026-12-08', by: 'file', setAt: 5 } };
eq('balance adds what came after it', currentBalance(chkBal, monthTx), { amount: 100000 + 1000 - 500 - 300, asOf: '2026-12-10' });
const brBal = { id: 'br', balance: { amount: 8340, asOf: '2026-12-04', by: 'hand', setAt: 100 } };
eq('a typed balance counts same-day ones added after it', [
  currentBalance(brBal, [tx('x', 'br', '2026-12-04', 1000, 'pay', { createdAt: 200 })]).amount,
  currentBalance(brBal, [tx('x', 'br', '2026-12-04', 1000, 'pay', { createdAt: 50 })]).amount], [9340, 8340]);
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
  ...monthly('g', 'GROCERY OUTLET #123', [4200, 3800], ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-12-01']),
  ...monthly('s', 'TRANSFER TO SAVINGS', [10000], ['2026-10-01', '2026-11-01', '2026-12-01'], { categoryId: TRANSFER }),
  ...monthly('o', 'OLD GYM', [3000], ['2026-07-01', '2026-08-01', '2026-09-01']),
  ...monthly('w', 'WILD SWINGS', [1000, 5000], ['2026-10-03', '2026-11-03']),
  ...monthly('p', 'IDAHO POWER', [8000, 9500, 11000], ['2026-09-20', '2026-10-20', '2026-11-19']),
];
const spotted = findBills(spotTx, accts, [], '2026-12-09');
eq('spots monthly charges, not groceries, transfers, old ones or wild amounts', spotted.map((s) => [s.name, s.amount, s.varies, s.next]),
  [['Idaho Power', 11000, true, '2026-12-19'], ['Netflix', 1599, false, '2026-12-12']]);
eq('leaves out what\'s a bill already and what you said isn\'t', findBills(spotTx, accts,
  [{ kind: 'bill', key: 'netflix' }, { kind: 'notBill', key: 'idaho power' }], '2026-12-09').length, 0);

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
  maskNumbers('NETFLIX.COM 12/05'), maskNumbers('STORE #04512 BOISE ID'), maskNumbers('AMAZON MKTPL*X12345'),
], ['ONLINE TRANSFER TO CHK …7890', 'CARD …1234 PURCHASE', 'REF …6789', 'NETFLIX.COM 12/05', 'STORE #04512 BOISE ID', 'AMAZON MKTPL*X12345']);
eq('imported descriptions are masked', [
  csvItems(readCsv('Date,Description,Amount\n12/01/2026,XFER TO SAV 0098765432,-50.00\n'), 1, { date: 0, desc: 1, amount: 2, balance: -1 }).items[0]?.description,
  readOfx('<OFX><STMTRS><STMTTRN><DTPOSTED>20261201<TRNAMT>-5.00<NAME>ACH 123456789012<MEMO>Payment</STMTTRN></STMTRS></OFX>')[0].items[0].description,
], ['XFER TO SAV …5432', 'ACH …9012 Payment']);

// Easy passphrases
const weak = ['aaaaaaaaaaaa', 'abababababab', 'password1234', 'Password!2024', 'qwertyuiop12', 'abcdefghijkl', '123456789012',
  '1990-04-12 5551', 'letmein letmein', 'bearings2026!'];
const strong = ['correct horse battery staple', 'maple kettle orbit 42', 'mydogspot2024', 'Tuesday rain on tin roofs'];
eq('easy passphrases are turned away', weak.filter((p) => !cx.weakPassphrase(p)), []);
eq('good passphrases are fine', strong.filter((p) => cx.weakPassphrase(p)), []);

// Cash
eq('ATM withdrawals and cash deposits', [
  cashMove('ATM WITHDRAWAL 1234 MAIN ST', -20000), cashMove('ATM FEE', -300), cashMove('CASH DEPOSIT BRANCH', 45000),
  cashMove('DEPOSIT AT BRANCH 12', 30000), cashMove('MOBILE CHECK DEPOSIT', 30000), cashMove('ATM DEPOSIT', 10000),
  cashMove('PAYROLL DIRECT DEPOSIT', 150000), cashMove('DUTCH BROS', -600), cashMove('VISA CASH ADVANCE', -10000),
], ['out', null, 'in', 'in', null, 'in', null, null, 'out']);
const cashAccts = [...accts, { id: 'cash', name: 'Cash', kind: 'cash', lastImportAt: null, createdAt: 5 }];
const atm = autoSort([tx('w1', 'chk', '2026-12-05', -20000, 'ATM WITHDRAWAL MAIN ST'), tx('d1', 'chk', '2026-12-06', 45000, 'CASH DEPOSIT BRANCH')], [], cats0, cashAccts);
eq('an ATM withdrawal moves money into cash, a deposit out of it', [
  atm.changed.map((t) => [t.id, t.categoryId, t.otherAccountId]), atm.add.map((a) => [a.forId, a.record.accountId, a.record.amount, a.record.description]),
], [[['w1', TRANSFER, 'cash'], ['d1', TRANSFER, 'cash']], [['w1', 'cash', 20000, 'Taken out of ICCU Checking'], ['d1', 'cash', -45000, 'Deposited to ICCU Checking']]]);
eq('without a cash account they stay unsorted', autoSort([tx('w1', 'chk', '2026-12-05', -20000, 'ATM WITHDRAWAL')], [], cats0, accts).changed.length, 0);
const cashAcct = { id: 'cash', kind: 'cash', balance: { amount: 30000, asOf: '2026-12-01', by: 'hand', setAt: 1 } };
const cashTx = [tx('c1', 'cash', '2026-12-03', 8000, 'Tips', { categoryId: TIPS }), tx('c2', 'cash', '2026-12-05', 20000, 'Transfer from ICCU Checking')];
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
eq('tips this week and month, per shift', tipsSummary([
  tx('a', 'cash', '2026-12-01', 6000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-01' }),
  tx('b', 'cash', '2026-12-07', 4000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-07' }),
  tx('c', 'cash', '2026-12-08', 5000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-08' }),
  tx('d', 'cash', '2026-12-08', 1000, 'Tips', { categoryId: TIPS }),
  tx('e', 'cash', '2026-11-28', 9000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-11-28' }),
], '2026-12-09'), { week: 10000, month: 16000, shifts: 3, perShift: 5000 });
eq('tips can go to cash or an account kept by hand', tipAccounts([
  { id: 'br', name: 'Branch', kind: 'checking', lastImportAt: null, createdAt: 3 },
  { id: 'ff', name: 'First Fed', kind: 'checking', lastImportAt: 5, fileKeys: ['k'], createdAt: 1 },
  { id: 'cash', name: 'Cash', kind: 'cash', createdAt: 2 },
  { id: 'loan', name: 'Loan', kind: 'loan', lastImportAt: null },
  { id: 'old', name: 'Old', kind: 'other', deleted: true },
]).map((a) => a.id), ['cash', 'br']);
eq('two places for one shift count as one shift', tipsSummary([
  tx('a', 'cash', '2026-12-09', 3000, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-09' }),
  tx('b', 'br', '2026-12-09', 4500, 'Tips', { categoryId: TIPS, shiftKey: 'sh|2026-12-09' }),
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
  { id: 'chk', name: 'ICCU Checking', kind: 'checking', lastImportAt: 1, balance: { amount: 100000, asOf: '2026-12-09', by: 'file', setAt: 1 } },
  { id: 'crd', name: 'Visa', kind: 'card', lastImportAt: 1, balance: { amount: -20000, asOf: '2026-12-09', by: 'file', setAt: 1 } },
  { id: 'sav', name: 'Savings', kind: 'savings', lastImportAt: 1, balance: { amount: 50000, asOf: '2026-12-09', by: 'file', setAt: 1 } },
];
const aTx = [
  tx('a1', 'chk', '2026-11-03', 165000, 'PAYROLL ACME'), tx('a2', 'chk', '2026-11-17', 165000, 'PAYROLL ACME'), tx('a3', 'chk', '2026-12-03', 165000, 'PAYROLL ACME'),
  tx('a4', 'chk', '2026-12-05', -6000, 'TARGET', { categoryId: 'mc-9' }),
  tx('a5', 'chk', '2026-12-01', -95000, 'SUNRIDGE RENT', { categoryId: 'mc-3' }), tx('a6', 'chk', '2026-11-15', -5000, 'VERIZON'),
];
const aPlans = [
  { id: 'r', kind: 'bill', name: 'Rent', amount: 95000, varies: false, repeat: { unit: 'month', every: 1 }, from: '2026-12-01', key: 'sunridge' },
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
const loanAcct = { id: 'ln', name: 'Signature Loan', kind: 'loan', lastImportAt: 1, balance: { amount: -130240, asOf: '2026-12-09', by: 'file', setAt: 1 } };
const withLoan = moneyPicture({ ...aData, accounts: [...aAccts, loanAcct] }, '2026-12-09');
eq('a loan owed is not taken from what is to spare', [withLoan.balance, withLoan.spare], [pic.balance, pic.spare]);
const loanTx = [...monthly('li', 'SINGLE LIFE SIMPLE INSURANCE', [127], ['2026-10-01', '2026-11-01', '2026-12-01'])].map((t) => ({ ...t, accountId: 'ln' }));
eq('charges inside a loan are not bills to pay', findBills(loanTx, [...accts, loanAcct], [], '2026-12-09').length, 0);
const loanPay = autoSort([tx('lp1', 'chk', '2026-11-19', -11293, 'ACME EXT TRANS WEB'), tx('lp2', 'ln', '2026-11-19', 11293, 'ACME EXT TRANS')], [], cats0, [...accts, loanAcct]);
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
}

// Sync: which copy wins
eq('merge: new record is taken', pick(null, { updatedAt: 5 }), 'take');
eq('merge: newer remote is taken', pick({ updatedAt: 5 }, { updatedAt: 6 }), 'take');
eq('merge: newer local is kept', pick({ updatedAt: 7 }, { updatedAt: 6 }), 'keep');
eq('merge: no time counts as oldest', pick({}, { updatedAt: 1 }), 'take');
eq('merge: same copy', pick({ updatedAt: 5 }, { updatedAt: 5 }, 'abc', 'abc'), 'same');
eq('merge: a tie ends the same on both devices', [pick({ updatedAt: 5 }, { updatedAt: 5 }, 'x', 'y'), pick({ updatedAt: 5 }, { updatedAt: 5 }, 'y', 'x')], ['take', 'keep']);

async function idChecks() {
  const key = await cx.newMasterKey();
  const k1 = await cx.recordIdKey(key);
  const k2 = await cx.recordIdKey(key);
  const other = await cx.recordIdKey(await cx.newMasterKey());
  const a = await cx.recordId(k1, 'acc|ofx|A1');
  eq('record id is the same on every device', a, await cx.recordId(k2, 'acc|ofx|A1'));
  eq('record id is short and url-safe', /^[A-Za-z0-9_-]{22}$/.test(a), true);
  eq('record id differs for different things', a === (await cx.recordId(k1, 'acc|ofx|A2')), false);
  eq('record id needs the key', a === (await cx.recordId(other, 'acc|ofx|A1')), false);
}

async function syncCryptoChecks() {
  const code = cx.newLinkCode();
  eq('link code shape', /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/.test(code), true);
  eq('link code forgives case, spaces and O for 0', cx.parseLinkCode(' k7qm2 xpaor '), 'K7QM2XPA0R');
  eq('link code too short', cx.parseLinkCode('K7QM2-XPA'), null);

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
}

// The sync server. send(route, body, now) -> { status, body }
async function serverChecks(label, send, { clock = false } = {}) {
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
  if (clock) {
    const t = 1_000_000;
    await send('link', { token: A, proof: 'p4', iv: 'aXY=', ct: 'Ym94' }, t);
    check('a code runs out after 10 minutes', (await send('link/claim', { proof: 'p4' }, t + 10 * 60000 + 1)).body.error, 'expired');
    check('requests must be POST', (await send('pull', null, undefined, 'GET')).status, 405);
  }

  check('only the owner can erase', (await send('reset', { token: B })).status, 403);
  check('erase', (await send('reset', { token: A })).body.ok, true);
  check('erased server is unclaimed', (await send('pull', { token: A, since: 0 })).body.error, 'unclaimed');
  const fresh = await send('claim', { token: B });
  const after = await send('pull', { token: B, since: 0 });
  check('after erasing, a new start', [fresh.status, fresh.body.epoch !== first.body.epoch, after.body.records, after.body.seq >= PAGE + 6], [200, true, [], true]);
  await send('reset', { token: B });
}

async function sendTo(db, route, body, now, method = 'POST') {
  const req = new Request(`https://sync.test/sync/${route}`, { method, body: method === 'POST' ? JSON.stringify(body) : undefined });
  const res = await handle(req, db, now);
  return { status: res.status, body: await res.json() };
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
  const ff = 'Dear LEINAN MASON T, The following alert has been triggered based on the alerting options you have selected. Posted charge for $53.00 on 12/08 15:59 CST at Venmo, New York, NY 10014 for your Debit card ending in *3128. Thank you, First Fed Bank';
  eq('alert: a posted charge', parseAlert(ff, '2026-12-08'), { posted: true, amount: -5300, date: '2026-12-08', description: 'Venmo, New York, NY' });
  eq('alert: a credit comes in', parseAlert('Posted credit for $1,044.22 on 12/08 15:19 CST at Venmo, New York City, NY 10014 for your Debit card ending in *3128.', '2026-12-08').amount, 104422);
  eq('alert: denied is marked', parseAlert('| --- # ###### Denied charge for $19.99 on 12/04 02:56 CST at PAYPAL *ITCH IO, 6316811337, CA. Denied due to Insufficient Funds for Debit card ending in 0558. |', '2026-12-04').posted, false);
  eq('alert: phone numbers and zips left out', parseAlert('Denied charge for $10.93 on 12/09 13:34 CST at Crunchyroll, +14157963560, TX 75019. Denied due to Insufficient Funds for your Debit card ending in *3128.', '2026-12-09').description, 'Crunchyroll, TX');
  eq('alert: last year\'s date read in January', parseAlert('Posted charge for $5.00 on 12/31 23:10 CST at Taj Grocery, Moscow, ID for your Debit card ending in 1', '2027-01-02').date, '2026-12-31');
  eq('alert: not an alert', parseAlert('Your Venmo instant transfer has been sent', '2026-12-08'), null);
  eq('alert: which bank', [bankOf('First Fed Bank <askus@ourfirstfed.com>')?.name, bankOf('no_reply@iccu.com')?.name, bankOf('x@not-iccu.com'), bankOf('a@mail.iccu.com')?.name], ['First Fed', 'ICCU', null, 'ICCU']);
  eq('alert: the Gmail filter', filterSearch(), 'from:(ourfirstfed.com OR iccu.com)');
  eq('alert: a preview line that stops partway', parseAlert(unentity('Dear TEST, The following alert has been triggered based on the alerting options you have selected. Posted charge for $7.25 on 12/08 15:59 CST at Joe&#39;s Diner &amp; Bar, Moscow, ID 83843 for your Debit'), '2026-12-08'), { posted: true, amount: -725, date: '2026-12-08', description: "Joe's Diner & Bar, Moscow, ID" });
  eq('alert: a preview line cut inside the place', parseAlert('Posted charge for $3.00 on 12/08 15:59 CST at Some Very Long Store Na', '2026-12-08').description, 'Some Very Long Store Na');
  const al = { id: 'al1', accountId: 'chk', date: '2026-12-08', amount: -5300, description: 'Venmo, New York, NY', source: 'alert', categoryId: 'mc-11', sortedBy: 'hand' };
  const file = { id: 'f1', accountId: 'chk', date: '2026-12-09', amount: -5300, description: 'VENMO *James Lei POS', source: 'csv', categoryId: null, sortedBy: null };
  const other = { id: 'f2', accountId: 'sav', date: '2026-12-09', amount: -5300, description: 'X', source: 'csv' };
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
    P('reason', { layer: 'root' }),
    P('growth', { layer: 'center', restsOn: ['reason'], createdAt: 2 }),
    P('word', { layer: 'principles', restsOn: ['growth', 'gone', 'word'], sourceIds: ['hooker', 'growth'], conflictsWith: ['payback'] }),
    P('payback', { layer: 'principles', status: 'retired', retiredAt: 5, retiredReason: 'Not enough reason behind it' }),
    P('free', { layer: 'theology', status: 'open', meaning: '' }),
    P('comfort', { layer: 'center', status: 'trying', createdAt: 3 }),
    P('hooker', { layer: 'perspective' }),
    P('old', { type: 'moral' }),
    P('gone', { layer: 'root', deleted: true }),
  ];
  const m = magnetism(recs);
  eq('layers in order with held pieces; open and taken out apart', [m.layers.map((g) => [g.layer.key, g.items.map((x) => x.id)]), m.open.map((x) => x.id), m.retired.map((x) => x.id)],
    [[['root', ['reason']], ['center', ['growth', 'comfort']], ['principles', ['word', 'old']], ['perspective', ['hooker']]], ['free'], ['payback']]);
  eq('status defaults to adopted; old morals become principles', [statusOf(recs[0]), statusOf({ status: 'nonsense' }), layerOf(recs[7]).key], ['adopted', 'adopted', 'principles']);
  const lw = linksOf(recs, 'word');
  eq('links leave out deleted pieces and itself', lw.restsOn.map((x) => x.id), ['growth']);
  eq('conflicts show on both sides, and taking a piece out settles them', [lw.conflicts.map((x) => x.id), linksOf(recs, 'payback').conflicts.map((x) => x.id), linksOf(recs.map((r) => (r.id === 'payback' ? { ...r, status: 'trying' } : r)), 'word').conflicts.map((x) => x.id)], [[], ['word'], ['payback']]);
  eq('supports and sources read both ways', [linksOf(recs, 'growth').supports.map((x) => x.id), linksOf(recs, 'hooker').feeds.map((x) => x.id)], [['word'], ['word']]);
  eq('cleaned links: no self, no deleted, sources only isms and perspectives', cleanLinks(recs, 'word', { layer: 'principles', restsOn: ['word', 'gone', 'growth', 'growth'], conflictsWith: ['nope', 'payback'], sourceIds: ['hooker', 'growth'] }),
    { restsOn: ['growth'], conflictsWith: ['payback'], sourceIds: ['hooker'] });
  eq('a source has no sources of its own', cleanLinks(recs, 'hooker', { layer: 'perspective', sourceIds: ['hooker'] }).sourceIds, []);
  eq('taking a piece out or moving its layer counts as a change; links alone do not', [frameworkChanged(recs[2], { ...recs[2], status: 'retired' }), frameworkChanged(recs[7], { ...recs[7], type: undefined, layer: 'principles' }), frameworkChanged(recs[2], { ...recs[2], restsOn: [] })], [true, false, false]);
  const plans = [{ id: 'pl', kind: 'plan', horizon: '1y', title: 'P', period: '2027', frameworkIds: ['payback'], createdAt: 1, status: 'active' }];
  const g = planGaps([...recs, ...plans], '2026-12-13');
  eq('a plan resting only on a piece taken out counts as not built on one', g.noFramework.map((p) => p.id), ['pl']);
  eq('unused lists adopted core pieces only', g.unused.map((f) => f.id).sort(), ['growth', 'old', 'reason', 'word']);
}

// Test cases and "Does this fit?"
{
  const P = (id, over) => ({ id, kind: 'framework', name: id, meaning: 'm', createdAt: 1, ...over });
  const recs = [
    P('growth', { layer: 'center' }),
    P('word', { layer: 'principles', conflictsWith: ['kind'] }),
    P('kind', { layer: 'principles', createdAt: 2 }),
    P('root', { layer: 'root' }),
    P('gone', { layer: 'root', deleted: true }),
    { id: 't1', kind: 'test', situation: 'Mediocre work', marks: { word: 'strains', kind: 'fits', gone: 'fits' }, createdAt: 10 },
    { id: 't2', kind: 'test', situation: 'Promise to help move', marks: { word: 'fits' }, createdAt: 20 },
    { id: 't3', kind: 'test', situation: 'Deleted', marks: { word: 'fits' }, createdAt: 30, deleted: true },
  ];
  eq('marks keep only live pieces and known verdicts', cleanMarks(recs, { word: 'fits', gone: 'fits', growth: 'maybe', nope: 'strains' }), { word: 'fits' });
  eq('a piece lists its test cases newest first with its own verdict', testsFor(recs, 'word').map((t) => [t.test.id, t.verdict]), [['t2', 'fits'], ['t1', 'strains']]);
  const sum = fitSummary(recs, { kind: 'fits', growth: 'fits', word: 'strains', root: 'strains' });
  eq('fit summary in layer order', [sum.fits.map((r) => r.id), sum.strains.map((r) => r.id)], [['growth', 'kind'], ['root', 'word']]);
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
  const plan = { id: 'pl', kind: 'plan', horizon: '1y', title: 'Degree', period: '2027', frameworkIds: ['growth'], status: 'active', createdAt: at('2026-10-01') };
  const lifeP = [P('growth', {}), plan];
  eq('a plan with nothing moving for a month stalls', stalledPlans(lifeP, [], [], 'growth', '2026-12-29').map((p) => p.id), ['pl']);
  eq('a linked task checked off keeps it moving', stalledPlans(lifeP, [{ id: 't', planIds: ['pl'], doneAt: at('2026-12-20') }], [], 'growth', '2026-12-29'), []);
  eq('a linked money goal changed keeps it moving', stalledPlans(lifeP, [], [{ id: 'm', planIds: ['pl'], updatedAt: at('2026-12-20') }], 'growth', '2026-12-29'), []);
  eq('a new plan isn\'t stalled yet', stalledPlans([P('growth', {}), { ...plan, createdAt: at('2026-12-10') }], [], [], 'growth', '2026-12-29'), []);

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

  const all = drift({ life: [P('disc', { strainCats: ['dine'] }), P('growth', {}), P('gone', { status: 'retired', strainCats: ['dine'] }), plan], tasks: gym, moneyPlans: [], transactions: txns }, cats, '2026-12-29');
  eq('drift lists each held piece with only what\'s drifting', all.map((d) => [d.piece.id, d.routines.length, d.plans.length, !!d.spending]), [['disc', 1, 0, true], ['growth', 0, 1, false]]);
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
      { key: 'skep', layer: 'ism', status: 'adopted', name: 'Scientific skepticism', meaning: 'Unproven is not false.' },
      { key: 'reason', layer: 'root', status: 'adopted', name: 'Reason settles questions', meaning: 'Reason wins.', why: 'Because.', comesFrom: ['skep', 'reason', 'Nothing here'] },
      { key: 'word', layer: 'principles', status: 'adopted', name: 'keep my word', meaning: 'My word is true and kept.', restsOn: ['reason'], comesFrom: ['reason'] },
      { key: 'pay', layer: 'principles', status: 'retired', name: 'Payback', meaning: 'Deserved suffering.', retiredReason: 'Not enough reason behind it', conflictsWith: ['word'] },
      { key: 'q', layer: 'theology', status: 'open', name: 'After death?' },
    ],
    tests: [
      { situation: 'A promise to help move', decision: 'Keep it', marks: { word: 'fits', 'Scientific skepticism': 'strains', ghost: 'fits' } },
      { situation: 'already here', marks: { word: 'fits' } },
      { situation: 'No marks', marks: { ghost: 'fits' } },
    ],
  };
  const plan = planPiecesImport(existing, file, newId, 1000);
  eq('import adds new pieces and updates one matched by name', [plan.problems, plan.add.map((r) => r.name), plan.update.map((r) => [r.id, r.name, r.layer, 'type' in r])],
    [[], ['Scientific skepticism', 'Reason settles questions', 'Payback', 'After death?'], [['old', 'keep my word', 'principles', false]]]);
  const get = (name) => [...plan.add, ...plan.update].find((r) => r.name === name);
  eq('refs resolve by key; self, unknown and non-source sources are left out', [get('Reason settles questions').sourceIds, get('keep my word').restsOn, get('keep my word').sourceIds], [['new1'], ['new2'], []]);
  eq('a changed piece is marked changed, so plans on it get flagged', get('keep my word').changedAt, 1000);
  eq('a retired piece keeps its reason', [get('Payback').status, get('Payback').retiredReason, get('Payback').retiredAt], ['retired', 'Not enough reason behind it', 1000]);
  eq('tests: marks by key or name, unknown dropped, ones already there skipped', [plan.tests.map((t) => [t.situation, t.marks]), plan.skippedTests], [[['A promise to help move', { old: 'fits', new1: 'strains' }]], 1]);
  eq('warnings name what was left out', plan.warnings.length, 5);
  const bad = planPiecesImport(existing, { bearings: 'magnetism', pieces: [{ name: 'A', layer: 'nowhere', meaning: 'x' }, { name: '', layer: 'root' }, { name: 'B', layer: 'root' }, { name: 'C', layer: 'root', meaning: 'x' }, { name: 'c', layer: 'root', meaning: 'y' }] }, newId);
  eq('problems block the import', [bad.problems.length, bad.add.length], [4, 0]);
  const again = planPiecesImport([...existing.filter((r) => r.id !== 'old'), ...plan.add, ...plan.update, ...plan.tests], file, newId, 2000);
  eq('importing the same file again adds nothing and changes nothing', [again.add.length, again.update.length, again.update.filter((r) => r.changedAt === 2000).length, again.tests.length], [0, 5, 0, 0]);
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
    { id: 'f1', kind: 'framework', name: 'Freedom' }, { id: 'f2', kind: 'framework', type: 'moral', name: 'Stoicism' }, { id: 'f3', kind: 'framework', name: 'Gone', deleted: true },
    { id: 'a', kind: 'plan', horizon: '1m', title: 'Jan', period: '2027-01', frameworkIds: ['f1'], createdAt: 2 },
    { id: 'b', kind: 'plan', horizon: '1m', title: 'Dec', period: '2026-12', frameworkIds: ['f3'], createdAt: 3 },
    { id: 'c', kind: 'plan', horizon: '1m', title: 'Nov', period: '2026-11', frameworkIds: ['f1'], createdAt: 1 },
    { id: 'd', kind: 'plan', horizon: '1m', title: 'Old', period: '2026-10', status: 'done' },
    { id: 'e', kind: 'plan', horizon: '1y', title: 'Year', period: '2027', deleted: true },
  ];
  eq('active plans of one span, soonest first', plansAt(recs, '1m').map((p) => p.id), ['c', 'b', 'a']);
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
  eq('record fields are tidied, long ones keep their lines', [cleanField('  Jane   Q  Doe ', 'text'), cleanField(' 12 Main St \r\n\n  Moscow,  ID ', 'long')], ['Jane Q Doe', '12 Main St\nMoscow, ID']);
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
  eq('dates copy the way forms want them', [copied({ type: 'date' }, '2001-03-05'), copied({ type: 'month' }, '2020-07'), copied({ type: 'text' }, 'x')], ['03/05/2001', '07/2020', 'x']);
}

// School email
{
  eq('a sender shows by name, or by address without one', [senderName('"Jane Doe" <jdoe@uidaho.edu>'), senderName('Advising Center <advising@uidaho.edu>'), senderName('jdoe@uidaho.edu'), senderName('<x@uidaho.edu>'), senderName('')], ['Jane Doe', 'Advising Center', 'jdoe@uidaho.edu', 'x@uidaho.edu', 'Someone']);
  eq('a label link writes spaces as +', [gmailLabelLink('School'), gmailLabelLink(' U of I  mail ')], ['https://mail.google.com/mail/#label/School', 'https://mail.google.com/mail/#label/U+of+I+mail']);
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

// Report
const ran = (name) => (err) => results.push({ name: `${name} ran`, ok: false, a: String(err?.stack || err), e: 'no error' });
await cryptoChecks().catch(ran('encryption checks'));
await syncCryptoChecks().catch(ran('sync encryption checks'));
await idChecks().catch(ran('record id checks'));
await pushChecks().catch(ran('push checks'));
await notifyChecks().catch(ran('notification checks'));
await notifyServerChecks().catch(ran('notification server checks'));
const memory = new MemoryDb();
await serverChecks('server', (route, body, now, method) => sendTo(memory, route, body, now, method), { clock: true }).catch(ran('server checks'));
// ?server also checks the stand-in; ?server=live the real server. Both have to be unclaimed
// (nobody using them yet), and both end erased.
const target = new URLSearchParams(location.search).get('server');
if (target === 'live') await serverChecks('live server', sendToLive).catch(ran('live server checks'));
else if (target !== null) await serverChecks('stand-in', sendToStandIn).catch(ran('stand-in checks'));
const failed = results.filter((r) => !r.ok);
document.title = failed.length ? `FAIL ${failed.length} of ${results.length}` : `PASS ${results.length}`;
document.getElementById('summary').textContent = failed.length
  ? `${failed.length} of ${results.length} checks failed`
  : `All ${results.length} checks passed`;
document.getElementById('summary').className = failed.length ? 'fail' : 'pass';
document.getElementById('list').innerHTML = results
  .map((r) => `<li class="${r.ok ? 'pass' : 'fail'}">${r.ok ? 'Pass' : 'Fail'}: ${r.name}${r.ok ? '' : `<br><small>got ${r.a}, expected ${r.e}</small>`}</li>`)
  .join('');
