// Settings: overlap warnings, locking, the passphrase and recovery key, backups, privacy,
// and erasing this device.

import {
  state, lock, saveSettings, deviceUnlockOn, turnOnDeviceUnlock, turnOffDeviceUnlock,
  changePassphrase, newRecoveryKey, makeBackup, readBackup, restoreBackup, wipeDevice,
} from '../store.js';
import { deviceName, deviceUnlockPossible } from '../crypto.js';
import { esc, onAction, openDialog, closeDialog, toast, saveFile, readFile, errorText, busy, setError } from '../ui.js';
import { icon } from '../icons.js';
import { fmtLong, toKey, todayKey, diffDays } from '../dates.js';
import { MIN_PASSPHRASE, newPassphraseError, recoveryKeyBlock } from './lock.js';

const LOCK_AFTER = [1, 5, 15, 30, 60];
const minutesLabel = (m) => (m === 60 ? '1 hour' : m === 1 ? '1 minute' : `${m} minutes`);

let devicePossible = false;
deviceUnlockPossible().then((ok) => { devicePossible = ok; });

const row = (title, text, control) => `<li class="set-row">
    <div class="set-text"><b>${title}</b><p>${text}</p></div>
    <div class="set-control">${control}</div>
  </li>`;

function backupLine() {
  const at = state.settings.lastBackupAt;
  if (!at) return `<p class="set-note is-warn">You haven't made a backup yet. Bearings keeps your data only on this device, so a backup is the only other copy.</p>`;
  const key = toKey(new Date(at));
  const days = diffDays(key, todayKey());
  const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : `on ${fmtLong(key)}`;
  return `<p class="set-note ${days > 14 ? 'is-warn' : ''}">Your last backup was ${when}.${days > 14 ? ' Make a fresh one so it has your recent changes.' : ''}</p>`;
}

export function render() {
  const s = state.settings;
  const name = deviceName();
  const device = deviceUnlockOn();
  const warnOn = s.overlapWarnings !== false;
  const options = LOCK_AFTER.map((m) => `<option value="${m}" ${Number(s.lockAfter) === m ? 'selected' : ''}>${minutesLabel(m)}</option>`).join('');

  return `<section class="page page-settings">
    <header class="page-head">
      <div><h1>Settings</h1><p class="lede">Calendar, locking, backups and privacy.</p></div>
      <div class="head-actions"><button class="btn" data-action="set-lock">${icon('lock')}Lock now</button></div>
    </header>

    <section class="block">
      <h2>Calendar</h2>
      <ul class="set-list">
        ${row('Overlap warnings', warnOn
          ? 'On. While you drag or resize something, its label says when it would share a time with something else.'
          : 'Off. Things can share a time without a warning.',
          `<button class="btn" data-action="set-overlap">${warnOn ? 'Turn off' : 'Turn on'}</button>`)}
      </ul>
      <p class="hint">To skip warnings for just one event or task, open it and tick Skip overlap warnings.</p>
    </section>

    <section class="block">
      <h2>Unlocking</h2>
      <ul class="set-list">
        ${row('Lock after', 'Bearings locks itself when it goes unused this long.',
          `<select id="set-lock-after" data-change="set-lock-after" aria-label="Lock after">${options}</select>`)}
        ${device || devicePossible
          ? row(esc(name), device ? `On. You can unlock with ${esc(name)} on this device.` : `Off. Turn it on to unlock with ${esc(name)} instead of typing.`,
            `<button class="btn" data-action="set-device">${device ? 'Turn off' : 'Turn on'}</button>`)
          : ''}
        ${row('Passphrase', 'Change the passphrase you type to unlock.',
          `<button class="btn" data-action="set-pass">Change passphrase</button>`)}
        ${row('Recovery key', 'Lost your recovery key? Make a new one. The old one stops working.',
          `<button class="btn" data-action="set-recovery">Make a new key</button>`)}
      </ul>
    </section>

    <section class="block">
      <h2>Backups</h2>
      ${backupLine()}
      <ul class="set-list">
        ${row('Download a backup', 'An encrypted file with everything in Bearings. Keep it somewhere other than this device.',
          `<button class="btn primary" data-action="set-backup">Download backup</button>`)}
        ${row('Restore a backup', 'Replaces everything in Bearings on this device with a backup.',
          `<button class="btn" data-action="set-restore">Choose a file</button>`)}
      </ul>
      <input type="file" id="set-file" accept=".json,application/json" hidden data-change="set-restore-file">
    </section>

    <section class="block">
      <h2>Privacy</h2>
      <ul class="facts">
        <li>What you enter is encrypted on this device before it's saved, with AES-256. Only your passphrase${device ? `, your recovery key or ${esc(name)}` : ' or your recovery key'} can unlock it.</li>
        <li>Bearings has no account and no server of its own. Your data stays on this device unless you download a backup.</li>
        <li>No ads, analytics or trackers. The page is set to refuse connections to any other site.</li>
        <li>GitHub Pages hosts the app's code, so GitHub can see when the page loads, like any website. It never sees what's inside Bearings.</li>
        <li>Backups stay encrypted. Each one opens with the passphrase or recovery key you had when you made it.</li>
        <li>There's no reset by email. If you forget your passphrase and lose your recovery key, nobody can get the data back.</li>
        <li>While it's unlocked, anyone using this device can see Bearings. It locks after ${minutesLabel(Number(s.lockAfter) || 15)} without use.</li>
      </ul>
    </section>

    <section class="block">
      <h2>This device</h2>
      <ul class="set-list">
        ${row('Erase Bearings', "Deletes everything Bearings saved on this device. Backups you downloaded aren't touched.",
          `<button class="btn danger" data-action="set-erase">Erase...</button>`)}
      </ul>
    </section>
  </section>`;
}

