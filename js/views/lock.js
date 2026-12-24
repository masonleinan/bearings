// The gate in front of Bearings: first-time setup, the lock screen, setting up a new device from a
// backup or by linking it to another device, and the ways back in when the passphrase and recovery
// key are both lost. Nothing behind it shows until Bearings is unlocked.

import {
  getStatus, deviceUnlockOn, setUp, unlockWithPassphrase, unlockWithRecovery, unlockWithDevice,
  turnOnDeviceUnlock, resetPassphrase, readBackup, restoreBackup, wipeDevice, keyNews, keysMark, swapped, onSwapped, behind, Problem,
} from '../store.js';
import { deviceName, deviceUnlockPossible, weakPassphrase } from '../crypto.js';
import { esc, onAction, rerender, toast, saveFile, readFile, errorText, busy, setError } from '../ui.js';
import { icon } from '../icons.js';
import { fmtLong, toKey } from '../dates.js';
import * as sync from '../sync.js';
import * as notify from '../notify.js';
import { newsDay } from './keynews.js';

export const MIN_PASSPHRASE = 12;

let step = null; // during setup: 'recovery', 'device' or 'reset'; restore: 'restore'; linking: 'link'; locked: 'ways' or 'erase'
let linkDraft = ''; // the link code typed so far, kept when switching to the recovery key
let recoveryCode = '';
let useRecovery = false; // lock screen: recovery key instead of passphrase
let backup = null; // a backup chosen on the setup screen or the lock screen
let devicePossible = false;
deviceUnlockPossible().then((ok) => { devicePossible = ok; });

// Another tab put another Bearings here: whatever step this one was on belonged to the old one.
onSwapped(() => {
  step = null;
  backup = null;
  recoveryCode = '';
  useRecovery = false;
});

export const active = () => getStatus() !== 'open' || step !== null;

// Nothing here is typed or half done.
export const resting = () => step === null && [...document.querySelectorAll('.gate input:not([type="checkbox"])')].every((i) => !i.value) && !document.querySelector('.gate button:disabled'); // one is while it works, or the device asks for a face or fingerprint

const mark = `<img class="gate-mark" src="icon.svg" alt="" width="56" height="56">`;

const passField = (id, label, auto) => `<label class="field"><span class="label">${label}</span>
  <input type="password" id="${id}" name="${id}" autocomplete="${auto}" autocapitalize="off" spellcheck="false" data-autofocus></label>`;

const filePick = '<input type="file" id="gate-file" accept=".json,application/json" hidden data-change="gate-restore-file">';

function setupScreen() {
  return `<section class="gate">
    ${mark}
    <h1>Protect Bearings</h1>
    <p class="lede">Everything you put in Bearings is encrypted on this device. Choose a passphrase to unlock it.</p>
    <form class="gate-form" data-form="gate-setup" novalidate>
      ${passField('gate-pass', 'Passphrase', 'new-password')}
      <label class="field"><span class="label">Type it again</span>
        <input type="password" id="gate-pass2" name="gate-pass2" autocomplete="new-password" autocapitalize="off" spellcheck="false"></label>
      <label class="opt"><input type="checkbox" data-change="gate-show"><span>Show what I typed</span></label>
      <p class="hint">At least ${MIN_PASSPHRASE} characters. A few unrelated words are easy to remember and hard to guess. If you forget it and lose your recovery key, nobody can get your data back.</p>
      <p class="form-error" role="alert"></p>
      <button class="btn primary wide" type="submit">Continue</button>
    </form>
    ${sync.available() ? '<p class="gate-alt">Using Bearings on another device? <button class="link" data-action="gate-link-start">Link this device</button></p>' : ''}
    <p class="gate-alt">Moving from another device? <button class="link" data-action="gate-restore-pick">Restore from a backup</button></p>
    ${filePick}
  </section>`;
}

