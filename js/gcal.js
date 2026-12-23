// Google Calendar sync, the parts with no network or screen: turning Bearings events and
// scheduled tasks into Google events and back, and working out what has to change on each side.
//
// Bearings syncs with one calendar it made in your Google account ("Bearings"). Events go both
// ways; scheduled tasks only go to Google, and are put back if changed there. A Bearings record's
// Google id is made from its own id, so every device writes the same Google event. A local map
// remembers, per record, the Google and Bearings change times at the last sync, to tell which
// side changed since; when both did, the later change wins.

import { addDays, fromKey, toKey } from './dates.js';
import { ruleOf, nextOn, occursOn } from './repeat.js';

/* ---------- Ids ---------- */

// Google event ids use 0-9 and a-v. Bearings ids become hex after a two-letter kind.
const hex = (s) => Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('');
export const googleId = (kind, id) => `${kind === 'task' ? 'bt' : 'be'}${hex(id)}`;
export function bearingsId(gid) {
  const m = /^b([et])((?:[0-9a-f]{2})+)$/.exec(gid || '');
  if (!m) return null;
  const bytes = m[2].match(/../g).map((h) => parseInt(h, 16));
  return { kind: m[1] === 't' ? 'task' : 'event', id: new TextDecoder().decode(new Uint8Array(bytes)) };
}

/* ---------- Times ---------- */

const pad = (n, w = 2) => String(n).padStart(w, '0');
const minutesOf = (d) => d.getHours() * 60 + d.getMinutes();
// "2026-12-10" and 840 -> "2026-12-10T14:00:00", local time (the event carries its time zone).
export function localDateTime(date, minutes) {
  const day = minutes >= 1440 ? addDays(date, Math.floor(minutes / 1440)) : date;
  const m = minutes % 1440;
  return `${day}T${pad(Math.floor(m / 60))}:${pad(m % 60)}:00`;
}
// A Google time ({ dateTime } with an offset) as this device's date and minutes.
function fromGoogleTime(t) {
  if (!t?.dateTime) return null;
  const d = new Date(t.dateTime);
  return { date: toKey(d), min: minutesOf(d) };
}
const basicUtc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const localAt = (date, minutes) => new Date(`${localDateTime(date, minutes)}`);
// The id Google gives one day of a repeating event: its id, then the day's original start in UTC.
export const instanceId = (gid, date, start) => `${gid}_${basicUtc(localAt(date, start))}`;

/* ---------- Repeat rules <-> RRULE ---------- */

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// The rule as Bearings would show it, so two can be compared.
function normRule(rule, anchor) {
  if (!rule) return null;
  const a = fromKey(anchor);
  const out = { unit: rule.unit, every: Math.max(1, Math.floor(rule.every || 1)), until: rule.until || null };
  if (rule.unit === 'week') out.days = [...(rule.days?.length ? rule.days : [a.getDay()])].sort((x, y) => x - y);
  if (rule.unit === 'month') out.monthBy = rule.monthBy || 'date';
  return out;
}

export function toRrule(rule, anchor) {
  const r = normRule(rule, anchor);
  const a = fromKey(anchor);
  const parts = [`FREQ=${{ day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' }[r.unit]}`];
  if (r.every > 1) parts.push(`INTERVAL=${r.every}`);
  if (r.unit === 'week') parts.push(`BYDAY=${r.days.map((d) => DAYS[d]).join(',')}`);
  if (r.unit === 'month') {
    if (r.monthBy === 'nth') parts.push(`BYDAY=${Math.ceil(a.getDate() / 7)}${DAYS[a.getDay()]}`);
    else if (r.monthBy === 'last') parts.push(`BYDAY=-1${DAYS[a.getDay()]}`);
    else parts.push(`BYMONTHDAY=${a.getDate()}`);
  }
  if (r.until) parts.push(`UNTIL=${basicUtc(localAt(r.until, 1439))}`);
  return `RRULE:${parts.join(';')}`;
}