/* ---------- Unlocking ---------- */

onAction('set-lock', () => {
  closeDialog();
  lock();
});

onAction('set-overlap', async () => {
  const on = state.settings.overlapWarnings === false;
  await saveSettings({ overlapWarnings: on });
  toast(on ? 'Overlap warnings are on' : 'Overlap warnings are off');
});

onAction('change:set-lock-after', async (el) => {
  await saveSettings({ lockAfter: Number(el.value) });
  toast(`Locks after ${minutesLabel(Number(el.value))} without use`);
});

onAction('set-device', async (el) => {
  const name = deviceName();
  el.disabled = true;
  try {
    if (deviceUnlockOn()) {
      await turnOffDeviceUnlock();
      toast(`${name} is off`);
    } else {
      await turnOnDeviceUnlock();
      toast(`${name} is on`);
    }
  } catch (err) {
    toast(errorText(err));
    el.disabled = false;
  }
});

onAction('dlg-close', () => closeDialog());

const passInput = (name, label, auto, focus = false) => `<label class="field"><span class="label">${label}</span>
  <input type="password" name="${name}" autocomplete="${auto}" autocapitalize="off" spellcheck="false" ${focus ? 'autofocus' : ''}></label>`;

const dialogHead = (title) => `<header class="editor-head">
    <h2 id="dlg-title">${title}</h2>
    <button type="button" class="btn icon ghost" data-action="dlg-close" aria-label="Close">${icon('x')}</button>
  </header>`;

const dialogFoot = (submit, cls = 'primary') => `<p class="form-error" role="alert"></p>
  <footer class="editor-actions">
    <span class="spacer"></span>
    <button type="button" class="btn cancel" data-action="dlg-close">Cancel</button>
    <button type="submit" class="btn ${cls}">${submit}</button>
  </footer>`;

onAction('set-pass', () => {
  openDialog(`<form class="editor" data-form="set-pass" novalidate>
    ${dialogHead('Change passphrase')}
    ${passInput('current', 'Current passphrase', 'current-password', true)}
    ${passInput('next', 'New passphrase', 'new-password')}
    ${passInput('next2', 'Type the new one again', 'new-password')}
    <p class="hint">At least ${MIN_PASSPHRASE} characters. Your recovery key stays the same. Backups you already made still open with the old passphrase.</p>
    ${dialogFoot('Change passphrase')}
  </form>`);
});

onAction('form:set-pass', async (form) => {
  const problem = newPassphraseError(form, 'next', 'next2');
  if (problem) return setError(form, problem);
  const ok = await busy(form, 'Saving...', () => changePassphrase(form.elements.current.value, form.elements.next.value));
  if (ok) {
    closeDialog();
    toast('Passphrase changed');
  }
});

