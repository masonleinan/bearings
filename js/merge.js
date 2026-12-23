// When the same record was changed on two devices, the later change wins. Settings merge
// setting by setting instead (mergeSettings, below).
// Each record carries updatedAt (when it was last saved, on whichever device saved it).
// If both were saved in the same millisecond, the sealed text decides, the same way on
// every device, so all of them end up with the same copy.
//
// Returns 'take' (use the copy from the server), 'keep' (this device's copy is newer:
// send it again) or 'same'.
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
// Settings saved before `at` existed fall back to the record's own time. Ties go the same way
// on every device, so all of them end up with the same settings.
const META = ['id', 'updatedAt', 'at'];
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const sameRecord = (a, b) => stable(a) === stable(b);

export function mergeSettings(local, remote) {
  if (!local) return remote;
  const when = (rec, k) => (rec.at?.[k] != null ? time(rec.at[k]) : k in rec ? time(rec.updatedAt) : -1);
  const out = { id: remote.id ?? local.id };
  const at = {};
  const keys = [...new Set([...Object.keys(local), ...Object.keys(remote)])].filter((k) => !META.includes(k)).sort();
  for (const k of keys) {
    const lt = when(local, k);
    const rt = when(remote, k);
    const useRemote = rt > lt || (rt === lt && (stable(remote[k]) ?? '') >= (stable(local[k]) ?? ''));
    const v = useRemote ? remote[k] : local[k];
    if (v !== undefined) out[k] = v;
    at[k] = Math.max(lt, rt);
  }
  out.updatedAt = Math.max(time(local.updatedAt), time(remote.updatedAt));
  out.at = at;
  return out;
}