// The key with ways to keep it. Settings shows the same block when it makes a new key.
export function recoveryKeyBlock(code) {
  // Two lines of four groups, so it never breaks mid-group.
  const groups = String(code).split('-');
  const half = (list) => esc(list.join('-'));
  return `<p class="recovery-key" id="recovery-key"><span>${half(groups.slice(0, 4))}-</span><wbr><span>${half(groups.slice(4))}</span></p>
    <div class="gate-row">
      <button type="button" class="btn" data-action="gate-copy">Copy</button>
      <button type="button" class="btn" data-action="gate-save-key">Save as a file</button>
    </div>
    <p class="set-note is-warn" id="key-care" role="status" hidden></p>
    <p class="hint">Keep it somewhere outside Bearings, like a password manager or on paper at home. Anyone who has this key and a copy of your data can read it.</p>`;
}

function recoveryScreen() {
  return `<section class="gate">
    <h1>Save your recovery key</h1>
    <p class="lede">If you ever forget your passphrase, this key unlocks Bearings. It's shown only now.</p>
    ${recoveryKeyBlock(recoveryCode)}
    <label class="opt"><input type="checkbox" id="gate-saved" data-change="gate-saved"><span>I saved my recovery key</span></label>
    <button class="btn primary wide" id="gate-continue" data-action="gate-recovery-done" disabled>Continue</button>
  </section>`;
}

function deviceScreen() {
  const name = deviceName();
  return `<section class="gate">
    ${mark}
    <h1>Unlock with ${name}?</h1>
    <p class="lede">Open Bearings with ${name} instead of typing your passphrase. Your passphrase keeps working too.</p>
    <p class="form-error" role="alert"></p>
    <button class="btn primary wide" data-action="gate-device-on">Use ${name}</button>
    <button class="btn ghost wide" data-action="gate-device-skip">Not now</button>
  </section>`;
}

function resetScreen() {
  return `<section class="gate">
    ${mark}
    <h1>Choose a new passphrase</h1>
    <p class="lede">You unlocked with your recovery key. If you've forgotten your passphrase, set a new one now. ${sync.status().on ? 'Your other linked devices switch to it too. ' : ''}Your recovery key keeps working.</p>
    <form class="gate-form" data-form="gate-reset" novalidate>
      ${passField('gate-pass', 'New passphrase', 'new-password')}
      <label class="field"><span class="label">Type it again</span>
        <input type="password" id="gate-pass2" name="gate-pass2" autocomplete="new-password" autocapitalize="off" spellcheck="false"></label>
      <p class="form-error" role="alert"></p>
      <button class="btn primary wide" type="submit">Save passphrase</button>
    </form>
    <p class="gate-alt"><button class="link" data-action="gate-reset-skip">Keep my old passphrase</button></p>
  </section>`;
}

function restoreScreen() {
  const when = new Date(backup.exportedAt);
  const made = Number.isNaN(when.getTime()) ? 'an earlier date' : fmtLong(toKey(when));
  const replacing = getStatus() === 'locked';
  return `<section class="gate">
    ${mark}
    <h1>Restore your backup</h1>
    <p class="lede">This backup is from ${esc(made)}. Unlock it with the ${useRecovery ? 'recovery key' : 'passphrase'} you had then.</p>
    ${replacing ? `<p class="set-note is-warn">It replaces everything in Bearings on this device.${sync.status().on ? ' Sync turns off here.' : ''}</p>` : ''}
    <form class="gate-form" data-form="gate-restore" novalidate>
      ${useRecovery
        ? `<label class="field"><span class="label">Recovery key</span><input id="gate-code" name="gate-code" autocomplete="off" autocapitalize="characters" spellcheck="false" data-autofocus></label>`
        : passField('gate-pass', 'Passphrase', 'current-password')}
      <p class="form-error" role="alert"></p>
      <button class="btn ${replacing ? 'danger-solid' : 'primary'} wide" type="submit">${replacing ? 'Replace with backup' : 'Restore'}</button>
    </form>
    <p class="gate-alt">
      <button class="link" data-action="gate-mode">${useRecovery ? 'Use the passphrase instead' : 'Use the recovery key instead'}</button>
      <button class="link" data-action="gate-restore-cancel">Cancel</button>
    </p>
  </section>`;
}