// A Google RRULE as a Bearings rule, or null when Bearings can't repeat that way.
export function fromRrule(line, anchor) {
  const body = String(line).replace(/^RRULE:/, '');
  const p = Object.fromEntries(body.split(';').map((kv) => kv.split('=')));
  const unit = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[p.FREQ];
  if (!unit || p.BYSETPOS || p.BYHOUR || p.BYWEEKNO || p.BYYEARDAY) return null;
  const a = fromKey(anchor);
  const rule = { unit, every: Number(p.INTERVAL) || 1, until: null };
  if (unit === 'week') {
    const days = (p.BYDAY || DAYS[a.getDay()]).split(',').map((d) => DAYS.indexOf(d));
    if (days.some((d) => d < 0)) return null;
    rule.days = days.sort((x, y) => x - y);
  } else if (unit === 'month') {
    if (p.BYDAY) {
      const m = /^(-?\d)([A-Z]{2})$/.exec(p.BYDAY);
      if (!m || DAYS.indexOf(m[2]) !== a.getDay()) return null;
      if (m[1] === '-1') rule.monthBy = 'last';
      else if (Number(m[1]) === Math.ceil(a.getDate() / 7)) rule.monthBy = 'nth';
      else return null;
    } else {
      if (p.BYMONTHDAY && Number(p.BYMONTHDAY) !== a.getDate()) return null;
      rule.monthBy = 'date';
    }
  } else if (p.BYDAY || p.BYMONTHDAY || (p.BYMONTH && Number(p.BYMONTH) !== a.getMonth() + 1)) {
    if (unit !== 'year' || p.BYDAY) return null;
  }
  if (p.UNTIL) {
    const u = p.UNTIL;
    rule.until = u.endsWith('Z')
      ? toKey(new Date(Date.UTC(+u.slice(0, 4), +u.slice(4, 6) - 1, +u.slice(6, 8), +u.slice(9, 11) || 0, +u.slice(11, 13) || 0, +u.slice(13, 15) || 0)))
      : `${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)}`;
  } else if (p.COUNT) {
    let d = anchor;
    for (let i = 1; i < Number(p.COUNT) && d; i++) d = nextOn(rule, anchor, d);
    rule.until = d;
  }
  return normRule(rule, anchor);
}

