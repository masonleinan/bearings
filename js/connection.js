// What Today says when something that runs in the background has stopped: Google needing a
// sign-in on this device, or sync failing for a while. Plain values in, a line out.

import { fmtTime, fmtShortDate, toKey } from './dates.js';

export const SYNC_QUIET = 30 * 60000; // a short spell offline isn't worth a line

const joinWords = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// g: what's on (calendar, alerts, school) and which keys this device has (calendarKey, gmailKey).
export function googleLine(g) {
  const off = [];
  if (g.calendar && !g.calendarKey) off.push('your calendar');
  if (g.alerts && !g.gmailKey) off.push('bank alerts');
  if (g.school && !g.gmailKey) off.push('school email');
  return off.length ? `Sign in to Google to keep ${joinWords(off)} up to date on this device.` : '';
}

function when(ts, today) {
  const d = new Date(ts);
  const time = fmtTime(d.getHours() * 60 + d.getMinutes());
  const key = toKey(d);
  return key === today ? time : `${fmtShortDate(key)} at ${time}`;
}

// s: sync's status (on, problem, lastOk, problemAt, waiting).
export function syncLine(s, now, today) {
  if (!s.on) return s.problem && s.problem !== 'taken' ? 'Sync stopped on this device. Settings says why.' : ''; // taken: it never started
  if (!s.problem) return '';
  const since = s.lastOk || s.problemAt;
  if (!since || now - since < SYNC_QUIET) return '';
  const waiting = s.waiting ? ` ${s.waiting === 1 ? '1 change is' : `${s.waiting} changes are`} waiting to go out.` : '';
  return `Sync hasn't worked since ${when(since, today)}.${waiting} Bearings keeps trying.`;
}