function linkScreen() {
  return `<section class="gate">
    ${mark}
    <h1>Link this device</h1>
    <p class="lede">On the device that has Bearings, go to Settings, then Sync, and choose Link a device. Type the code it shows, then the ${useRecovery ? 'recovery key' : 'passphrase'} you use there.</p>
    <form class="gate-form" data-form="gate-link" novalidate>
      <label class="field"><span class="label">Link code</span>
        <input id="gate-link-code" name="gate-link-code" value="${esc(linkDraft)}" autocomplete="off" autocapitalize="characters" spellcheck="false" ${linkDraft ? '' : 'data-autofocus'}></label>
      ${useRecovery
        ? `<label class="field"><span class="label">Recovery key</span><input id="gate-code" name="gate-code" autocomplete="off" autocapitalize="characters" spellcheck="false" ${linkDraft ? 'data-autofocus' : ''}></label>`
        : `<label class="field"><span class="label">Passphrase</span><input type="password" id="gate-pass" name="gate-pass" autocomplete="current-password" autocapitalize="off" spellcheck="false" ${linkDraft ? 'data-autofocus' : ''}></label>`}
      <p class="form-error" role="alert"></p>
      <button class="btn primary wide" type="submit">Link</button>
    </form>
    <p class="gate-alt">
      <button class="link" data-action="gate-mode">${useRecovery ? 'Use the passphrase instead' : 'Use the recovery key instead'}</button>
      <button class="link" data-action="gate-link-cancel">Cancel</button>
    </p>
  </section>`;
}

// Said on the lock screen when a new passphrase or recovery key came in from another device.
function lockNews() {
  if (swapped()) return 'Bearings was set up again or restored in another tab. Unlock it to carry on.';
  const at = keyNews()?.[useRecovery ? 'recovery' : 'pass'];
  if (!at) return '';
  return useRecovery
    ? `A new recovery key was made on another device on ${newsDay(at)}. Use that one.`
    : `Your passphrase was changed on another device on ${newsDay(at)}. Use the new one.`;
}

// It can arrive while something is being typed, so only its own line changes.
sync.subscribe(() => {
  const el = document.getElementById('gate-news');
  if (el && el.textContent !== lockNews()) el.textContent = lockNews();
});

function lockScreen() {
  const device = deviceUnlockOn();
  return `<section class="gate">
    ${mark}
    <h1>Bearings is locked</h1>
    ${device ? `<button class="btn primary wide" data-action="gate-device">${icon('lock')}Unlock with ${deviceName()}</button><p class="gate-or">or</p>` : ''}
    <form class="gate-form" data-form="gate-unlock" novalidate>
      ${useRecovery
        ? `<label class="field"><span class="label">Recovery key</span><input id="gate-code" name="gate-code" autocomplete="off" autocapitalize="characters" spellcheck="false" ${device ? '' : 'data-autofocus'}></label>`
        : `<label class="field"><span class="label">Passphrase</span><input type="password" id="gate-pass" name="gate-pass" autocomplete="current-password" autocapitalize="off" spellcheck="false" ${device ? '' : 'data-autofocus'}></label>`}
      <p class="hint gate-news" id="gate-news" role="status">${esc(lockNews())}</p>
      <p class="form-error" role="alert"></p>
      <button class="btn ${device ? '' : 'primary'} wide" type="submit">Unlock</button>
    </form>
    <p class="gate-alt">${useRecovery
      ? '<button class="link" data-action="gate-mode">Use your passphrase instead</button>'
      : 'Forgot it? <button class="link" data-action="gate-mode">Use your recovery key</button>'}</p>
    ${useRecovery ? '<p class="gate-alt">Lost the key too? <button class="link" data-action="gate-ways">Other ways in</button></p>' : ''}
  </section>`;
}