// EXDATE lines -> the local days they cancel.
function exdates(lines) {
  const out = [];
  for (const line of lines) {
    if (!line.startsWith('EXDATE')) continue;
    for (const v of line.slice(line.indexOf(':') + 1).split(',')) {
      if (v.endsWith('Z')) {
        out.push(toKey(new Date(Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(9, 11), +v.slice(11, 13), +v.slice(13, 15)))));
      } else out.push(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`);
    }
  }
  return out;
}

/* ---------- Comparing ---------- */

// What both sides keep of an event, in one shape, so the two can be compared.
export function canonEvent(ev) {
  const rule = ruleOf(ev);
  // Google counts a series' first date as a day it happens even when it isn't one of the
  // repeat's days, so a weekly series starts on its first real day.
  const anchor = rule ? (rule.unit === 'week' && nextOn(rule, ev.startDate, addDays(ev.startDate, -1))) || ev.startDate : ev.date;
  const ex = {};
  if (rule) {
    for (const [d, x] of Object.entries(ev.exceptions || {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (!occursOn(rule, anchor, d)) continue;
      ex[d] = x.cancelled ? { cancelled: true, ...(x.moved ? { moved: true } : {}) } : { title: x.title ?? ev.title, start: x.start ?? ev.start, end: x.end ?? ev.end };
    }
  }
  return { title: String(ev.title || ''), date: anchor, start: ev.start, end: ev.end, rule: normRule(rule, anchor), ex };
}
export const sameEvent = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A Google event (with its changed days) in that shape, or null when Bearings can't show it.
export function canonFromGoogle(master, instances = []) {
  const s = fromGoogleTime(master.start);
  const e = fromGoogleTime(master.end);
  if (!s || !e) return null; // all-day
  const end = e.date === s.date ? e.min : 1440; // runs past midnight: cut at the end of its first day
  const rr = (master.recurrence || []).filter((l) => l.startsWith('RRULE'));
  if (rr.length > 1) return null;
  const rule = rr.length ? fromRrule(rr[0], s.date) : null;
  if (rr.length && !rule) return null;
  const ex = {};
  if (rule) {
    for (const d of exdates(master.recurrence || [])) ex[d] = { cancelled: true };
    for (const inst of instances) {
      const orig = fromGoogleTime(inst.originalStartTime);
      if (!orig || orig.min !== s.min) continue; // left from before the event's time changed
      if (inst.status === 'cancelled') { ex[orig.date] = { cancelled: true }; continue; }
      const is = fromGoogleTime(inst.start);
      const ie = fromGoogleTime(inst.end);
      if (!is || !ie) { ex[orig.date] = { cancelled: true }; continue; }
      // Moved to another day in Google: not shown here, and left as it is there.
      if (is.date !== orig.date) { ex[orig.date] = { cancelled: true, moved: true }; continue; }
      ex[orig.date] = { title: inst.summary ?? master.summary ?? '', start: is.min, end: ie.date === is.date ? ie.min : 1440 };
    }
  }
  const sorted = Object.fromEntries(Object.entries(ex).filter(([d]) => rule && occursOn(rule, s.date, d)).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { title: String(master.summary || ''), date: s.date, start: s.min, end, rule, ex: rule ? sorted : {} };
}

// Bearings event fields from that shape (category and the rest are kept by the caller).
export function eventFields(c) {
  const exceptions = {};
  for (const [d, x] of Object.entries(c.ex)) {
    exceptions[d] = x.cancelled ? { cancelled: true, ...(x.moved ? { moved: true } : {}) } : { title: x.title, start: x.start, end: x.end };
  }
  return c.rule
    ? { title: c.title, repeat: c.rule, startDate: c.date, start: c.start, end: c.end, exceptions }
    : { title: c.title, repeat: 'once', date: c.date, start: c.start, end: c.end, exceptions: {} };
}

// Google doesn't keep a changed day's category, so when its version is taken, each changed day
// keeps the category it had here.
export function withDayCategories(had, fields) {
  if (!had?.exceptions || !fields.exceptions) return fields;
  const exceptions = {};
  for (const [d, x] of Object.entries(fields.exceptions)) {
    const before = had.exceptions[d];
    exceptions[d] = !x.cancelled && before && !before.cancelled && 'categoryId' in before ? { ...x, categoryId: before.categoryId } : x;
  }
  return { ...fields, exceptions };
}

/* ---------- Bearings -> Google ---------- */

const MARK = (kind) => ({ private: { bearings: kind } });

// The Google event for a Bearings event, and the bodies for its changed days.
export function googleEvent(ev, tz) {
  const c = canonEvent(ev);
  const gid = ev.gid || googleId('event', ev.id);
  // A day moved in Google isn't cancelled there: an EXDATE would take the moved day away too.
  const cancelled = Object.entries(c.ex).filter(([, x]) => x.cancelled && !x.moved).map(([d]) => d);
  const recurrence = c.rule
    ? [toRrule(c.rule, c.date), ...(cancelled.length ? [`EXDATE;TZID=${tz}:${cancelled.map((d) => localDateTime(d, c.start).replace(/[-:]/g, '')).join(',')}`] : [])]
    : undefined;
  const body = {
    id: gid, status: 'confirmed', summary: c.title,
    start: { dateTime: localDateTime(c.date, c.start), timeZone: tz },
    end: { dateTime: localDateTime(c.date, Math.max(c.end, c.start)), timeZone: tz },
    ...(recurrence ? { recurrence } : {}),
    extendedProperties: MARK('event'),
  };
  const instances = Object.entries(c.ex).filter(([, x]) => !x.cancelled).map(([d, x]) => ({
    id: instanceId(gid, d, c.start), status: 'confirmed', summary: x.title,
    start: { dateTime: localDateTime(d, x.start), timeZone: tz },
    end: { dateTime: localDateTime(d, Math.max(x.end, x.start)), timeZone: tz },
  }));
  return { gid, body, instances };
}

// Google's changed days that the new version doesn't have: ones on the series' days are reset to
// match it, others (left from an old time or day) are removed.
export function staleInstances(ev, w, g) {
  if (!g) return { reset: [], remove: [] };
  const c = canonEvent(ev);
  const keep = new Set(w.instances.map((i) => i.id));
  const reset = [];
  const remove = [];
  for (const inst of g.instances) {
    if (inst.status === 'cancelled' || keep.has(inst.id)) continue;
    const orig = fromGoogleTime(inst.originalStartTime);
    const at = fromGoogleTime(inst.start);
    if (orig && at && at.date !== orig.date && c.ex[orig.date]?.moved) continue; // moved in Google: leave it
    if (c.rule && orig && orig.min === c.start && occursOn(c.rule, c.date, orig.date) && !c.ex[orig.date]) {
      reset.push({ id: inst.id, status: 'confirmed', summary: c.title,
        start: { dateTime: localDateTime(orig.date, c.start), timeZone: w.body.start.timeZone },
        end: { dateTime: localDateTime(orig.date, Math.max(c.end, c.start)), timeZone: w.body.end.timeZone } });
    } else remove.push(inst.id);
  }
  return { reset, remove };
}

const taskCanon = (t) => ({ title: `${t.doneAt ? '✓ ' : ''}${t.title || 'Task'}`, date: t.scheduled.date, start: t.scheduled.start, end: t.scheduled.start + (t.minutes || 30) });
export function googleTask(t, tz) {
  const c = taskCanon(t);
  const gid = googleId('task', t.id);
  return {
    gid,
    body: {
      id: gid, status: 'confirmed', summary: c.title, description: 'A task in Bearings. Change it there: changes made here are put back.',
      start: { dateTime: localDateTime(c.date, c.start), timeZone: tz }, end: { dateTime: localDateTime(c.date, c.end), timeZone: tz },
      extendedProperties: MARK('task'),
    },
    instances: [],
  };
}
const sameTask = (t, g) => {
  const s = fromGoogleTime(g.start);
  const e = fromGoogleTime(g.end);
  const c = taskCanon(t);
  return !!s && !!e && g.status !== 'cancelled' && g.summary === c.title && s.date === c.date && s.min === c.start && e.min === c.end % 1440;
};

/* ---------- What to change ---------- */

const withStale = (ev, w, g) => {
  const { reset, remove } = staleInstances(ev, w, g);
  return { id: ev.id, kind: 'event', ...w, instances: [...w.instances, ...reset], remove, exists: !!g };
};

const ms = (iso) => (iso ? Date.parse(iso) : 0);
// The last change on Google's side: the event or any of its changed days.
export const googleUpdated = (g) => Math.max(ms(g.master.updated), ...g.instances.map((i) => ms(i.updated)));

// google: Map gid -> { master, instances } from listing the calendar (deleted ones included).
// map: { [bearingsId]: { g, b } } from the last sync. Returns what to do on each side.
// appSync: app sync is on, so a Bearings event this device doesn't have yet comes from there.
const WAIT_FOR_APP = 24 * 3600 * 1000;
export function plan({ events, tasks, google, map, tz, appSync = false, now = Date.now() }) {
  const out = { toGoogle: [], deleteGoogle: [], toBearings: [], deleteBearings: [], agree: {}, forget: [], cantShow: 0 };
  const seen = new Set();

  for (const ev of events) {
    const gid = ev.gid || googleId('event', ev.id);
    seen.add(gid);
    const g = google.get(gid);
    const m = map[ev.id];
    const gone = !g || g.master.status === 'cancelled';
    if (ev.deleted) {
      if (!gone) out.deleteGoogle.push(gid);
      if (m) out.forget.push(ev.id);
      continue;
    }
    const bChanged = !m || m.b !== ev.updatedAt;
    if (gone) {
      if (m && !bChanged) out.deleteBearings.push(ev.id); // deleted in Google
      else out.toGoogle.push(withStale(ev, googleEvent(ev, tz), g));
      continue;
    }
    const gUpd = googleUpdated(g);
    const gChanged = !m || m.g !== gUpd;
    const theirs = canonFromGoogle(g.master, g.instances);
    if (theirs && sameEvent(canonEvent(ev), theirs)) {
      if (!m || m.g !== gUpd || m.b !== ev.updatedAt) out.agree[ev.id] = { g: gUpd, b: ev.updatedAt };
      continue;
    }
    const googleWins = gChanged && (!bChanged || gUpd > (ev.updatedAt || 0));
    if (googleWins && theirs) out.toBearings.push({ id: ev.id, gid: ev.gid || null, fields: eventFields(theirs), g: gUpd });
    else if (googleWins) out.cantShow++;
    else out.toGoogle.push(withStale(ev, googleEvent(ev, tz), g));
  }

  for (const t of tasks) {
    const gid = googleId('task', t.id);
    seen.add(gid);
    const g = google.get(gid);
    const wanted = !t.deleted && t.scheduled?.date && Number.isFinite(t.scheduled.start);
    if (!wanted) {
      if (g && g.master.status !== 'cancelled') out.deleteGoogle.push(gid);
      continue;
    }
    if (!g || !sameTask(t, g.master)) out.toGoogle.push({ id: t.id, kind: 'task', ...googleTask(t, tz), exists: !!g });
  }

  // Made in Google, or a Bearings record this device doesn't have yet.
  for (const [gid, g] of google) {
    if (seen.has(gid) || g.master.status === 'cancelled') continue;
    const own = bearingsId(gid);
    if (own?.kind === 'task' || g.master.extendedProperties?.private?.bearings === 'task') {
      if (!own || !tasks.some((t) => t.id === own.id)) out.deleteGoogle.push(gid);
      continue;
    }
    // Made on another device: app sync brings it with its category and the rest. A bare copy
    // made here would be newer and win over it on every device. After a day (a device with app
    // sync off, say), it's taken from Google after all.
    if (appSync && own?.kind === 'event' && now - googleUpdated(g) < WAIT_FOR_APP) continue;
    const theirs = canonFromGoogle(g.master, g.instances);
    if (!theirs) { out.cantShow++; continue; }
    out.toBearings.push({ id: own?.id || null, gid: own ? null : gid, fields: eventFields(theirs), g: googleUpdated(g), isNew: true });
  }
  return out;
}

// Groups a calendar listing (with singleEvents off) into events and their changed days.
export function groupListing(items) {
  const google = new Map();
  const orphans = [];
  for (const it of items) {
    if (it.recurringEventId) orphans.push(it);
    else google.set(it.id, { master: it, instances: [] });
  }
  for (const it of orphans) google.get(it.recurringEventId)?.instances.push(it);
  return google;
}