onAction('set-recovery', () => {
  openDialog(`<form class="editor" data-form="set-recovery" novalidate>
    ${dialogHead('Make a new recovery key')}
    <p class="hint">Your old recovery key will stop working here. Backups you already made still open with the old key.</p>
    ${passInput('current', 'Passphrase', 'current-password', true)}
    ${dialogFoot('Make a new key')}
  </form>`);
});

onAction('form:set-recovery', async (form) => {
  let code = '';
  const ok = await busy(form, 'Making a key...', async () => {
    code = await newRecoveryKey(form.elements.current.value);
  });
  if (!ok) return;
  openDialog(`<div class="editor">
    ${dialogHead('Save your new recovery key')}
    ${recoveryKeyBlock(code)}
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn primary" data-action="dlg-close">Done</button>
    </footer>
  </div>`);
});

/* ---------- Backups ---------- */

onAction('set-backup', async (el) => {
  el.disabled = true;
  try {
    const backup = await makeBackup();
    const saved = await saveFile(`bearings-backup-${todayKey()}.json`, JSON.stringify(backup));
    if (saved) {
      await saveSettings({ lastBackupAt: Date.now() });
      toast('Backup downloaded');
    }
  } catch (err) {
    toast(errorText(err));
  } finally {
    el.disabled = false;
  }
});

onAction('set-restore', () => document.getElementById('set-file')?.click());

let picked = null;
let useRecovery = false;

function restoreDialog() {
  const when = new Date(picked.exportedAt);
  const made = Number.isNaN(when.getTime()) ? 'an earlier date' : fmtLong(toKey(when));
  openDialog(`<form class="editor" data-form="set-restore" novalidate>
    ${dialogHead('Restore this backup?')}
    <p class="confirm-text">This backup is from ${esc(made)}. Restoring it replaces everything in Bearings on this device. Afterward, Bearings unlocks with the passphrase and recovery key that go with the backup.</p>
    ${useRecovery
      ? `<label class="field"><span class="label">The backup's recovery key</span><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus></label>`
      : passInput('pass', "The backup's passphrase", 'current-password', true)}
    <p><button type="button" class="link" data-action="set-restore-mode">${useRecovery ? 'Use the passphrase instead' : 'Use the recovery key instead'}</button></p>
    ${dialogFoot('Replace with backup', 'danger-solid')}
  </form>`);
}

onAction('change:set-restore-file', async (el) => {
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  try {
    picked = readBackup(await readFile(file));
    useRecovery = false;
    restoreDialog();
  } catch (err) {
    toast(errorText(err));
  }
});

onAction('set-restore-mode', () => {
  useRecovery = !useRecovery;
  restoreDialog();
});

onAction('form:set-restore', async (form) => {
  const secret = useRecovery ? { recovery: form.elements.code.value } : { passphrase: form.elements.pass.value };
  if (!(secret.recovery || secret.passphrase || '').trim()) return setError(form, 'Fill this in to open the backup.');
  const hadDevice = deviceUnlockOn();
  const ok = await busy(form, 'Restoring...', () => restoreBackup(picked, secret));
  if (!ok) return;
  picked = null;
  closeDialog();
  toast(hadDevice ? `Backup restored. Turn ${deviceName()} back on here if you want it.` : 'Backup restored');
});

/* ---------- Erasing ---------- */

onAction('set-erase', () => {
  openDialog(`<form class="editor" data-form="set-erase" novalidate>
    ${dialogHead('Erase Bearings on this device?')}
    <p class="confirm-text">Everything Bearings saved here is deleted and can't be brought back, except from a backup you downloaded. ${state.settings.lastBackupAt ? '' : "You haven't made a backup yet."}</p>
    <label class="opt"><input type="checkbox" name="sure"><span>I understand this can't be undone</span></label>
    ${dialogFoot('Erase everything', 'danger-solid')}
  </form>`);
});

onAction('form:set-erase', async (form) => {
  if (!form.elements.sure.checked) return setError(form, 'Tick the box to confirm.');
  const ok = await busy(form, 'Erasing...', () => wipeDevice());
  if (ok) location.replace(location.pathname);
});