// For when neither the passphrase nor the recovery key is at hand.
function waysScreen() {
  const synced = sync.status().on;
  return `<section class="gate">
    ${mark}
    <h1>Other ways in</h1>
    <p class="lede">Without your passphrase or recovery key, nothing can open what's on this device. You can replace it or start over.</p>
    <ul class="gate-ways">
      <li>
        <h2>Restore from a backup</h2>
        <p>A backup opens with the passphrase or recovery key you had when you made it.</p>
        <button class="btn wide" data-action="gate-restore-pick">Choose a backup file</button>
      </li>
      <li>
        <h2>Erase this device</h2>
        <p>${synced
          ? "If Bearings still opens on another device, erase it here, then link this one again. Everything that synced comes back. If it opens nowhere, erase it and set it up fresh; turning on sync then shows how to take your sync server back."
          : 'Deletes everything in Bearings on this device, so you can set it up again.'}</p>
        <button class="btn danger wide" data-action="gate-erase-start">Erase...</button>
      </li>
    </ul>
    ${filePick}
    <p class="gate-alt"><button class="link" data-action="gate-ways-back">Back to unlocking</button></p>
  </section>`;
}

function eraseScreen() {
  const s = sync.status();
  const { on } = s;
  const waiting = s.waiting + s.refused.length;
  return `<section class="gate">
    ${mark}
    <h1>Erase Bearings on this device?</h1>
    <p class="lede">Everything Bearings saved here is deleted. The only way to get it back is ${on ? 'from another device that syncs, or ' : ''}from a backup you downloaded.</p>
    ${on && waiting ? `<p class="set-note is-warn">${waiting === 1 ? "1 change here hasn't synced yet. It" : `${waiting} changes here haven't synced yet. They`} will be lost.</p>` : ''}
    <form class="gate-form" data-form="gate-erase" novalidate>
      <label class="field"><span class="label">Type <b>erase</b> to confirm</span>
        <input id="gate-sure" name="gate-sure" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-autofocus></label>
      <p class="form-error" role="alert"></p>
      <button class="btn danger-solid wide" type="submit">Erase everything</button>
    </form>
    <p class="gate-alt"><button class="link" data-action="gate-ways">Cancel</button></p>
  </section>`;
}

export function render() {
  const open = getStatus() === 'open';
  if (step === 'link') return linkScreen();
  if (open && step === 'recovery') return recoveryScreen();
  if (open && step === 'device') return deviceScreen();
  if (open && step === 'reset') return resetScreen();
  if (step === 'restore' && backup) return restoreScreen();
  if (getStatus() === 'locked' && step === 'ways') return waysScreen();
  if (getStatus() === 'locked' && step === 'erase') return eraseScreen();
  if (getStatus() === 'setup') return setupScreen();
  if (getStatus() === 'locked') return lockScreen();
  return '';
}

export function after(root) {
  root.querySelector('[data-autofocus]')?.focus();
}

/* ---------- Helpers ---------- */

export function newPassphraseError(form, first = 'gate-pass', second = 'gate-pass2') {
  const a = form.elements[first].value;
  const b = form.elements[second].value;
  if (a.length < MIN_PASSPHRASE) return `Use at least ${MIN_PASSPHRASE} characters.`;
  const weak = weakPassphrase(a);
  if (weak) return `That's easy to guess: ${weak.charAt(0).toLowerCase()}${weak.slice(1)} Try a few unrelated words.`;
  if (a !== b) return "The two passphrases don't match.";
  return '';
}

async function afterKeySaved() {
  step = devicePossible && !deviceUnlockOn() ? 'device' : null;
  rerender();
}

/* ---------- Setup ---------- */

onAction('change:gate-show', (el) => {
  el.closest('form').querySelectorAll('input[type="password"], input[data-shown]').forEach((i) => {
    i.type = el.checked ? 'text' : 'password';
    i.toggleAttribute('data-shown', el.checked);
  });
});

onAction('form:gate-setup', async (form) => {
  const problem = newPassphraseError(form);
  if (problem) return setError(form, problem);
  const pass = form.elements['gate-pass'].value;
  step = 'recovery'; // keeps the gate up while setUp unlocks Bearings
  const ok = await busy(form, 'Encrypting...', async () => {
    recoveryCode = await setUp(pass);
  });
  if (!ok) step = null;
  rerender();
});

