// When the same record was changed on two devices, the later change wins. Settings merge
// setting by setting instead (mergeSettings, below).
// Each record carries updatedAt (when it was last saved, on whichever device saved it).
// If both were saved in the same millisecond, the sealed text decides, the same way on
// every device, so all of them end up with the same copy.
//
// Returns 'take' (use the copy from the server), 'keep' (this device's copy is newer:
// send it again) or 'same'.

import { formatOf } from './format.js';

// A time that makes no sense (a clock years ahead) counts as none, or it would win for good.
const time = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < 4e12 ? Number(v) : 0);

// The time for a change: later than the copy it replaces, even one from a device whose clock runs ahead.
export const after = (had, now) => Math.max(time(now), time(had) + 1);

export function pick(local, remote, localCt = '', remoteCt = '') {
  if (!local) return 'take';
  const a = time(local.updatedAt);
  const b = time(remote.updatedAt);
  if (b > a) return 'take';
  if (b < a) return 'keep';
  if (localCt === remoteCt) return 'same';
  return remoteCt > localCt ? 'take' : 'keep';
}

// Settings are one record, but two devices often change different settings in it. So each
// setting carries when it was last changed (in `at`), and the later change wins setting by
// setting: the check-in time changed on the phone and the lock time on the laptop both stay.
// Ties go the same way on every device, so all of them end up with the same settings.
const META = ['id', 'updatedAt', 'at'];
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const sameRecord = (a, b) => stable(a) === stable(b);

// A form that stayed open while its record was saved somewhere else: cur is that record now, was the one the
// form opened with, next what it's about to save. Only what differs between those two was changed in the
// form, so that goes on top of cur. parts: fields that are made of parts, each on its own, like a record's boxes.
// A part that says none (null) isn't the same as no part: a budget can be none from some month on.
export function changedHere(was, next, cur, parts = [], none = null) {
  const said = (v) => (v === undefined || v === false || v === '' ? none : v);
  const out = { ...cur };
  for (const k of new Set([...Object.keys(was), ...Object.keys(next)])) {
    if (sameRecord(said(was[k]), said(next[k]))) continue;
    if (parts.includes(k)) out[k] = changedHere(was[k] || {}, next[k] || {}, cur[k] || {}, [], 'nothing said');
    else if (k in next) out[k] = next[k];
    else delete out[k];
  }
  return out;
}

// What the settings start as.
export const STARTING = { checkIn: 6 * 60, lockAfter: 15, lastBackupAt: null };

// Up to version 39 (it saves and syncs just as 38 does, so 38 below means both) a setting without a time
// of its own counted as changed whenever anything in the record was. So a phone that changed the lock time
// also put the check-in time back to where it started on every device. Now it counts as:
// - never changed (0), when it's still what it starts as: any change wins over it.
// - changed when the record was, in a record from before settings had times of their own.
// - changed at some time nobody knows (1), in a record that has times for others.
function when(rec, k) {
  if (rec.at?.[k] != null) return time(rec.at[k]);
  if (!(k in rec)) return -1;
  if (sameRecord(rec[k], STARTING[k])) return 0;
  return rec.at ? Math.min(1, time(rec.updatedAt)) : time(rec.updatedAt);
}
const whenIn38 = (rec, k) => (rec.at?.[k] != null ? time(rec.at[k]) : k in rec ? time(rec.updatedAt) : -1);

// format says which versions can read everything here (format.js): the highest one always counts.
const settingsIn = (...recs) => [...new Set(recs.flatMap(Object.keys))].filter((k) => !META.includes(k)).sort();

// When each setting was changed, to be saved with it: then every version reads the same from it.
export const settingTimes = (rec) => Object.fromEntries(settingsIn(rec).map((k) => [k, when(rec, k)]));

export function mergeSettings(local, remote) {
  if (!local) return remote;
  const out = { id: remote.id ?? local.id };
  const at = {};
  for (const k of settingsIn(local, remote)) {
    const lt = when(local, k);
    const rt = when(remote, k);
    const useRemote = rt > lt || (rt === lt && (stable(remote[k]) ?? '') >= (stable(local[k]) ?? ''));
    const v = useRemote ? remote[k] : local[k];
    if (v !== undefined) out[k] = v;
    at[k] = Math.max(lt, rt);
    // A device still on 38 may have the copy that lost, and would take it for the later one. So the one
    // that won gets a time that wins there too.
    if (!sameRecord(local[k], remote[k])) at[k] = Math.max(at[k], whenIn38(useRemote ? local : remote, k) + 1);
  }
  if (out.format !== undefined) out.format = Math.max(formatOf(local.format), formatOf(remote.format));
  out.updatedAt = Math.max(time(local.updatedAt), time(remote.updatedAt));
  out.at = at;
  return out;
}
