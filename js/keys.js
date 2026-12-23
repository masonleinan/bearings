// One passphrase and one recovery key for every linked device.
//
// Each device keeps its own "vault": the key that encrypts everything, wrapped once by the
// passphrase and once by the recovery key (crypto.js). When either is changed on one device, its
// newly wrapped copy goes to the others through the sync server (sync.js). The later change wins,
// separately for the passphrase and the recovery key. Face ID and Windows Hello stay on their device.
//
// passAt and recAt say when each was last changed. Devices set up before this existed have neither,
// and may each have their own passphrase, so nothing is shared until one is changed.
//
// Plain values in and out; store.js does the saving.

const isWrapped = (w) => !!w && typeof w.iv === 'string' && typeof w.key === 'string';
const isKdf = (k) => typeof k?.salt === 'string' && Number.isInteger(k.rounds) && k.rounds >= 100000 && k.rounds <= 10000000;
export const isVault = (v) => !!v && isKdf(v.kdf) && isWrapped(v.byPass) && isWrapped(v.byRecovery);

// A time that makes sense. A broken one would win over every later change. One that's only ahead of
// this device's clock still counts: clocks are sometimes days off, and passing over a real change
// would bring an old passphrase back.
const LAST = 4e12; // the year 2096
const time = (v) => (Number.isSafeInteger(v) && v > 0 && v < LAST ? v : 0);

// When a change made now counts from: always after the one it replaces, even if the device that
// made that one has a clock running ahead. A clock that's far off itself doesn't count.
export const nextAt = (had, now = Date.now()) => Math.max(now < LAST - 1e11 ? now : 0, time(had) + 1);

// What travels with the wrapped keys, in a link code or a backup.
export const portable = ({ kdf, byPass, byRecovery, passAt, recAt }) =>
  ({ kdf, byPass, byRecovery, ...(time(passAt) ? { passAt } : {}), ...(time(recAt) ? { recAt } : {}) });

// The same, from a backup file. Nothing seals these two times there, so one from the future (an
// edited file) is left out, or its passphrase would win over the one in use now.
const AHEAD = 2 * 86400000;
export const fromBackup = (v, now = Date.now()) =>
  portable({ ...v, passAt: v.passAt > now + AHEAD ? 0 : v.passAt, recAt: v.recAt > now + AHEAD ? 0 : v.recAt });

// What this device has to share, or null when nothing was changed since sharing began.
export function toShare(v) {
  const pass = time(v?.passAt) ? { at: v.passAt, kdf: v.kdf, byPass: v.byPass } : null;
  const recovery = time(v?.recAt) ? { at: v.recAt, byRecovery: v.byRecovery } : null;
  return pass || recovery ? { pass, recovery } : null;
}

// Tells one state of the shared keys from another.
export const markOf = (v) => (toShare(v) ? `${time(v.passAt)}.${time(v.recAt)}` : '');

// Both devices have to pick the same one, so when the times are equal the wrapped text decides.
const wins = (theirs, theirKey, mine, myKey) => theirs > mine || (theirs === mine && theirKey > myKey);

// Takes in what another device shared. Anything not whole is passed over, so it can never replace
// keys that work. Returns the vault to keep, which parts are new here, and whether this device
// has something the others don't.
export function mergeKeys(v, remote) {
  const pass = remote?.pass && time(remote.pass.at) && isKdf(remote.pass.kdf) && isWrapped(remote.pass.byPass) ? remote.pass : null;
  const recovery = remote?.recovery && time(remote.recovery.at) && isWrapped(remote.recovery.byRecovery) ? remote.recovery : null;
  const next = { ...v };
  const took = { pass: false, recovery: false };
  let ahead = false;

  if (pass && pass.byPass.key !== v.byPass.key && wins(pass.at, pass.byPass.key, time(v.passAt), v.byPass.key)) {
    const { name, salt, rounds } = pass.kdf;
    Object.assign(next, { kdf: { name, salt, rounds }, byPass: { iv: pass.byPass.iv, key: pass.byPass.key }, passAt: pass.at });
    took.pass = true;
  } else if (time(v.passAt) && pass?.byPass.key !== v.byPass.key) ahead = true;

  if (recovery && recovery.byRecovery.key !== v.byRecovery.key && wins(recovery.at, recovery.byRecovery.key, time(v.recAt), v.byRecovery.key)) {
    Object.assign(next, { byRecovery: { iv: recovery.byRecovery.iv, key: recovery.byRecovery.key }, recAt: recovery.at });
    took.recovery = true;
  } else if (time(v.recAt) && recovery?.byRecovery.key !== v.byRecovery.key) ahead = true;

  // The same keys, but a time this device doesn't have yet (one set up from the other before now).
  if (pass && pass.byPass.key === v.byPass.key) next.passAt = Math.max(pass.at, time(v.passAt));
  if (recovery && recovery.byRecovery.key === v.byRecovery.key) next.recAt = Math.max(recovery.at, time(v.recAt));
  return { next, took, ahead };
}

// The line shown where a change made on another device arrived. news: { pass, recovery }, each the
// time it was changed, or missing. day: turns a time into words.
export function newsLine(news, day) {
  const { pass, recovery } = news || {};
  if (pass && recovery) return `Your passphrase and recovery key were changed on another device on ${day(Math.max(pass, recovery))}. The old ones don't work here any more.`;
  if (pass) return `Your passphrase was changed on another device on ${day(pass)}. The old one doesn't work here any more.`;
  if (recovery) return `A new recovery key was made on another device on ${day(recovery)}. The old one doesn't work here any more.`;
  return '';
}