const shownKey = () => document.getElementById('recovery-key')?.textContent.trim() || '';

// What to do with the key once it's been copied or saved.
function keyCare(text) {
  const el = document.getElementById('key-care');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}

onAction('gate-copy', async () => {
  try {
    await navigator.clipboard.writeText(shownKey());
    keyCare('The key is on your clipboard now. Paste it somewhere safe. If this device keeps a clipboard history (Win+V on Windows), delete it there too.');
    toast('Recovery key copied');
  } catch {
    toast('Copying was blocked. Select the key and copy it instead.');
  }
});

onAction('gate-save-key', async () => {
  const code = shownKey();
  const text = `Bearings recovery key\n\n${code}\n\nThis unlocks Bearings if you forget your passphrase.\nKeep it somewhere safe and private.\n`;
  if (await saveFile('bearings-recovery-key.txt', text, 'text/plain')) {
    keyCare('The file bearings-recovery-key.txt opens Bearings for anyone who finds it. Move it off this device, or into a password manager, then delete it from your downloads.');
  }
});

onAction('change:gate-saved', (el) => {
  document.getElementById('gate-continue').disabled = !el.checked;
});

onAction('gate-recovery-done', () => {
  recoveryCode = '';
  afterKeySaved();
});

onAction('gate-device-on', async (el) => {
  const root = el.closest('.gate');
  el.disabled = true;
  try {
    await turnOnDeviceUnlock();
    step = null;
    rerender();
    toast(`${deviceName()} is on`);
  } catch (err) {
    setError(root, errorText(err));
    el.disabled = false;
  }
});

onAction('gate-device-skip', () => {
  step = null;
  rerender();
});

/* ---------- Unlocking ---------- */

onAction('gate-mode', () => {
  const code = document.getElementById('gate-link-code');
  if (code) linkDraft = code.value;
  useRecovery = !useRecovery;
  rerender();
  document.querySelector('.gate input')?.focus();
});

onAction('form:gate-unlock', async (form) => {
  const recovery = useRecovery;
  const value = recovery ? form.elements['gate-code'].value : form.elements['gate-pass'].value;
  if (!value.trim()) return setError(form, recovery ? 'Enter your recovery key.' : 'Enter your passphrase.');
  const was = step;
  if (recovery) step = 'reset'; // offer a new passphrase once it opens
  const unlock = () => (recovery ? unlockWithRecovery(value) : unlockWithPassphrase(value));
  const ok = await busy(form, 'Unlocking...', async () => {
    // One changed on another device counts from now on here too, so look first. Offline, or on a
    // slow connection, this device goes on with the one it knows.
    await sync.lookForKeys({ within: 3000, wait: 1500 });
    const had = keysMark();
    try {
      await unlock();
    } catch (err) {
      // It may have been changed a moment ago.
      await sync.lookForKeys({ wait: 4000 });
      if (keysMark() !== had) return unlock();
      if (err?.plain && sync.status().keysNewer) {
        throw new Problem(`${err.message} If you changed it on another device, this one has to be updated first: reload this page while you're online. Until then, use the old one here.`);
      }
      if (!err?.plain || !sync.mayBeBehind()) throw err;
      throw new Problem(`${err.message} If you changed it on another device, this one hasn't heard yet: use the old one here, and it catches up once it's online.`);
    }
  });
  if (!ok) {
    step = was; // a wrong try mustn't lose a recovery key still waiting to be saved
    return;
  }
  useRecovery = false;
  if (behind()) step = null; // a new passphrase has to wait for the update
  rerender();
});

onAction('gate-device', async (el) => {
  const root = el.closest('.gate');
  el.disabled = true;
  try {
    await unlockWithDevice();
  } catch (err) {
    setError(root, errorText(err));
    el.disabled = false;
  }
});

