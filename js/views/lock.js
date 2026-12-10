// The gate in front of Bearings: first-time setup, the lock screen, and setting up a new device
// from a backup or by linking it to another device. Nothing behind it shows until Bearings is unlocked.

import {
  getStatus, deviceUnlockOn, setUp, unlockWithPassphrase, unlockWithRecovery, unlockWithDevice,
  turnOnDeviceUnlock, resetPassphrase, readBackup, restoreBackup,
} from '../store.js';
import { deviceName, deviceUnlockPossible, weakPassphrase } from '../crypto.js';
import { esc, onAction, rerender, toast, saveFile, readFile, errorText, busy, setError } from '../ui.js';
import { icon } from '../icons.js';
import { fmtLong, toKey } from '../dates.js';
import * as sync from '../sync.js';

export const MIN_PASSPHRASE = 12;

let step = null; // during setup: 'recovery', 'device' or 'reset'; restore: 'restore'; linking: 'link'
let linkDraft = ''; // the link code typed so far, kept when switching to the recovery key
let recoveryCode = '';
let useRecovery = false; // lock screen: recovery key instead of passphrase
let backup = null; // a backup chosen on the setup screen
let devicePossible = false;
deviceUnlockPossible().then((ok) => { devicePossible = ok; });

export const active = () => getStatus() !== 'open' || step !== null;

const mark = `<img class="gate-mark" src="icon.svg" alt="" width="56" height="56">`;

const passField = (id, label, auto) => `<label class="field"><span class="label">${label}</span>
  <input type="password" id="${id}" name="${id}" autocomplete="${auto}" autocapitalize="off" spellcheck="false" data-autofocus></label>`;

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
    <input type="file" id="gate-file" accept=".json,application/json" hidden data-change="gate-restore-file">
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
    <p class="lede">You unlocked with your recovery key. If you've forgotten your passphrase, set a new one now. Your recovery key keeps working.</p>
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
  return `<section class="gate">
    ${mark}
    <h1>Restore your backup</h1>
    <p class="lede">This backup is from ${esc(made)}. Unlock it with the ${useRecovery ? 'recovery key' : 'passphrase'} you had then.</p>
    <form class="gate-form" data-form="gate-restore" novalidate>
      ${useRecovery
        ? `<label class="field"><span class="label">Recovery key</span><input id="gate-code" name="gate-code" autocomplete="off" autocapitalize="characters" spellcheck="false" data-autofocus></label>`
        : passField('gate-pass', 'Passphrase', 'current-password')}
      <p class="form-error" role="alert"></p>
      <button class="btn primary wide" type="submit">Restore</button>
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
      <p class="form-error" role="alert"></p>
      <button class="btn ${device ? '' : 'primary'} wide" type="submit">Unlock</button>
    </form>
    <p class="gate-alt">${useRecovery
      ? '<button class="link" data-action="gate-mode">Use your passphrase instead</button>'
      : 'Forgot it? <button class="link" data-action="gate-mode">Use your recovery key</button>'}</p>
  </section>`;
}

export function render() {
  const open = getStatus() === 'open';
  if (step === 'link') return linkScreen();
  if (open && step === 'recovery') return recoveryScreen();
  if (open && step === 'device') return deviceScreen();
  if (open && step === 'reset') return resetScreen();
  if (step === 'restore' && backup) return restoreScreen();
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

onAction('gate-copy', async () => {
  try {
    await navigator.clipboard.writeText(shownKey());
    toast('Recovery key copied');
  } catch {
    toast('Copying was blocked. Select the key and copy it instead.');
  }
});

onAction('gate-save-key', () => {
  const code = shownKey();
  const text = `Bearings recovery key\n\n${code}\n\nThis unlocks Bearings if you forget your passphrase.\nKeep it somewhere safe and private.\n`;
  saveFile('bearings-recovery-key.txt', text, 'text/plain');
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
  if (recovery) step = 'reset'; // offer a new passphrase once it opens
  const ok = await busy(form, 'Unlocking...', () => (recovery ? unlockWithRecovery(value) : unlockWithPassphrase(value)));
  if (!ok) {
    step = null;
    return;
  }
  useRecovery = false;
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
  const ok = await busy(form, 'Restoring...', () => restoreBackup(backup, secret));
  if (ok) {
    backup = null;
    useRecovery = false;
    toast('Backup restored');
    await afterKeySaved();
  }
});

onAction('gate-restore-cancel', () => {
  backup = null;
  step = null;
  useRecovery = false;
  rerender();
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
    // Same as unlocking with the recovery key: offer a new passphrase for this device.
    step = 'reset';
    rerender();
  } else {
    await afterKeySaved();
  }
});