onAction('form:gate-reset', async (form) => {
  const problem = newPassphraseError(form);
  if (problem) return setError(form, problem);
  const ok = await busy(form, 'Saving...', () => resetPassphrase(form.elements['gate-pass'].value));
  if (ok) {
    step = null;
    rerender();
    toast('New passphrase saved');
  }
});

onAction('gate-reset-skip', () => {
  step = null;
  rerender();
});

/* ---------- Restoring onto a new device ---------- */

onAction('gate-restore-pick', () => document.getElementById('gate-file')?.click());

onAction('change:gate-restore-file', async (el) => {
  const file = el.files?.[0];
  el.value = ''; // lets the same file be chosen again
  if (!file) return;
  try {
    backup = readBackup(await readFile(file));
    step = 'restore';
    useRecovery = false;
    rerender();
  } catch (err) {
    toast(errorText(err));
  }
});

onAction('form:gate-restore', async (form) => {
  const secret = useRecovery ? { recovery: form.elements['gate-code'].value } : { passphrase: form.elements['gate-pass'].value };
  if (!(secret.recovery || secret.passphrase || '').trim()) return setError(form, 'Fill this in to unlock the backup.');
  const recovery = useRecovery;
  const hadSync = sync.status().on;
  const ok = await busy(form, 'Restoring...', () => restoreBackup(backup, secret));
  if (ok) {
    backup = null;
    useRecovery = false;
    toast(hadSync ? 'Backup restored. Turn sync back on in Settings if you want it.' : 'Backup restored');
    if (recovery) {
      // Same as unlocking with the recovery key: the passphrase may be lost, so offer a new one.
      step = 'reset';
      rerender();
    } else {
      await afterKeySaved();
    }
  }
});

onAction('gate-restore-cancel', () => {
  backup = null;
  step = getStatus() === 'locked' ? 'ways' : null;
  useRecovery = false;
  rerender();
});

/* ---------- Neither the passphrase nor the recovery key ---------- */

const goTo = (next) => {
  step = next;
  rerender();
  window.scrollTo(0, 0);
};

onAction('gate-ways', () => goTo('ways'));
onAction('gate-ways-back', () => {
  useRecovery = false;
  goTo(null);
});
onAction('gate-erase-start', () => goTo('erase'));

// Phones start a word with a capital, so "Erase" counts too.
export const typedErase = (text) => String(text).trim().toLowerCase() === 'erase';

// Erases Bearings here and starts it fresh. Settings uses it too.
export async function eraseHere(form) {
  const ok = await busy(form, 'Erasing...', async () => {
    if (notify.status().on) await notify.turnOffHere().catch(() => {});
    await notify.forgetHere();
    await wipeDevice(() => setError(form, 'Bearings is open in another tab or window. Close it there and this finishes.'));
  });
  if (ok) location.replace(location.pathname);
}

onAction('form:gate-erase', async (form) => {
  if (!typedErase(form.elements['gate-sure'].value)) return setError(form, 'Type the word erase to confirm.');
  await eraseHere(form);
});

/* ---------- Linking to another device ---------- */

onAction('gate-link-start', () => {
  step = 'link';
  useRecovery = false;
  linkDraft = '';
  rerender();
});

onAction('gate-link-cancel', () => {
  step = null;
  useRecovery = false;
  linkDraft = '';
  rerender();
});

onAction('form:gate-link', async (form) => {
  const code = form.elements['gate-link-code'].value;
  const recovery = useRecovery;
  const value = recovery ? form.elements['gate-code'].value : form.elements['gate-pass'].value;
  if (!code.trim()) return setError(form, 'Type the code from your other device.');
  if (!value.trim()) return setError(form, recovery ? 'Enter your recovery key.' : 'Enter your passphrase.');
  linkDraft = code;
  const ok = await busy(form, 'Linking...', () => sync.linkThisDevice(code, recovery ? { recovery: value } : { passphrase: value }));
  if (!ok) return;
  linkDraft = '';
  useRecovery = false;
  toast('This device is linked');
  if (recovery) {
    // Same as unlocking with the recovery key: offer a new passphrase.
    step = 'reset';
    rerender();
  } else {
    await afterKeySaved();
  }
});
